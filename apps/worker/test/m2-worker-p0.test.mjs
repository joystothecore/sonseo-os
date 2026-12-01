import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-m2-p0-dev-hs256-key-2026-11-30";
const TEST_OWNER = "owner@example.invalid";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: TEST_OWNER,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    AI_PROVIDER: "deterministic",
    TELEGRAM_WEBHOOK_SECRET: "synthetic-m2-telegram-webhook-secret-2026",
    TELEGRAM_OWNER_CHAT_ID: "555666777",
    ...overrides
  };
}

async function makeOwnerHeaders(env, nowMs = Date.now()) {
  const nowSec = Math.floor(nowMs / 1000);
  const jwt = await signDevJwtHs256(
    { email: env.OWNER_ALLOWED_EMAIL, iat: nowSec, exp: nowSec + 3600 },
    env.DEV_JWT_HS256_SECRET
  );
  return {
    "content-type": "application/json",
    "cf-access-jwt-assertion": jwt
  };
}

test("M2-02: Telegram creates schedule approval card -> Web API sees and approves -> duplicate Telegram update_id ignored", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const webHeaders = await makeOwnerHeaders(env);

  // 1. Telegram sends schedule request
  const tgPayload = {
    update_id: 9001,
    message: {
      chat: { id: 555666777 },
      text: "내일 오후 3시 치과 예약 잡아줘"
    }
  };
  const tgRes = await app.fetch(
    new Request("http://localhost:8787/webhook/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET
      },
      body: JSON.stringify(tgPayload)
    }),
    env
  );
  assert.equal(tgRes.status, 200);
  const tgData = await tgRes.json();
  assert.equal(tgData.turn.intent, "schedule_create_candidate");
  const approvalId = tgData.turn.data.approval.id;

  // 2. Duplicate Telegram webhook retry with same update_id is deduplicated
  const tgRetry = await app.fetch(
    new Request("http://localhost:8787/webhook/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET
      },
      body: JSON.stringify(tgPayload)
    }),
    env
  );
  assert.equal(tgRetry.status, 200);
  assert.equal((await tgRetry.json()).code, "TELEGRAM_UPDATE_DUPLICATE");

  // 3. Web API sees pending approval card immediately
  const listRes = await app.fetch(
    new Request("http://localhost:8787/api/approvals?status=pending", { headers: webHeaders }),
    env
  );
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.equal(listData.count, 1);
  assert.equal(listData.items[0].id, approvalId);

  // 4. Approve via Web API -> adds event to /api/schedule
  const beforeSched = await (await app.fetch(new Request("http://localhost:8787/api/schedule", { headers: webHeaders }), env)).json();
  const approveRes = await app.fetch(
    new Request(`http://localhost:8787/api/approvals/${approvalId}/approve`, {
      method: "POST",
      headers: webHeaders
    }),
    env
  );
  assert.equal(approveRes.status, 200);
  const approveData = await approveRes.json();
  assert.equal(approveData.executed, true);

  const afterSched = await (await app.fetch(new Request("http://localhost:8787/api/schedule", { headers: webHeaders }), env)).json();
  assert.equal(afterSched.count, beforeSched.count + 1);

  // 5. Re-approving same card returns 409 APPROVAL_ALREADY_RESOLVED
  const replayRes = await app.fetch(
    new Request(`http://localhost:8787/api/approvals/${approvalId}/approve`, {
      method: "POST",
      headers: webHeaders
    }),
    env
  );
  assert.equal(replayRes.status, 409);
  assert.equal((await replayRes.json()).code, "APPROVAL_ALREADY_RESOLVED");
});

test("M2-04: Worker notification schedule, snooze, cancel, and once-only dispatch API", async () => {
  let clockMs = Date.parse("2026-11-30T06:00:00Z");
  const sentIds = [];
  const app = createWorkerApp({
    now: () => clockMs,
    telegramSender: async (notif) => {
      sentIds.push(notif.id);
      return { ok: true };
    }
  });
  const env = { ...makeEnv(), TELEGRAM_SEND_ENABLED: "true" };
  const headers = await makeOwnerHeaders(env, clockMs);

  const c1 = await app.fetch(
    new Request("http://localhost:8787/api/notifications", {
      method: "POST",
      headers: { ...headers, "idempotency-key": "worker-ntf-01" },
      body: JSON.stringify({ title: "합성 브리핑 알림", body: "테스트 알림", delay_minutes: 5 })
    }),
    env
  );
  assert.equal(c1.status, 201);
  const d1 = await c1.json();
  const notifId = d1.notification.id;

  // Duplicate idempotency-key returns 200 deduplicated
  const cDup = await app.fetch(
    new Request("http://localhost:8787/api/notifications", {
      method: "POST",
      headers: { ...headers, "idempotency-key": "worker-ntf-01" },
      body: JSON.stringify({ title: "합성 브리핑 알림", body: "테스트 알림", delay_minutes: 5 })
    }),
    env
  );
  assert.equal(cDup.status, 200);
  assert.equal((await cDup.json()).deduplicated, true);

  // Snooze +10m
  const snoozeRes = await app.fetch(
    new Request(`http://localhost:8787/api/notifications/${notifId}/snooze`, {
      method: "POST",
      headers,
      body: JSON.stringify({ minutes: 10 })
    }),
    env
  );
  assert.equal(snoozeRes.status, 200);
  assert.equal((await snoozeRes.json()).notification.status, "snoozed");

  // Advance +11m and dispatch -> delivered once
  clockMs += 11 * 60 * 1000;
  const disp1 = await app.fetch(
    new Request("http://localhost:8787/api/notifications/dispatch", { method: "POST", headers }),
    env
  );
  assert.equal(disp1.status, 200);
  assert.equal((await disp1.json()).dispatched_count, 1);
  assert.deepEqual(sentIds, [notifId]);

  // Second dispatch -> 0
  const disp2 = await app.fetch(
    new Request("http://localhost:8787/api/notifications/dispatch", { method: "POST", headers }),
    env
  );
  assert.equal((await disp2.json()).dispatched_count, 0);
});

test("M2-07 P0: enforces access-level denial, external personal-data block, and search failure fallback", async () => {
  let externalCalls = 0;
  const app = createWorkerApp({
    siwcInvokeFn: async () => {
      externalCalls += 1;
      return { text: "external" };
    }
  });
  const env = makeEnv({ EXTERNAL_SEND_ENABLED: "true" });
  const headers = await makeOwnerHeaders(env);

  // 1. Prohibited sensitivity tier is rejected with 403 ACCESS_LEVEL_DENIED
  const rProhib = await app.fetch(
    new Request("http://localhost:8787/api/memory/search?q=합성&maxSensitivity=prohibited", { headers }),
    env
  );
  assert.equal(rProhib.status, 403);
  assert.equal((await rProhib.json()).code, "ACCESS_LEVEL_DENIED");

  // 2. External AI surface requesting personal memory is rejected with 403 EXTERNAL_SENSITIVE_ACCESS_DENIED
  const rExtSens = await app.fetch(
    new Request("http://localhost:8787/api/memory/search?q=보리차&maxSensitivity=personal&surface=external_ai", { headers }),
    env
  );
  assert.equal(rExtSens.status, 403);
  assert.equal((await rExtSens.json()).code, "EXTERNAL_SENSITIVE_ACCESS_DENIED");

  // 3. sensitive_personal memory is blocked at default `personal` tier (0 leakage!)
  const rSensHidden = await app.fetch(
    new Request(`http://localhost:8787/api/memory/search?q=${encodeURIComponent("건강검진")}&maxSensitivity=personal`, { headers }),
    env
  );
  assert.equal(rSensHidden.status, 200);
  const sensHiddenBody = await rSensHidden.json();
  assert.equal(sensHiddenBody.verified_items.length, 0);
  assert.equal(sensHiddenBody.access_control.denied_by_access_level_count, 1);

  // 4. Local owner explicitly requesting sensitive_personal can read synthetic sensitive fixture
  const rSensAllowed = await app.fetch(
    new Request(`http://localhost:8787/api/memory/search?q=${encodeURIComponent("건강검진")}&maxSensitivity=sensitive_personal`, { headers }),
    env
  );
  assert.equal(rSensAllowed.status, 200);
  assert.equal((await rSensAllowed.json()).verified_items.length, 1);

  // 5. POST /api/ai/external blocks personal sensitivity even when EXTERNAL_SEND_ENABLED=true
  const rExtPersonal = await app.fetch(
    new Request("http://localhost:8787/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "siwc_bridge", prompt: "test", max_sensitivity: "personal" })
    }),
    env
  );
  assert.equal(rExtPersonal.status, 403);
  assert.equal((await rExtPersonal.json()).code, "EXTERNAL_SENSITIVE_ACCESS_DENIED");
  assert.equal(externalCalls, 0);

  // 6. POST /chat rejects prohibited max_sensitivity & explicit personal+external AI with 403
  const rChatProhib = await app.fetch(
    new Request("http://localhost:8787/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "안녕", max_sensitivity: "prohibited" })
    }),
    env
  );
  assert.equal(rChatProhib.status, 403);
  assert.equal((await rChatProhib.json()).code, "ACCESS_LEVEL_DENIED");

  const rChatExtPersonal = await app.fetch(
    new Request("http://localhost:8787/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "안녕",
        allow_ai: true,
        ai_provider: "siwc_bridge",
        max_sensitivity: "personal"
      })
    }),
    env
  );
  assert.equal(rChatExtPersonal.status, 403);
  assert.equal((await rChatExtPersonal.json()).code, "EXTERNAL_SENSITIVE_ACCESS_DENIED");

  // 7. Malformed approval/notification IDs rejected cleanly with 400
  const rBadAppr = await app.fetch(
    new Request("http://localhost:8787/api/approvals/bad-id/approve", { method: "POST", headers }),
    env
  );
  assert.equal(rBadAppr.status, 400);
  assert.equal((await rBadAppr.json()).code, "INVALID_APPROVAL_ID");

  // 8. Memory search outage degrades safely without leaking internal exception
  const brokenMemApp = createWorkerApp({
    memoryCore: {
      async retrieveContext() {
        throw new Error("INTERNAL_SHEET_QUOTA_SECRET_ERROR");
      },
      async createCandidate() {
        return { ok: false, code: "STORAGE_ERROR", candidate: null };
      },
      listCandidates() {
        return [];
      }
    }
  });
  const rFallback = await brokenMemApp.fetch(
    new Request(`http://localhost:8787/api/memory/search?q=${encodeURIComponent("보리차")}`, { headers }),
    env
  );
  assert.equal(rFallback.status, 200);
  const fallbackText = await rFallback.text();
  assert.equal(fallbackText.includes("INTERNAL_SHEET_QUOTA_SECRET_ERROR"), false);
  const fallbackJson = JSON.parse(fallbackText);
  assert.equal(fallbackJson.degraded, true);
  assert.equal(fallbackJson.code, "MEMORY_SEARCH_FAILED_FALLBACK");

  // L-1 regression: POST /api/chat with allow_ai=true + external provider + explicit max_sensitivity=personal -> 403
  const rChatExtSens = await app.fetch(
    new Request("http://localhost:8787/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "안녕",
        allow_ai: true,
        ai_provider: "siwc_bridge",
        max_sensitivity: "personal"
      })
    }),
    env
  );
  assert.equal(rChatExtSens.status, 403);
  assert.equal((await rChatExtSens.json()).code, "EXTERNAL_SENSITIVE_ACCESS_DENIED");

  // H-2 regression: GET /api/memory/candidates degrades safely when listCandidates throws
  const brokenListApp = createWorkerApp({
    memoryCore: {
      async retrieveContext() {
        return { ok: true, verified_items: [], needs_confirmation_items: [] };
      },
      async createCandidate() {
        return { ok: false, code: "ERR", candidate: null };
      },
      listCandidates() {
        throw new Error("CANDIDATES_INTERNAL_SECRET_CRASH");
      }
    }
  });
  const rBrokenList = await brokenListApp.fetch(
    new Request("http://localhost:8787/api/memory/candidates", { headers }),
    env
  );
  assert.equal(rBrokenList.status, 200);
  const brokenListText = await rBrokenList.text();
  assert.equal(brokenListText.includes("CANDIDATES_INTERNAL_SECRET_CRASH"), false);
  assert.equal(JSON.parse(brokenListText).code, "MEMORY_CANDIDATE_LIST_FALLBACK");
});
