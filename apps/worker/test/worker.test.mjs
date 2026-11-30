import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-local-dev-hs256-key-2026-11-30";
const TEST_OWNER = "owner@example.invalid";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: TEST_OWNER,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    AI_PROVIDER: "deterministic",
    AI_DAILY_LIMIT: "30",
    AI_MONTHLY_BUDGET_USD: "2",
    TELEGRAM_WEBHOOK_SECRET: "synthetic-telegram-webhook-key-2026",
    TELEGRAM_OWNER_CHAT_ID: "999000111",
    ...overrides
  };
}

async function makeOwnerHeaders(env = makeEnv()) {
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = await signDevJwtHs256(
    { email: env.OWNER_ALLOWED_EMAIL, iat: nowSec, exp: nowSec + 300 },
    env.DEV_JWT_HS256_SECRET
  );
  return {
    "content-type": "application/json",
    "cf-access-jwt-assertion": jwt
  };
}

test("M1-01: /health reports Stage 1 M1 status and fail-closed guardrail defaults", async () => {
  const app = createWorkerApp();
  const res = await app.fetch(new Request("http://localhost:8787/health"), makeEnv());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cache-control"), "no-store");

  const data = await res.json();
  assert.equal(data.ok, true);
  assert.match(data.stage, /^STAGE_1_M[1-7]$/);
  assert.equal(data.guardrails.authEnforced, true);
  assert.equal(data.guardrails.externalSendEnabled, false);
  assert.equal(data.guardrails.freeGeminiPiiBlocked, true);
});

test("M1-01: multi-turn synthetic chat persists session history and deterministic routes work without AI", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await makeOwnerHeaders(env);

  // Turn 1: Save memo via chat
  const r1 = await app.fetch(
    new Request("http://localhost:8787/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "/메모 합성 세션 테스트 메모 1" })
    }),
    env
  );
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.intent, "memo_save");
  assert.equal(d1.ai_called, false);
  assert.ok(d1.session_id);

  // Turn 2: Continue same session with memo search
  const r2 = await app.fetch(
    new Request("http://localhost:8787/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ session_id: d1.session_id, message: "/검색 세션 테스트" })
    }),
    env
  );
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.equal(d2.session_id, d1.session_id);
  assert.equal(d2.data.count, 1);

  // Verify session transcript persisted (2 user + 2 assistant = 4 messages)
  const sessRes = await app.fetch(
    new Request(`http://localhost:8787/sessions/${d1.session_id}`, { headers }),
    env
  );
  assert.equal(sessRes.status, 200);
  const sessData = await sessRes.json();
  assert.equal(sessData.messages.length, 4);
  assert.equal(sessData.messages[0].role, "user");
  assert.equal(sessData.messages[1].role, "assistant");

  // Verify /briefing works deterministically
  const briefRes = await app.fetch(new Request("http://localhost:8787/briefing", { headers }), env);
  assert.equal(briefRes.status, 200);
  const briefData = await briefRes.json();
  assert.equal(briefData.ok, true);
  assert.equal(briefData.aiCalled, false);
  assert.ok(briefData.events.length >= 1);
  assert.ok(briefData.recent_memos.length >= 1);
});

test("M1-03: Worker /memory/search and /memory/candidates enforce pending isolation", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await makeOwnerHeaders(env);

  const searchRes = await app.fetch(
    new Request("http://localhost:8787/memory/search?q=보리차", { headers }),
    env
  );
  assert.equal(searchRes.status, 200);
  const searchData = await searchRes.json();
  assert.equal(searchData.verified_items.length, 1);
  assert.equal(searchData.untrusted_data_fence.pre_delivery_reverified, true);

  const candRes = await app.fetch(
    new Request("http://localhost:8787/memory/candidates", {
      method: "POST",
      headers: { ...headers, "idempotency-key": "worker-idem-01" },
      body: JSON.stringify({
        category: "work_study_goal",
        subject: "self",
        attribute: "m1_demo_candidate",
        value: "[합성] 새 후보 고유키워드_ZEBRA99"
      })
    }),
    env
  );
  assert.equal(candRes.status, 201);
  const candData = await candRes.json();
  assert.equal(candData.candidate.status, "pending");

  // Pending candidate must not appear in retrieval
  const afterSearch = await app.fetch(
    new Request("http://localhost:8787/memory/search?q=ZEBRA99", { headers }),
    env
  );
  const afterData = await afterSearch.json();
  assert.equal(afterData.verified_items.length, 0);
});

test("M1-01: Telegram webhook accepts verified owner chat and shares memo state with web API", async () => {
  const app = createWorkerApp();
  const env = makeEnv();

  const tgRes = await app.fetch(
    new Request("http://localhost:8787/webhook/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET
      },
      body: JSON.stringify({
        update_id: 1001,
        message: {
          chat: { id: 999000111 },
          text: "/메모 텔레그램에서 저장한 합성 동기화 메모"
        }
      })
    }),
    env
  );
  assert.equal(tgRes.status, 200);

  // Immediately visible from Web API
  const headers = await makeOwnerHeaders(env);
  const memosRes = await app.fetch(
    new Request("http://localhost:8787/memos?q=텔레그램에서", { headers }),
    env
  );
  assert.equal(memosRes.status, 200);
  const memosData = await memosRes.json();
  assert.equal(memosData.count, 1);
});
