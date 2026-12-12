import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { createWorkerApp } from "../src/app.js";
import { createD1OperationalStore } from "../src/d1-store.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-predeploy-reg-key-2026-12-12";
const OWNER_EMAIL = "owner@sonseo.test";

function createMigratedSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsDir = path.resolve("apps/worker/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const makeRunner = (args) => ({
        async all() {
          return { results: stmt.all(...args) };
        },
        async first() {
          return stmt.get(...args) ?? null;
        },
        async run() {
          const info = stmt.run(...args);
          return { success: true, meta: { changes: Number(info.changes ?? 0) } };
        }
      });
      return {
        bind(...args) {
          return makeRunner(args);
        },
        ...makeRunner([])
      };
    }
  };
  return { sqlite, db, store: createD1OperationalStore(db) };
}

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    AUTH_MODE: "strict",
    OWNER_ALLOWED_EMAIL: OWNER_EMAIL,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    AI_PROVIDER: "deterministic",
    AI_DAILY_LIMIT: "100",
    AI_MONTHLY_BUDGET_USD: "2",
    EXTERNAL_SEND_ENABLED: "false",
    TELEGRAM_SEND_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: "synthetic-bot-token",
    TELEGRAM_OWNER_CHAT_ID: "123456789",
    EMERGENCY_KILL_SWITCH: "false",
    ...overrides
  };
}

async function makeHeaders(clockMs) {
  const nowSec = Math.floor(clockMs / 1000);
  const jwt = await signDevJwtHs256({ email: OWNER_EMAIL, iat: nowSec - 60, exp: nowSec + 86400 * 5 }, TEST_DEV_KEY);
  return {
    "Content-Type": "application/json",
    "Cf-Access-Jwt-Assertion": jwt
  };
}

test("Regression 1: scheduled() matches delivery outcome per exact notification ID (proactive fail + regular ok, opposite, and uncertain)", async () => {
  // Case A: Proactive morning FAILS + regular notification SUCCEEDS in the same batch
  {
    const { db, store } = createMigratedSqliteD1();
    const clockMs = Date.parse("2026-12-10T21:30:00.000Z"); // 2026-12-11 06:30 KST
    const env = makeEnv({ DB: db });
    const headers = await makeHeaders(clockMs);

    const regularCreated = await store.createNotification({
      ownerId: OWNER_EMAIL,
      channel: "telegram",
      title: "일반 마감 알림",
      body: "마감 10분 전",
      scheduledAtIso: new Date(clockMs - 60_000).toISOString(),
      idempotencyKey: "regular_due_case_a",
      nowIso: new Date(clockMs - 60_000).toISOString()
    });
    const regularId = regularCreated.notification.id;

    const app = createWorkerApp({
      now: () => clockMs,
      telegramSender: async (msg) => {
        // Regular notification succeeds; scheduled morning notification fails!
        if (msg.id === regularId) return { ok: true };
        return { ok: false, code: "TELEGRAM_SEND_FAILED" };
      }
    });

    const cronRes = await app.scheduled({}, env);
    assert.equal(cronRes.ok, true);
    assert.equal(cronRes.dispatchedCount, 1, "Only the 1 delivered regular notification must be counted");

    const allNotifs = await store.listNotifications({ ownerId: OWNER_EMAIL });
    const regRow = allNotifs.find((n) => n.id === regularId);
    const morningRow = allNotifs.find((n) => n.idempotency_key === "2026-12-11:scheduled_morning");
    assert.equal(regRow.delivery_state, "delivered");
    assert.notEqual(morningRow.delivery_state, "delivered");

    const statusJson = await (await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env)).json();
    const morningDiag = statusJson.delivery_status.recent_diagnostics.find((d) => d.event_type === "scheduled_morning");
    assert.ok(morningDiag);
    assert.equal(morningDiag.status, "failed");
    assert.equal(morningDiag.label_ko, "전송 실패");
    assert.equal(statusJson.delivery_status.last_skipped.label_ko, "전송 실패");

    // Re-running scheduled() immediately must NOT re-count previously delivered regular notification
    const cronRes2 = await app.scheduled({}, env);
    assert.equal(cronRes2.dispatchedCount, 0);
  }

  // Case B: Opposite — Proactive morning SUCCEEDS + regular notification FAILS in the same batch
  {
    const { db, store } = createMigratedSqliteD1();
    const clockMs = Date.parse("2026-12-10T21:30:00.000Z"); // 2026-12-11 06:30 KST
    const env = makeEnv({ DB: db });
    const headers = await makeHeaders(clockMs);

    const regularCreated = await store.createNotification({
      ownerId: OWNER_EMAIL,
      channel: "telegram",
      title: "일반 마감 알림 실패",
      body: "마감 10분 전",
      scheduledAtIso: new Date(clockMs - 60_000).toISOString(),
      idempotencyKey: "regular_due_case_b",
      nowIso: new Date(clockMs - 60_000).toISOString()
    });
    const regularId = regularCreated.notification.id;

    const app = createWorkerApp({
      now: () => clockMs,
      telegramSender: async (msg) => {
        if (msg.id === regularId) return { ok: false, code: "TELEGRAM_SEND_FAILED" };
        return { ok: true };
      }
    });

    const cronRes = await app.scheduled({}, env);
    assert.equal(cronRes.dispatchedCount, 1, "Only the 1 delivered morning notification must be counted");

    const allNotifs = await store.listNotifications({ ownerId: OWNER_EMAIL });
    const regRow = allNotifs.find((n) => n.id === regularId);
    const morningRow = allNotifs.find((n) => n.idempotency_key === "2026-12-11:scheduled_morning");
    assert.notEqual(regRow.delivery_state, "delivered");
    assert.equal(morningRow.delivery_state, "delivered");

    const statusJson = await (await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env)).json();
    assert.equal(statusJson.delivery_status.last_delivery.label_ko, "발송됨");
  }

  // Case C: Proactive morning throws (uncertain) + regular notification SUCCEEDS
  {
    const { db, store } = createMigratedSqliteD1();
    const clockMs = Date.parse("2026-12-10T21:30:00.000Z"); // 2026-12-11 06:30 KST
    const env = makeEnv({ DB: db });
    const headers = await makeHeaders(clockMs);

    const regularCreated = await store.createNotification({
      ownerId: OWNER_EMAIL,
      channel: "telegram",
      title: "일반 알림 성공",
      body: "정상",
      scheduledAtIso: new Date(clockMs - 60_000).toISOString(),
      idempotencyKey: "regular_due_case_c",
      nowIso: new Date(clockMs - 60_000).toISOString()
    });
    const regularId = regularCreated.notification.id;

    const app = createWorkerApp({
      now: () => clockMs,
      telegramSender: async (msg) => {
        if (msg.id === regularId) return { ok: true };
        throw new Error("network_timeout_uncertain");
      }
    });

    const cronRes = await app.scheduled({}, env);
    assert.equal(cronRes.dispatchedCount, 1);

    const allNotifs = await store.listNotifications({ ownerId: OWNER_EMAIL });
    const morningRow = allNotifs.find((n) => n.idempotency_key === "2026-12-11:scheduled_morning");
    assert.equal(morningRow.delivery_state, "uncertain");

    const statusJson = await (await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env)).json();
    const morningDiag = statusJson.delivery_status.recent_diagnostics.find((d) => d.event_type === "scheduled_morning");
    assert.equal(morningDiag.status, "failed");
    assert.notEqual(morningDiag.label_ko, "발송됨");
  }
});

test("Regression 2: Two separate Worker app instances sharing one D1 DB enforce single morning AI call, single budget deduction, 0 duplicate Core Tasks, uncertain loss recovery, next KST day, and forceReplan", async () => {
  const { db } = createMigratedSqliteD1();
  let clockMs = Date.parse("2026-12-11T01:00:00.000Z"); // 2026-12-11 10:00 KST
  const sharedCal = createSyntheticCalendarTasks();

  let aiCalls = 0;
  let aiBehavior = "ok";
  const releaseAiBarriers = [];
  let aiEnteredResolve = null;
  const aiEntered = new Promise((r) => {
    aiEnteredResolve = r;
  });

  const makeMockAdapter = () => ({
    name: "openai_api",
    model: "gpt-4o-mini-synthetic",
    isExternal: true,
    consumesQuota: true,
    estimatedCostUsd: 0.01,
    async generate() {
      aiCalls += 1;
      if (aiEnteredResolve) {
        const fn = aiEnteredResolve;
        aiEnteredResolve = null;
        fn();
      }
      if (aiBehavior === "barrier_ok") {
        await new Promise((r) => {
          releaseAiBarriers.push(r);
        });
      }
      if (aiBehavior === "uncertain_throw") {
        throw new Error("upstream_connection_reset_after_send");
      }
      return {
        ok: true,
        provider: "openai_api",
        model: "gpt-4o-mini-synthetic",
        modelCalled: true,
        text: JSON.stringify({
          recommended_cand_key: "google_task:tsk_syn_002",
          selection_reason: "공유 D1 원자 잠금 테스트 추천",
          recommended_start_kst: "10:30",
          estimated_minutes: 20,
          motivation_note: "두 기기 동시 클릭에도 1회만 호출되었습니다."
        })
      };
    }
  });

  // Two COMPLETELY SEPARATE Worker app instances (simulating Fold -> Worker A, PC -> Worker B)
  const workerFold = createWorkerApp({
    now: () => clockMs,
    calendarTasks: sharedCal,
    openaiAdapter: makeMockAdapter()
  });
  const workerPc = createWorkerApp({
    now: () => clockMs,
    calendarTasks: sharedCal,
    openaiAdapter: makeMockAdapter()
  });

  const env = makeEnv({
    DB: db,
    EXTERNAL_SEND_ENABLED: "true",
    OPENAI_API_KEY: "synthetic_live_configured_key"
  });
  const headers = await makeHeaders(clockMs);

  // 1. Overlapping concurrent requests to TWO DIFFERENT Worker instances
  aiBehavior = "barrier_ok";
  const foldPromise = workerFold.fetch(
    new Request("https://api.test/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-12-11", started_at: "2026-12-11T01:00:00.000Z", use_ai: true })
    }),
    env
  );

  // Wait until Worker A has entered the external AI call, then fire Worker B concurrently!
  await aiEntered;
  const pcPromise = workerPc.fetch(
    new Request("https://api.test/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-12-11", started_at: "2026-12-11T01:00:00.000Z", use_ai: true })
    }),
    env
  );

  // Give Worker B time to hit D1 while Worker A is mid-flight, then release all barriers
  await new Promise((r) => setTimeout(r, 40));
  while (releaseAiBarriers.length > 0) {
    const fn = releaseAiBarriers.shift();
    fn();
  }

  const [foldRes, pcRes] = await Promise.all([foldPromise, pcPromise]);
  const [foldJson, pcJson] = await Promise.all([foldRes.json(), pcRes.json()]);

  assert.equal(foldRes.status, 200);
  assert.equal(pcRes.status, 200);
  assert.equal(aiCalls, 1, "External AI provider MUST be called exactly once across both Worker instances");
  assert.equal(foldJson.core_tasks.length, 1);
  assert.equal(pcJson.core_tasks.length, 1);
  assert.equal(foldJson.core_tasks[0].id, pcJson.core_tasks[0].id);

  // Both Fold & PC reload -> see the exact same morning plan & single deduction (spent_cents === 1)
  const pcToday = await (await workerPc.fetch(new Request("https://api.test/api/daily/today?date=2026-12-11", { headers }), env)).json();
  assert.equal(pcToday.core_tasks.length, 1);
  assert.equal(pcToday.cycle.morning_analysis_mode, "cloud_ai");

  const routerStatus = await (await workerPc.fetch(new Request("https://api.test/api/ai/router/status", { headers }), env)).json();
  assert.equal(routerStatus.spent_cents, 1);

  // 2. Preview causes 0 additional spend
  await workerFold.fetch(
    new Request("https://api.test/api/ai/route-preview", {
      method: "POST",
      headers,
      body: JSON.stringify({ task_type: "core_task_selection", requested_provider: "openai_api" })
    }),
    env
  );
  const routerAfterPreview = await (await workerPc.fetch(new Request("https://api.test/api/ai/router/status", { headers }), env)).json();
  assert.equal(routerAfterPreview.spent_cents, 1);

  // 3. Next KST day (2026-12-12): Uncertain AI response loss -> falls back to ₩0 plan, NEVER retries paid AI on reload
  clockMs = Date.parse("2026-12-11T22:00:00.000Z"); // 2026-12-12 07:00 KST
  aiBehavior = "uncertain_throw";
  const day2First = await (
    await workerFold.fetch(
      new Request("https://api.test/api/daily/morning/start", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-12", started_at: "2026-12-11T22:00:00.000Z", use_ai: true })
      }),
      env
    )
  ).json();
  assert.equal(aiCalls, 2);
  assert.equal(day2First.cycle.status, "started");
  assert.equal(day2First.cycle.morning_analysis_mode, "deterministic_fallback");
  assert.equal(day2First.core_tasks.length, 1);

  // Retry from PC on 2026-12-12 -> reuses ₩0 plan, does NOT retry paid AI
  aiBehavior = "ok";
  const day2Second = await (
    await workerPc.fetch(
      new Request("https://api.test/api/daily/morning/start", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-12", started_at: "2026-12-11T22:05:00.000Z", use_ai: true })
      }),
      env
    )
  ).json();
  assert.equal(day2Second.reused, true);
  assert.equal(aiCalls, 2, "Uncertain response loss MUST NOT repeat paid AI call on normal start");

  // 4. Explicit forceReplan -> allowed to call AI once when explicitly requested by user
  const replanRes = await (
    await workerPc.fetch(
      new Request("https://api.test/api/daily/morning/start", {
        method: "POST",
        headers,
        body: JSON.stringify({
          date: "2026-12-12",
          started_at: "2026-12-11T22:10:00.000Z",
          use_ai: true,
          force_replan: true
        })
      }),
      env
    )
  ).json();
  assert.equal(replanRes.ok, true);
  assert.equal(replanRes.cycle.morning_analysis_mode, "cloud_ai");
  assert.equal(aiCalls, 3);

  // 5. Pre-call failure on a new KST date (2026-12-13) releases lock so subsequent start still runs cleanly (with AI)
  const d1Store = createD1OperationalStore(db);
  await d1Store.upsertDailyCycle({
    ownerId: OWNER_EMAIL,
    kstDate: "2026-12-13",
    data: {
      status: "not_started",
      data_freshness: {
        morning_claim: { token: "mcl_old", state: "pre_call_failed", claimed_at: "2026-12-12T22:00:00.000Z" }
      }
    },
    nowIso: "2026-12-12T22:00:00.000Z"
  });
  clockMs = Date.parse("2026-12-12T22:01:00.000Z"); // 2026-12-13 07:01 KST
  const day3Res = await (
    await workerPc.fetch(
      new Request("https://api.test/api/daily/morning/start", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-13", started_at: "2026-12-12T22:01:00.000Z", use_ai: true })
      }),
      env
    )
  ).json();
  assert.equal(day3Res.ok, true);
  assert.equal(day3Res.cycle.status, "started");
  assert.equal(day3Res.cycle.morning_analysis_mode, "cloud_ai");
  assert.equal(aiCalls, 4);
});
