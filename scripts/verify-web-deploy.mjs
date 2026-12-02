#!/usr/bin/env node
/**
 * SONSEO OS — Post-Deploy Read-Only Web Verification Guard
 *
 * Verifies that a deployed Cloudflare Pages origin (`https://sonseo-os-web.pages.dev`)
 * correctly routes `/api/*` through Pages Functions to `sonseo-os-worker` and returns
 * valid JSON (never SPA HTML or auth redirect) for:
 *   1. GET /api/m4/readiness
 *   2. GET /api/schedule  (Google Calendar read-only)
 *   3. GET /api/tasks     (Google Tasks read-only)
 *
 * Security invariants:
 * - Read-only GET requests only.
 * - Uses existing owner authentication from environment variables (never hardcoded).
 * - NEVER logs event/task contents, raw response bodies, cookies, or auth tokens.
 * - HTTP 200 HTML, 3xx auth redirects, invalid JSON, and API errors/degraded flags all FAIL.
 * - Legitimately fetched empty lists (`ok: true, degraded: false, events/tasks: []`) PASS.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);

export const DEFAULT_WEB_URL = "https://sonseo-os-web.pages.dev";

const REQUIRED_READINESS_BOOL_KEYS = [
  "cloudflare_access_configured",
  "owner_email_configured",
  "free_gemini_pii_permanently_blocked",
  "live_google_oauth_configured"
];

export function buildOwnerAuthHeaders(env = process.env) {
  const headers = {
    accept: "application/json"
  };
  let hasAuth = false;
  if (env.CF_ACCESS_JWT_ASSERTION && String(env.CF_ACCESS_JWT_ASSERTION).trim()) {
    headers["cf-access-jwt-assertion"] = String(env.CF_ACCESS_JWT_ASSERTION).trim();
    hasAuth = true;
  }
  if (env.CF_ACCESS_COOKIE && String(env.CF_ACCESS_COOKIE).trim()) {
    headers.cookie = String(env.CF_ACCESS_COOKIE).trim();
    hasAuth = true;
  }
  if (
    env.CF_ACCESS_CLIENT_ID &&
    String(env.CF_ACCESS_CLIENT_ID).trim() &&
    env.CF_ACCESS_CLIENT_SECRET &&
    String(env.CF_ACCESS_CLIENT_SECRET).trim()
  ) {
    headers["CF-Access-Client-Id"] = String(env.CF_ACCESS_CLIENT_ID).trim();
    headers["CF-Access-Client-Secret"] = String(env.CF_ACCESS_CLIENT_SECRET).trim();
    hasAuth = true;
  }
  return { headers, hasAuth };
}

function isJsonContentType(ct) {
  const normalized = String(ct || "").toLowerCase();
  return normalized.includes("application/json") || normalized.includes("+json");
}

function looksLikeHtml(ct, text) {
  if (String(ct || "").toLowerCase().includes("text/html")) return true;
  const trimmed = String(text || "").trimStart().toLowerCase();
  return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html");
}

async function fetchJsonStrict({ url, headers, fetchImpl = globalThis.fetch, timeoutMs = 15_000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: controller.signal
    });
  } catch (err) {
    return {
      ok: false,
      code: err?.name === "AbortError" ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
      status: 0,
      content_type: "",
      json: null
    };
  } finally {
    clearTimeout(timer);
  }

  const status = Number(res.status || 0);
  const contentType = String(res.headers?.get?.("content-type") || "");

  if (status >= 300 && status < 400) {
    return {
      ok: false,
      code: "AUTH_REDIRECT",
      status,
      content_type: contentType,
      json: null
    };
  }

  let text = "";
  try {
    text = await res.text();
  } catch {
    return {
      ok: false,
      code: "BODY_READ_ERROR",
      status,
      content_type: contentType,
      json: null
    };
  }

  if (looksLikeHtml(contentType, text)) {
    return {
      ok: false,
      code: status === 200 ? "HTTP_200_HTML_FALLBACK" : "UNEXPECTED_HTML_RESPONSE",
      status,
      content_type: contentType,
      json: null
    };
  }

  if (status === 401 || status === 403) {
    return {
      ok: false,
      code: "AUTH_REJECTED",
      status,
      content_type: contentType,
      json: null
    };
  }

  if (status !== 200) {
    return {
      ok: false,
      code: `HTTP_STATUS_${status}`,
      status,
      content_type: contentType,
      json: null
    };
  }

  if (!isJsonContentType(contentType)) {
    return {
      ok: false,
      code: "NON_JSON_CONTENT_TYPE",
      status,
      content_type: contentType,
      json: null
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      code: "INVALID_JSON",
      status,
      content_type: contentType,
      json: null
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "INVALID_JSON_OBJECT",
      status,
      content_type: contentType,
      json: null
    };
  }

  return {
    ok: true,
    code: "JSON_OK",
    status,
    content_type: contentType,
    json: parsed
  };
}

function validateReadinessPayload(data) {
  if (data.ok !== true) {
    return { ok: false, code: data.code || "READINESS_NOT_OK" };
  }
  if (typeof data.stage !== "string" || !data.stage.trim()) {
    return { ok: false, code: "READINESS_STAGE_MISSING" };
  }
  if (!data.checks || typeof data.checks !== "object" || Array.isArray(data.checks)) {
    return { ok: false, code: "READINESS_CHECKS_MISSING" };
  }
  for (const key of REQUIRED_READINESS_BOOL_KEYS) {
    if (typeof data.checks[key] !== "boolean") {
      return { ok: false, code: `READINESS_FIELD_MISSING_${key.toUpperCase()}` };
    }
  }
  if (typeof data.request_id !== "string" || !data.request_id.trim()) {
    return { ok: false, code: "READINESS_REQUEST_ID_MISSING" };
  }
  return {
    ok: true,
    code: "READINESS_OK",
    stage: data.stage,
    safe_checks: {
      cloudflare_access_configured: data.checks.cloudflare_access_configured,
      owner_email_configured: data.checks.owner_email_configured,
      free_gemini_pii_permanently_blocked: data.checks.free_gemini_pii_permanently_blocked,
      live_google_oauth_configured: data.checks.live_google_oauth_configured,
      live_google_memory_connected: Boolean(data.checks.live_google_memory_connected)
    }
  };
}

function validateListPayload(data, listKey) {
  if (data.ok !== true) {
    return { ok: false, code: data.code || "API_NOT_OK" };
  }
  if (data.degraded === true || (data.error_code !== null && data.error_code !== undefined && data.error_code !== "")) {
    return { ok: false, code: String(data.error_code || "API_DEGRADED") };
  }
  const arr = data[listKey];
  if (!Array.isArray(arr)) {
    return { ok: false, code: `MISSING_ARRAY_${listKey.toUpperCase()}` };
  }
  if (typeof data.count !== "number" || data.count !== arr.length) {
    return { ok: false, code: "COUNT_MISMATCH" };
  }
  // Empty list with ok:true and degraded:false is a valid, successful read!
  return {
    ok: true,
    code: arr.length === 0 ? "EMPTY_LIST_OK" : "LIST_OK",
    count: arr.length,
    empty_list: arr.length === 0
  };
}

export async function verifyWebDeployment({
  baseUrl = DEFAULT_WEB_URL,
  headers = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000
} = {}) {
  const cleanBase = String(baseUrl || DEFAULT_WEB_URL).replace(/\/+$/, "");

  const readinessRaw = await fetchJsonStrict({
    url: `${cleanBase}/api/m4/readiness`,
    headers,
    fetchImpl,
    timeoutMs
  });
  const readiness = readinessRaw.ok
    ? {
        endpoint: "/api/m4/readiness",
        status: readinessRaw.status,
        content_type: readinessRaw.content_type,
        ...validateReadinessPayload(readinessRaw.json)
      }
    : {
        endpoint: "/api/m4/readiness",
        ok: false,
        code: readinessRaw.code,
        status: readinessRaw.status,
        content_type: readinessRaw.content_type
      };

  const scheduleRaw = await fetchJsonStrict({
    url: `${cleanBase}/api/schedule`,
    headers,
    fetchImpl,
    timeoutMs
  });
  const schedule = scheduleRaw.ok
    ? {
        endpoint: "/api/schedule",
        status: scheduleRaw.status,
        content_type: scheduleRaw.content_type,
        ...validateListPayload(scheduleRaw.json, "events")
      }
    : {
        endpoint: "/api/schedule",
        ok: false,
        code: scheduleRaw.code,
        status: scheduleRaw.status,
        content_type: scheduleRaw.content_type
      };

  const tasksRaw = await fetchJsonStrict({
    url: `${cleanBase}/api/tasks`,
    headers,
    fetchImpl,
    timeoutMs
  });
  const tasks = tasksRaw.ok
    ? {
        endpoint: "/api/tasks",
        status: tasksRaw.status,
        content_type: tasksRaw.content_type,
        ...validateListPayload(tasksRaw.json, "tasks")
      }
    : {
        endpoint: "/api/tasks",
        ok: false,
        code: tasksRaw.code,
        status: tasksRaw.status,
        content_type: tasksRaw.content_type
      };

  const allOk = Boolean(readiness.ok && schedule.ok && tasks.ok);
  return {
    ok: allOk,
    base_url: cleanBase,
    checks: {
      readiness,
      schedule,
      tasks
    }
  };
}

export function formatVerificationReport(report) {
  const lines = [];
  lines.push(`[${report.ok ? "PASS" : "FAIL"}] Post-deploy read-only verification (${report.base_url})`);
  for (const key of ["readiness", "schedule", "tasks"]) {
    const c = report.checks[key];
    const countSuffix = typeof c.count === "number" ? ` count=${c.count}` : "";
    lines.push(
      `  ${c.ok ? "PASS" : "FAIL"} ${c.endpoint} status=${c.status} ct="${c.content_type || "-"}" code=${c.code}${countSuffix}`
    );
  }
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { url: process.env.SONSEO_WEB_URL || DEFAULT_WEB_URL, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--url" && argv[i + 1]) {
      opts.url = argv[i + 1];
      i += 1;
    } else if (argv[i] === "--json") {
      opts.json = true;
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { headers, hasAuth } = buildOwnerAuthHeaders(process.env);
  if (!hasAuth) {
    console.error("[FAIL] Owner auth credentials missing.");
    console.error("  Provide one of: CF_ACCESS_JWT_ASSERTION, CF_ACCESS_COOKIE, or CF_ACCESS_CLIENT_ID + CF_ACCESS_CLIENT_SECRET.");
    process.exit(2);
  }

  const report = await verifyWebDeployment({ baseUrl: opts.url, headers });
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatVerificationReport(report));
  }
  if (!report.ok) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
