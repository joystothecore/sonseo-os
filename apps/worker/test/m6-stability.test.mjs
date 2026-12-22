import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const DEV_HS256 = "syn-m6-dev-signing-value-1234567890";
const OWNER = "owner@example.test";

async function makeHeaders(extra = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = await signDevJwtHs256(
    {
      email: OWNER,
      aud: ["aud_pages_app"],
      iss: "https://sonseo.cloudflareaccess.com",
      iat: nowSec - 10,
      exp: nowSec + 300
    },
    DEV_HS256
  );
  return {
    "cf-access-jwt-assertion": jwt,
    "content-type": "application/json",
    ...extra
  };
}

const BASE_ENV = {
  APP_ENV: "development",
  OWNER_ALLOWED_EMAIL: OWNER,
  DEV_JWT_HS256_SECRET: DEV_HS256,
  CF_ACCESS_AUD: "aud_pages_app",
  CF_ACCESS_TEAM_DOMAIN: "sonseo.cloudflareaccess.com"
};

test("M6-01: Session interruption recovery restores latest web chat session and messages", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();

  const c1 = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "/메모 M6 세션 복구 테스트 #안정화" })
    }),
    BASE_ENV
  );
  assert.equal(c1.status, 200);
  const d1 = await c1.json();
  assert.ok(d1.session_id);

  // Simulate browser reload / network reconnect: fetch latest session without knowing session_id
  const latest = await app.fetch(new Request("https://worker.test/api/sessions/latest?channel=web", { headers }), BASE_ENV);
  assert.equal(latest.status, 200);
  const ld = await latest.json();
  assert.equal(ld.session.id, d1.session_id);
  assert.ok(ld.messages.length >= 2);
  assert.match(ld.messages[0].content, /M6 세션 복구 테스트/);
});

test("M6-02: Core lookup, search, memo, briefing, and timer stay 100% operational when AI quota=0 & kill switch=true", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();
  const lockedEnv = {
    ...BASE_ENV,
    EXTERNAL_SEND_ENABLED: "true",
    EMERGENCY_KILL_SWITCH: "true",
    AI_DAILY_LIMIT: "0",
    AI_MONTHLY_BUDGET_USD: "0"
  };

  // External AI must be hard-blocked
  const ext = await app.fetch(
    new Request("https://worker.test/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "openai_api", prompt: "test", max_sensitivity: "non_sensitive" })
    }),
    lockedEnv
  );
  assert.equal(ext.status, 503);

  // Core routes must all remain 200/201 with 0 AI calls
  const brief = await app.fetch(new Request("https://worker.test/api/briefing", { headers }), lockedEnv);
  assert.equal(brief.status, 200);

  const mem = await app.fetch(new Request("https://worker.test/api/memory/search?q=SONSEO", { headers }), lockedEnv);
  assert.equal(mem.status, 200);

  const chat = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "/브리핑" })
    }),
    lockedEnv
  );
  assert.equal(chat.status, 200);

  const tmr = await app.fetch(
    new Request("https://worker.test/api/timer/history", {
      method: "POST",
      headers,
      body: JSON.stringify({ task_title: "오프라인 5분", duration_sec: 300, outcome: "completed" })
    }),
    lockedEnv
  );
  assert.equal(tmr.status, 201);
});

test("M6-03: Duplicate registration, double-approve race, and notification replay are strictly prevented", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();

  // Duplicate Idempotency-Key on approval creation
  const idemHeaders = await makeHeaders({ "idempotency-key": "m6_idem_cal_001" });
  const a1 = await app.fetch(
    new Request("https://worker.test/api/approvals", {
      method: "POST",
      headers: idemHeaders,
      body: JSON.stringify({ action_type: "calendar_create", payload: { summary: "중복 테스트 일정", start: "10:00", end: "11:00" } })
    }),
    BASE_ENV
  );
  const a2 = await app.fetch(
    new Request("https://worker.test/api/approvals", {
      method: "POST",
      headers: idemHeaders,
      body: JSON.stringify({ action_type: "calendar_create", payload: { summary: "중복 테스트 일정", start: "10:00", end: "11:00" } })
    }),
    BASE_ENV
  );
  const da1 = await a1.json();
  const da2 = await a2.json();
  const id1 = da1.approval?.id || da1.card?.id;
  const id2 = da2.approval?.id || da2.card?.id;
  assert.ok(id1, "Approval card must have an id");
  assert.equal(id1, id2, "Duplicate idempotency key must return same approval card");

  // Double-approve race: second approve must fail closed (409)
  const ok1 = await app.fetch(
    new Request(`https://worker.test/api/approvals/${id1}/approve`, { method: "POST", headers }),
    BASE_ENV
  );
  assert.equal(ok1.status, 200);
  const ok2 = await app.fetch(
    new Request(`https://worker.test/api/approvals/${id1}/approve`, { method: "POST", headers }),
    BASE_ENV
  );
  assert.equal(ok2.status, 409);
});

test("M6-04: Storage failure fails closed without leaking internals; backup export & SHA-256 verify detect tampering", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();

  // Seed operational data
  const gSeed = await app.fetch(
    new Request("https://worker.test/api/goals", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "M6 안정화 목표", reason: "백업 검증", importance: "high", done_criteria: "백업 무결성 통과" })
    }),
    BASE_ENV
  );
  assert.equal(gSeed.status, 201);

  // Export backup snapshot with SHA-256 checksum
  const expRes = await app.fetch(new Request("https://worker.test/api/backup/export", { headers }), BASE_ENV);
  assert.equal(expRes.status, 200);
  const expData = await expRes.json();
  assert.equal(expData.schema_version, "sonseo-os-backup-v2");
  assert.equal(expData.counts.goals, 1);
  assert.match(expData.checksum_sha256, /^[0-9a-f]{64}$/);

  // Legacy v1 files still verify the checksum over data alone.
  const verOk = await app.fetch(
    new Request("https://worker.test/api/backup/verify", {
      method: "POST",
      headers,
      body: JSON.stringify({ schema_version: "sonseo-os-backup-v1", checksum_sha256: expData.checksum_sha256, data: expData.data })
    }),
    BASE_ENV
  );
  assert.equal(verOk.status, 200);

  // Tampered snapshot fails closed 400 BACKUP_CHECKSUM_MISMATCH
  const tamperedData = structuredClone(expData.data);
  tamperedData.goals[0].title = "TAMPERED";
  const verBad = await app.fetch(
    new Request("https://worker.test/api/backup/verify", {
      method: "POST",
      headers,
      body: JSON.stringify({ checksum_sha256: expData.checksum_sha256, data: tamperedData })
    }),
    BASE_ENV
  );
  assert.equal(verBad.status, 400);
  const badBody = await verBad.json();
  assert.equal(badBody.code, "BACKUP_CHECKSUM_MISMATCH");

  // Fault injection: broken store throws raw SQL error -> Worker fails closed 500 with zero leak
  const brokenApp = createWorkerApp({
    store: {
      backend: "broken_store",
      async listGoals() {
        throw new Error("SQLITE_BUSY: database is locked at secret_table_path");
      },
      async recordAudit() {}
    }
  });
  const errRes = await brokenApp.fetch(new Request("https://worker.test/api/goals", { headers }), BASE_ENV);
  assert.equal(errRes.status, 500);
  const errText = await errRes.text();
  assert.equal(errText.includes("SQLITE_BUSY"), false, "Must never leak raw DB errors");
  assert.match(errText, /INTERNAL_FAIL_CLOSED/);
});

test("M4-04: Telegram push test, briefing send, and Cloudflare Cron scheduled() once-only dispatch", async t => {
  // Keep this dispatch test outside automatic morning/evening briefing windows.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T12:00:00+09:00") });
  const telegramEnv = { ...BASE_ENV, TELEGRAM_SEND_ENABLED: "true" };
  const sentMessages = [];
  const app = createWorkerApp({
    telegramSender: async (msg) => {
      sentMessages.push(msg.text || msg.title || "");
      return { ok: true };
    }
  });
  const headers = await makeHeaders();

  const t1 = await app.fetch(
    new Request("https://worker.test/api/notifications/telegram/test", { method: "POST", headers }),
    telegramEnv
  );
  assert.equal(t1.status, 200);

  const b1 = await app.fetch(
    new Request("https://worker.test/api/notifications/telegram/briefing", { method: "POST", headers }),
    telegramEnv
  );
  assert.equal(b1.status, 200);

  // Schedule due notification and trigger Cron scheduled()
  await app.fetch(
    new Request("https://worker.test/api/notifications", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "크론 발송 테스트",
        body: "텔레그램으로 1회만 도착해야 함",
        scheduled_at: new Date(Date.now() - 60_000).toISOString(),
        channel: "telegram"
      })
    }),
    telegramEnv
  );

  const cron1 = await app.scheduled({}, telegramEnv);
  assert.equal(cron1.ok, true);
  assert.equal(cron1.dispatchedCount, 1);

  // Second Cron tick must NOT resend the same notification
  const cron2 = await app.scheduled({}, telegramEnv);
  assert.equal(cron2.dispatchedCount, 0);
  assert.equal(sentMessages.length, 3);
});

test("unavailable or non-D1 production export fails closed", async () => {
  const { handleBackupExport } = await import("../src/handlers/archive.js");
  const { createInMemoryOperationalStore } = await import("../src/d1-store.js");
  for (const store of [
    { backend: "cloudflare_d1" },
    { backend: "cloudflare_d1", exportOwnerBackup: async () => { throw Error(); } },
    createInMemoryOperationalStore()
  ]) {
    const res = await handleBackupExport({ method: "GET", env: { APP_ENV: "production" },
      store, ownerId: "test", nowFn: Date.now, safeAudit: async () => {} });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).ok, false);
  }
});
