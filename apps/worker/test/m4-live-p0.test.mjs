import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const DEV_HS256 = "syn-m4-dev-signing-value-1234567890";
const OWNER = "owner@example.test";

async function makeOwnerHeaders(aud = "aud_pages_app", nowMs = Date.now()) {
  const nowSec = Math.floor(nowMs / 1000);
  const jwt = await signDevJwtHs256(
    {
      email: OWNER,
      aud: [aud],
      iss: "https://sonseo.cloudflareaccess.com",
      iat: nowSec - 10,
      exp: nowSec + 300
    },
    DEV_HS256
  );
  return {
    "cf-access-jwt-assertion": jwt,
    "content-type": "application/json",
    origin: "https://sonseo-os-web.pages.dev"
  };
}

test("M4-07 & M4-08 P0: Multi-AUD exact allowlist + CORS header on all routes + readiness checks", async () => {
  const app = createWorkerApp();
  const env = {
    APP_ENV: "development",
    APP_ORIGIN: "https://sonseo-os-web.pages.dev",
    OWNER_ALLOWED_EMAIL: OWNER,
    DEV_JWT_HS256_SECRET: DEV_HS256,
    CF_ACCESS_AUD: "aud_worker_app,aud_pages_app",
    CF_ACCESS_TEAM_DOMAIN: "sonseo.cloudflareaccess.com",
    EXTERNAL_SEND_ENABLED: "false",
    AI_MONTHLY_BUDGET_USD: "2"
  };

  const headers = await makeOwnerHeaders("aud_pages_app");
  const res = await app.fetch(new Request("https://worker.test/api/m4/readiness", { headers }), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://sonseo-os-web.pages.dev");
  const data = await res.json();
  assert.equal(data.checks.cloudflare_access_configured, true);
  assert.equal(data.checks.external_send_default_off, true);
  assert.equal(data.checks.free_gemini_pii_permanently_blocked, true);

  // Unknown AUD must still fail-closed 403
  const badHeaders = await makeOwnerHeaders("aud_untrusted_other");
  const denied = await app.fetch(new Request("https://worker.test/api/m4/readiness", { headers: badHeaders }), env);
  assert.equal(denied.status, 403);
});

test("M4-08 P0: Atomic quota reservation enforces daily cap before OpenAI adapter invocation", async () => {
  let openaiCalls = 0;
  const app = createWorkerApp({
    fetchFn: async (url, init) => {
      if (url === "https://api.openai.com/v1/chat/completions") {
        openaiCalls += 1;
        const body = JSON.parse(init.body);
        assert.equal(body.store, false, "OpenAI adapter must enforce store: false");
        return new Response(
          JSON.stringify({
            model: "gpt-4o-mini",
            choices: [{ message: { content: "합성 OpenAI 응답" } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 }
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    }
  });

  const env = {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: OWNER,
    DEV_JWT_HS256_SECRET: DEV_HS256,
    CF_ACCESS_AUD: "aud_pages_app",
    CF_ACCESS_TEAM_DOMAIN: "sonseo.cloudflareaccess.com",
    EXTERNAL_SEND_ENABLED: "true",
    AI_DAILY_LIMIT: "1",
    AI_MONTHLY_BUDGET_USD: "2",
    OPENAI_API_KEY: "syn-openai-test-value"
  };

  const headers = await makeOwnerHeaders("aud_pages_app");
  const r1 = await app.fetch(
    new Request("https://worker.test/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "openai_api", prompt: "테스트", max_sensitivity: "non_sensitive" })
    }),
    env
  );
  assert.equal(r1.status, 200);
  assert.equal(openaiCalls, 1);

  const r2 = await app.fetch(
    new Request("https://worker.test/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "openai_api", prompt: "두번째", max_sensitivity: "non_sensitive" })
    }),
    env
  );
  assert.equal(r2.status, 429);
  const d2 = await r2.json();
  assert.equal(d2.code, "gpt_internal_limit");
  assert.equal(openaiCalls, 1, "Second call must be blocked before reaching OpenAI");
});

test("M5-01 ~ M5-05: Shared Profile (non_sensitive only), Context Package preview/approval, and feedback to pending candidate", async () => {
  const app = createWorkerApp();
  const env = {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: OWNER,
    DEV_JWT_HS256_SECRET: DEV_HS256,
    CF_ACCESS_AUD: "aud_pages_app",
    CF_ACCESS_TEAM_DOMAIN: "sonseo.cloudflareaccess.com"
  };
  const headers = await makeOwnerHeaders("aud_pages_app");

  const spRes = await app.fetch(new Request("https://worker.test/api/m5/shared-profile", { method: "POST", headers }), env);
  assert.equal(spRes.status, 200);
  const sp = await spRes.json();
  assert.equal(sp.profile.access_tier, "non_sensitive");
  assert.equal(sp.profile.auto_sync_supported, false);

  const pkgRes = await app.fetch(
    new Request("https://worker.test/api/m5/context-package", {
      method: "POST",
      headers,
      body: JSON.stringify({ target_app: "gemini_app", task_title: "M5 테스트", approved: true })
    }),
    env
  );
  assert.equal(pkgRes.status, 200);
  const pkg = await pkgRes.json();
  assert.equal(pkg.status, "approved_ready");
  assert.equal(pkg.access_tier, "non_sensitive");
  assert.match(pkg.copy_text, /Gemini 공식 앱/);

  const fbRes = await app.fetch(
    new Request("https://worker.test/api/m5/feedback", {
      method: "POST",
      headers,
      body: JSON.stringify({ source_app: "chatgpt_app", summary: "M5 시나리오 검증 완료 메모" })
    }),
    env
  );
  assert.equal(fbRes.status, 201);
  const fb = await fbRes.json();
  assert.equal(fb.ok, true);
  assert.equal(fb.auto_sync_supported, false);

  // Micro-start timer history recording & lifestyle feedback summary
  const t1 = await app.fetch(
    new Request("https://worker.test/api/timer/history", {
      method: "POST",
      headers,
      body: JSON.stringify({ task_title: "5분 첫 행동", duration_sec: 300, outcome: "completed", energy_mode: "normal" })
    }),
    env
  );
  assert.equal(t1.status, 201);

  const t2 = await app.fetch(
    new Request("https://worker.test/api/timer/history", {
      method: "POST",
      headers,
      body: JSON.stringify({ task_title: "문서 초안", duration_sec: 300, outcome: "incomplete", abort_reason: "피곤해서 집중이 안 됨", energy_mode: "low" })
    }),
    env
  );
  assert.equal(t2.status, 201);

  const tList = await app.fetch(new Request("https://worker.test/api/timer/history", { headers }), env);
  assert.equal(tList.status, 200);
  const tData = await tList.json();
  assert.equal(tData.items.length, 2);
  assert.equal(tData.summary.completion_rate_pct, 50);
  assert.equal(tData.summary.top_abort_reasons[0].reason, "피곤해서 집중이 안 됨");
});


test("M4-03: GET /api/schedule supports day/week/month ranges, rejects >45d span, and surfaces degraded error codes", async () => {
  const calendarTasks = {
    backend: "synthetic_range",
    async listTodayEvents() {
      return [];
    },
    async listEventsInRange(start, end) {
      if (start === "2026-12-10") {
        const err = new Error("OAuth expired");
        err.code = "GOOGLE_OAUTH_REAUTH_REQUIRED";
        throw err;
      }
      return [
        { id: "e1", dateKst: start, start: "09:00", end: "10:00", isAllDay: false, summary: "범위 시작 일정" },
        { id: "e2", dateKst: end, start: "00:00", end: "23:59", isAllDay: true, summary: "범위 종료 종일 일정" }
      ];
    },
    async listOpenTasks() {
      return [];
    },
    async listActiveGoals() {
      return [];
    },
    async getPausedTask() {
      return null;
    }
  };
  const app = createWorkerApp({ calendarTasks });
  const env = {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: OWNER,
    DEV_JWT_HS256_SECRET: DEV_HS256,
    CF_ACCESS_AUD: "aud_pages_app",
    CF_ACCESS_TEAM_DOMAIN: "sonseo.cloudflareaccess.com"
  };
  const headers = await makeOwnerHeaders("aud_pages_app");

  // Valid week range
  const weekRes = await app.fetch(
    new Request("https://worker.test/api/schedule?start=2026-12-01&end=2026-12-07", { headers }),
    env
  );
  assert.equal(weekRes.status, 200);
  const weekData = await weekRes.json();
  assert.equal(weekData.ok, true);
  assert.equal(weekData.degraded, false);
  assert.equal(weekData.count, 2);
  assert.equal(weekData.start_date, "2026-12-01");
  assert.equal(weekData.end_date, "2026-12-07");

  // Span > 45 days rejected with 400
  const badSpan = await app.fetch(
    new Request("https://worker.test/api/schedule?start=2026-01-01&end=2026-03-01", { headers }),
    env
  );
  assert.equal(badSpan.status, 400);
  assert.equal((await badSpan.json()).code, "INVALID_DATE_RANGE");

  // Degraded Google error surfaces code without crashing
  const degRes = await app.fetch(
    new Request("https://worker.test/api/schedule?date=2026-12-10", { headers }),
    env
  );
  assert.equal(degRes.status, 200);
  const degData = await degRes.json();
  assert.equal(degData.degraded, true);
  assert.equal(degData.error_code, "GOOGLE_OAUTH_REAUTH_REQUIRED");
  assert.equal(degData.count, 0);
});
