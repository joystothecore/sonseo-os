import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  CANONICAL_WEB_DIR,
  REPO_ROOT,
  runWebDeployPreflight
} from "../../../scripts/deploy-web.mjs";
import {
  formatVerificationReport,
  verifyWebDeployment
} from "../../../scripts/verify-web-deploy.mjs";

const DEPLOY_SCRIPT = path.join(REPO_ROOT, "scripts", "deploy-web.mjs");

function makeJsonResponse(body, status = 200, contentType = "application/json; charset=utf-8") {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": contentType }
  });
}

test("Web deploy preflight produces identical verified result from repo root and apps/web, and never deploys by default", () => {
  const fromRoot = spawnSync(process.execPath, [DEPLOY_SCRIPT, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  });
  assert.equal(fromRoot.status, 0, fromRoot.stderr || fromRoot.stdout);
  const rootJson = JSON.parse(fromRoot.stdout);

  const fromWeb = spawnSync(process.execPath, [DEPLOY_SCRIPT, "--json"], {
    cwd: CANONICAL_WEB_DIR,
    encoding: "utf8"
  });
  assert.equal(fromWeb.status, 0, fromWeb.stderr || fromWeb.stdout);
  const webJson = JSON.parse(fromWeb.stdout);

  assert.equal(rootJson.ok, true);
  assert.equal(rootJson.mode, "check_only");
  assert.equal(rootJson.deployed, false);
  assert.equal(webJson.ok, true);
  assert.equal(webJson.mode, "check_only");
  assert.equal(webJson.deployed, false);

  assert.deepEqual(rootJson.preflight, webJson.preflight);
  assert.equal(rootJson.preflight.project_dir, CANONICAL_WEB_DIR);
  assert.equal(rootJson.preflight.project_name, "sonseo-os-web");
  assert.equal(rootJson.preflight.output_dir, "public");
  assert.deepEqual(rootJson.preflight.route_verified.include, ["/api/*"]);
  assert.ok(rootJson.preflight.route_verified.module.includes("api/[[path]].js:onRequest"));

  // Passing --deploy without --confirm MUST fail closed without deploying
  const unconfirmed = spawnSync(process.execPath, [DEPLOY_SCRIPT, "--deploy"], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  });
  assert.equal(unconfirmed.status, 2);
});

test("Isolated Pages project fails preflight when functions/api/[[path]].js or onRequest route is missing", () => {
  const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "sonseo-isolated-web-"));
  try {
    fs.mkdirSync(path.join(tmpProject, "public"), { recursive: true });
    fs.writeFileSync(path.join(tmpProject, "public", "index.html"), "<!doctype html><html></html>");
    fs.writeFileSync(
      path.join(tmpProject, "wrangler.jsonc"),
      JSON.stringify({
        name: "sonseo-os-web",
        compatibility_date: "2026-03-01",
        pages_build_output_dir: "public",
        services: [{ binding: "SONSEO_API", service: "sonseo-os-worker" }]
      })
    );

    // Case 1: functions/ directory completely missing
    const missingFile = runWebDeployPreflight({ projectDir: tmpProject });
    assert.equal(missingFile.ok, false);
    assert.equal(missingFile.code, "FUNCTIONS_FILE_MISSING");

    // Case 2: functions/api/[[path]].js exists but does NOT export onRequest (no /api/* route bound)
    fs.mkdirSync(path.join(tmpProject, "functions", "api"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpProject, "functions", "api", "[[path]].js"),
      "export function helperOnly() { return 42; }\n"
    );
    const missingRoute = runWebDeployPreflight({ projectDir: tmpProject });
    assert.equal(missingRoute.ok, false);
    assert.ok(
      missingRoute.code === "FUNCTIONS_ROUTE_MISSING" || missingRoute.code === "WRANGLER_FUNCTIONS_BUILD_FAILED",
      `unexpected code: ${missingRoute.code}`
    );
  } finally {
    fs.rmSync(tmpProject, { recursive: true, force: true });
  }
});

test("Post-deploy read-only verifier rejects HTTP 200 HTML, 302 auth redirect, invalid JSON, and degraded API errors", async () => {
  // 1. HTTP 200 SPA HTML fallback (the exact 2026-12-02 incident failure mode)
  const htmlReport = await verifyWebDeployment({
    baseUrl: "https://example.invalid",
    fetchImpl: async () =>
      new Response("<!doctype html><html><body>SONSEO OS</body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" }
      })
  });
  assert.equal(htmlReport.ok, false);
  assert.equal(htmlReport.checks.readiness.code, "HTTP_200_HTML_FALLBACK");
  assert.equal(htmlReport.checks.schedule.code, "HTTP_200_HTML_FALLBACK");
  assert.equal(htmlReport.checks.tasks.code, "HTTP_200_HTML_FALLBACK");

  // 2. 302 Cloudflare Access auth redirect
  const redirectReport = await verifyWebDeployment({
    baseUrl: "https://example.invalid",
    fetchImpl: async () =>
      new Response("", {
        status: 302,
        headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" }
      })
  });
  assert.equal(redirectReport.ok, false);
  assert.equal(redirectReport.checks.readiness.code, "AUTH_REDIRECT");

  // 3. Malformed JSON with HTTP 200 + application/json
  const badJsonReport = await verifyWebDeployment({
    baseUrl: "https://example.invalid",
    fetchImpl: async () => makeJsonResponse("{broken-json", 200)
  });
  assert.equal(badJsonReport.ok, false);
  assert.equal(badJsonReport.checks.readiness.code, "INVALID_JSON");

  // 4. API degraded error on schedule & tasks (even though HTTP 200 JSON)
  const degradedReport = await verifyWebDeployment({
    baseUrl: "https://example.invalid",
    fetchImpl: async (url) => {
      if (url.endsWith("/api/m4/readiness")) {
        return makeJsonResponse({
          ok: true,
          stage: "STAGE_1_M4_LIVE_READY",
          checks: {
            cloudflare_access_configured: true,
            owner_email_configured: true,
            free_gemini_pii_permanently_blocked: true,
            live_google_oauth_configured: true
          },
          request_id: "req_1"
        });
      }
      if (url.endsWith("/api/schedule")) {
        return makeJsonResponse({
          ok: true,
          degraded: true,
          error_code: "GOOGLE_CALENDAR_UNAVAILABLE",
          count: 0,
          events: []
        });
      }
      return makeJsonResponse({
        ok: true,
        degraded: true,
        error_code: "GOOGLE_TASKS_READ_FAILED",
        count: 0,
        tasks: []
      });
    }
  });
  assert.equal(degradedReport.ok, false);
  assert.equal(degradedReport.checks.readiness.ok, true);
  assert.equal(degradedReport.checks.schedule.ok, false);
  assert.equal(degradedReport.checks.schedule.code, "GOOGLE_CALENDAR_UNAVAILABLE");
  assert.equal(degradedReport.checks.tasks.ok, false);
  assert.equal(degradedReport.checks.tasks.code, "GOOGLE_TASKS_READ_FAILED");
});

test("Post-deploy read-only verifier passes on valid empty lists and never logs event/task contents or auth tokens", async () => {
  const secretToken = "eyJhbGciOiJSUzI1NiJ9.SUPER_SECRET_JWT_PAYLOAD.SIG";
  const privateEventTitle = "비공개 병원 진료 일정 999";
  const privateTaskTitle = "비공개 개인 할 일 888";

  // 1. Valid empty lists MUST PASS (distinguished from HTML/degraded failures)
  const emptyOkReport = await verifyWebDeployment({
    baseUrl: "https://example.invalid",
    headers: { "cf-access-jwt-assertion": secretToken },
    fetchImpl: async (url) => {
      if (url.endsWith("/api/m4/readiness")) {
        return makeJsonResponse({
          ok: true,
          stage: "STAGE_1_M4_LIVE_READY",
          checks: {
            cloudflare_access_configured: true,
            owner_email_configured: true,
            free_gemini_pii_permanently_blocked: true,
            live_google_oauth_configured: true,
            live_google_memory_connected: true
          },
          request_id: "req_empty"
        });
      }
      if (url.endsWith("/api/schedule")) {
        return makeJsonResponse({ ok: true, degraded: false, error_code: null, count: 0, events: [] });
      }
      return makeJsonResponse({ ok: true, degraded: false, count: 0, tasks: [] });
    }
  });
  assert.equal(emptyOkReport.ok, true);
  assert.equal(emptyOkReport.checks.schedule.code, "EMPTY_LIST_OK");
  assert.equal(emptyOkReport.checks.tasks.code, "EMPTY_LIST_OK");

  // 2. Non-empty lists MUST PASS and NEVER leak titles or tokens in report or formatted log
  const nonEmptyReport = await verifyWebDeployment({
    baseUrl: "https://example.invalid",
    headers: { "cf-access-jwt-assertion": secretToken },
    fetchImpl: async (url) => {
      if (url.endsWith("/api/m4/readiness")) {
        return makeJsonResponse({
          ok: true,
          stage: "STAGE_1_M4_LIVE_READY",
          checks: {
            cloudflare_access_configured: true,
            owner_email_configured: true,
            free_gemini_pii_permanently_blocked: true,
            live_google_oauth_configured: true
          },
          request_id: "req_nonempty"
        });
      }
      if (url.endsWith("/api/schedule")) {
        return makeJsonResponse({
          ok: true,
          degraded: false,
          error_code: null,
          count: 1,
          events: [{ id: "e1", title: privateEventTitle }]
        });
      }
      return makeJsonResponse({
        ok: true,
        degraded: false,
        count: 1,
        tasks: [{ id: "t1", title: privateTaskTitle }]
      });
    }
  });
  assert.equal(nonEmptyReport.ok, true);
  assert.equal(nonEmptyReport.checks.schedule.count, 1);
  assert.equal(nonEmptyReport.checks.tasks.count, 1);

  const formatted = formatVerificationReport(nonEmptyReport);
  const serialized = JSON.stringify(nonEmptyReport);
  for (const sensitive of [secretToken, privateEventTitle, privateTaskTitle]) {
    assert.equal(formatted.includes(sensitive), false);
    assert.equal(serialized.includes(sensitive), false);
  }
});
