import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { handleBackupExport } from "../src/handlers/archive.js";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { createWorkerApp } from "../src/app.js";
import { createD1OperationalStore, createInMemoryOperationalStore } from "../src/d1-store.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-predeploy-reg-key-2026-12-12";
const OWNER_EMAIL = "owner@sonseo.test";

function createMigratedSqliteD1(beforeMigration) {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsDir = path.resolve("apps/worker/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    beforeMigration?.(sqlite, file);
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const db = {
    async batch(statements) {
      return Promise.all(statements.map(async stmt => ({ success: true, ...await stmt.all() })));
    },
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

async function auditClient(app, env, clock) {
  const headers = await makeHeaders(clock);
  return async (path, body, extra = {}, method = body ? "POST" : "GET") => {
    const res = await app.fetch(new Request("https://example.test/api/" + path, {
      method, headers: { ...headers, ...extra }, body: JSON.stringify(body)
    }), env);
    return { status: res.status, data: await res.json() };
  };
}

test("F-01: policy and status account for limiter usage even without a router log", async () => {
  const now = Date.now();
  let calls = 0;
  const app = createWorkerApp({
    now: () => now,
    openaiAdapter: {
      name: "openai_api", model: "synthetic", isExternal: true, consumesQuota: true, estimatedCostUsd: 0.5,
      async generate() { calls++; return { text: "synthetic" }; }
    }
  });
  const call = await auditClient(app, makeEnv({ AI_DAILY_LIMIT: "1", EXTERNAL_SEND_ENABLED: "true" }), now);
  const payload = { provider: "openai_api", prompt: "synthetic" };
  assert.equal((await call("ai/external", payload)).data.code, "OK");
  const status = (await call("ai/router/status")).data;
  assert.equal(status.spent_cents, 50);
  assert.equal(status.remaining_cents, 150);
  const preview = (await call("ai/route-preview", {
    task_type: "core_task_selection", explicit_cloud_consent: true, requested_provider: "openai_api"
  })).data;
  assert.equal(preview.budget.remaining_cents, 0);
  assert.equal(preview.decision.route, "deterministic_code");
  assert.equal((await call("ai/external", payload)).data.code, "gpt_internal_limit");
  assert.equal(calls, 1);
});

for (const backend of ["memory", "sqlite"]) {
  test("F-02/F-04: owner-scoped memo retries and conditional edits on " + backend, async () => {
    const now = Date.now();
    const app = createWorkerApp({ now: () => now });
    const fixture = backend === "sqlite" ? createMigratedSqliteD1() : null;
    const store = fixture?.store ?? app.store;
    const call = await auditClient(app, makeEnv({ DB: fixture?.db }), now);
    const key = { "Idempotency-Key": "memo-test-123" };
    const save = () => call("memos", { content: "first" }, key);
    const [a, b] = await Promise.all([save(), save()]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    const memo = a.data.memo;
    assert.equal(memo.id, b.data.memo.id);
    assert.equal((await call("memos")).data.items.length, 1);
    assert.equal((await call("memos", { content: "other" }, key)).status, 409);
    const path = "memos/" + memo.id;
    const patch = { content: "edited", expected_updated_at: memo.updated_at };
    assert.equal((await call(path, { content: "missing" }, {}, "PATCH")).status, 428);
    assert.equal((await store.updateMemo({ ownerId: "other", memoId: memo.id, content: "other",
      expectedUpdatedAt: memo.updated_at, nowIso: new Date(now).toISOString() })).status, 403);
    const updated = await call(path, patch, {}, "PATCH");
    assert.equal(updated.status, 200);
    assert.notEqual(updated.data.memo.updated_at, memo.updated_at);
    assert.equal((await call(path, patch, {}, "PATCH")).status, 409);
    assert.equal((await save()).data.memo.content, "edited");
    assert.equal((await call("memos")).data.items[0].content, "edited");
    const secondOwner = await store.saveMemoOnce({
      ownerId: "second@example.test", content: "other", kind: "memo", tags: [], sourceChannel: "web",
      nowIso: new Date(now).toISOString()
    }, key["Idempotency-Key"]);
    assert.equal(secondOwner.status, 201);
    assert.notEqual(secondOwner.memo.id, memo.id);
    assert.equal((await call("memos/" + secondOwner.memo.id, patch, {}, "PATCH")).status, 403);
    assert.equal((await call("memos")).data.items.length, 1);
    assert.equal((await call("memos", { content: "bad" }, { "Idempotency-Key": "bad key" })).status, 400);
    const other = await call("memos", { content: "first" });
    assert.notEqual(other.data.memo.id, memo.id);
    fixture?.sqlite.close();
  });

  test("F-03: stale task writes cannot undo a decision on " + backend, async () => {
    const clock = Date.now();
    const app = createWorkerApp({ now: () => clock });
    const fixture = backend === "sqlite" ? createMigratedSqliteD1() : null;
    const store = fixture?.store ?? app.store;
    const call = await auditClient(app, makeEnv({ DB: fixture?.db }), clock);
    const p = { ownerId: OWNER_EMAIL, kstDate: "2026-12-13", nowIso: new Date(clock).toISOString() };
    await store.upsertDailyCycle(p);
    const cycle = await store.getDailyCycle(p);
    await store.saveDailyCoreTask({ ...p, cycleId: cycle.id, task: { id: "dct_test", title: "test" } });
    const path = "daily/core-task/dct_test/";
    const approved = await call(path + "decision", { decision: "reduce", expected_updated_at: p.nowIso });
    assert.equal(approved.status, 200);
    const payload = { execution_status: "paused", user_confirmed: true, expected_updated_at: p.nowIso };
    assert.equal((await call(path + "status", payload)).status, 409);
    assert.equal((await call(path + "decision", { decision: "reject", expected_updated_at: p.nowIso })).status, 409);
    const latest = approved.data.task.updated_at;
    const saved = await call(path + "status", { ...payload, expected_updated_at: latest });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.task.is_lite_mode, true);
    assert.equal(saved.data.task.approval_status, "approved");
    fixture?.sqlite.close();
  });
}

test("F-03: concurrent legacy D1 updates both reading the same version cannot silently overwrite", async () => {
  const { store, sqlite } = createMigratedSqliteD1();
  const p = { ownerId: OWNER_EMAIL, kstDate: "2026-12-13", nowIso: "2026-12-13T00:00:00.000Z" };
  await store.upsertDailyCycle(p);
  const cycle = await store.getDailyCycle(p);
  await store.saveDailyCoreTask({ ...p, cycleId: cycle.id, task: { id: "dct_test", title: "test" } });
  const update = patch => store.updateDailyCoreTask({ ...p, taskId: "dct_test", patch });
  const both = await Promise.all([update({ approval_status: "approved" }), update({ execution_status: "paused" })]);
  assert.deepEqual(both.map(x => x.status).sort(), [200, 409]);
  sqlite.close();
});

test("F-01: separate Worker instances read the shared daily and monthly quota", async () => {
  const { db, store, sqlite } = createMigratedSqliteD1();
  const clock = Date.parse("2026-12-12T18:00:00Z");
  await store.reserveAiQuotaAtomic({ kstDay: "2026-12-13", kstMonth: "2026-12",
    dailyLimit: 1, estimatedCostUsd: 0.5, nowIso: new Date(clock).toISOString() });
  const env = makeEnv({ DB: db, AI_DAILY_LIMIT: "1", EXTERNAL_SEND_ENABLED: "true" });
  const call = await auditClient(createWorkerApp({ now: () => clock }), env, clock);
  assert.equal((await call("ai/router/status")).data.spent_cents, 50);
  const preview = (await call("ai/route-preview", {
    task_type: "core_task_selection", explicit_cloud_consent: true, cloud_provider_configured: true
  })).data;
  assert.equal(preview.budget.remaining_cents, 0);
  assert.equal(preview.decision.route, "deterministic_code");
  sqlite.close();
});

test("F-04: migrate and edit a pre-existing memo without changing its identity", async () => {
  const created = "2026-12-12T01:00:00.000Z";
  const { store, sqlite } = createMigratedSqliteD1((db, file) => {
    if (file.startsWith("0011_")) {
      db.prepare("INSERT INTO memos (id,owner_id,content,created_at) VALUES (?,?,?,?)")
        .run("memo_old", OWNER_EMAIL, "before", created);
    }
  });
  const [old] = await store.searchMemos({ ownerId: OWNER_EMAIL });
  assert.equal(old.updated_at, created);
  const result = await store.updateMemo({ ownerId: OWNER_EMAIL, memoId: old.id,
    expectedUpdatedAt: old.updated_at, content: "after", nowIso: created });
  assert.equal(result.memo.id, "memo_old");
  assert.equal(result.memo.created_at, created);
  assert.equal(result.memo.content, "after");
  assert.notEqual(result.memo.updated_at, created);
  sqlite.close();
});

test("N-01: sub-cent reservations and changed limits survive runtime reuse", async () => {
  const clock = Date.parse("2026-12-12T18:00:00Z");
  const { db, store, sqlite } = createMigratedSqliteD1();
  const app = createWorkerApp({ now: () => clock });
  const env = makeEnv({ DB: db, AI_DAILY_LIMIT: "5", EXTERNAL_SEND_ENABLED: "true" });
  const call = await auditClient(app, env, clock);
  const reserve = estimatedCostUsd => store.reserveAiQuotaAtomic({
    kstDay: "2026-12-13", kstMonth: "2026-12", estimatedCostUsd, nowIso: new Date(clock).toISOString()
  });
  await reserve(0.002);
  const status = (await call("ai/router/status")).data;
  assert.equal(status.spent_cents, 1);
  assert.equal(status.remaining_cents, 199);
  const preview = () => call("ai/route-preview", {
    task_type: "core_task_selection", explicit_cloud_consent: true, cloud_provider_configured: true
  });
  env.AI_DAILY_LIMIT = "1";
  assert.equal((await preview()).data.budget.remaining_cents, 0);
  env.AI_DAILY_LIMIT = "5";
  await reserve(0.008);
  assert.equal((await preview()).data.budget.remaining_cents, 199);
  await reserve(0.06);
  assert.equal((await call("ai/router/status")).data.spent_cents, 7);
  sqlite.close();
});

test("N-03: backup retains all owner memos, replay metadata and checksum beyond 32 KiB", async () => {
  const { db, store, sqlite } = createMigratedSqliteD1();
  const clock = Date.now();
  const call = await auditClient(createWorkerApp({ now: () => clock }), makeEnv({ DB: db }), clock);
  const input = { ownerId: OWNER_EMAIL, kind: "memo", content: "original", tags: [], sourceChannel: "web",
    nowIso: new Date(clock - 1000).toISOString() };
  const first = await store.saveMemoOnce(input, "retry-01");
  const edit = await store.updateMemo({ ownerId: OWNER_EMAIL, memoId: first.memo.id, content: "edited",
    expectedUpdatedAt: input.nowIso, nowIso: new Date(clock).toISOString() });
  for (let i = 0; i < 205; i++) await store.saveMemo({ ...input, content: "x".repeat(200), nowIso: new Date(clock).toISOString() });
  await store.saveMemo({ ...input, ownerId: "other@example.test" });
  const backup = (await call("backup/export")).data;
  assert.equal(backup.counts.memos, 206);
  assert.ok(backup.data.memos.every(m => m.owner_id === OWNER_EMAIL));
  const row = backup.data.memos.find(m => m.id === first.memo.id);
  assert.equal(row.updated_at, edit.memo.updated_at);
  assert.equal(row.idempotency_key, "retry-01");
  assert.match(row.request_hash, /^[a-f0-9]{64}$/);
  assert.ok(JSON.stringify(backup).length > 32768);
  assert.equal((await call("backup/verify", backup)).status, 200);
  // Rehydrate the exported rows into a separate migrated SQLite database.
  const restored = createMigratedSqliteD1();
  const insert = restored.sqlite.prepare(
    "INSERT INTO memos (id,owner_id,kind,content,tags_json,source_channel,created_at,updated_at,idempotency_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)"
  );
  for (const m of backup.data.memos) {
    insert.run(m.id, m.owner_id, m.kind, m.content, m.tags_json, m.source_channel,
      m.created_at, m.updated_at, m.idempotency_key, m.request_hash);
  }
  const replay = await restored.store.saveMemoOnce(input, "retry-01");
  assert.equal(replay.status, 200);
  assert.equal(replay.memo.id, row.id);
  assert.equal(replay.memo.content, "edited");
  assert.equal(restored.sqlite.prepare("SELECT count(*) AS n FROM memos").get().n, 206);
  const stale = await restored.store.updateMemo({ ownerId: OWNER_EMAIL, memoId: row.id,
    expectedUpdatedAt: input.nowIso, content: "stale", nowIso: new Date(clock).toISOString() });
  assert.equal(stale.status, 409);
  restored.sqlite.close();
  row.updated_at = input.nowIso;
  assert.equal((await call("backup/verify", backup)).data.code, "BACKUP_CHECKSUM_MISMATCH");
  assert.equal((await call("memos", { content: "x".repeat(33000) })).status, 413);
  assert.equal((await call("backup/verify", { data: { large: "x".repeat(4 * 1024 * 1024) } })).status, 413);
  sqlite.close();
});

test("D-01: in-memory and D1 backup exports share identical memo schema (tags_json) for SQLite restore", async () => {
  const clock = Date.parse("2026-12-13T02:00:00Z");
  const { db, sqlite } = createMigratedSqliteD1();
  const d1App = createWorkerApp({ now: () => clock });
  const memApp = createWorkerApp({ now: () => clock });
  const d1Call = await auditClient(d1App, makeEnv({ DB: db }), clock);
  const memCall = await auditClient(memApp, makeEnv(), clock);
  const payload = { content: "schema parity memo", kind: "memo", tags: ["tagA", "tagB"] };
  assert.equal((await d1Call("memos", payload, { "Idempotency-Key": "parity-1" })).status, 201);
  assert.equal((await memCall("memos", payload, { "Idempotency-Key": "parity-1" })).status, 201);

  const d1Row = (await d1Call("backup/export")).data.data.memos[0];
  const memRow = (await memCall("backup/export")).data.data.memos[0];
  assert.deepEqual(Object.keys(memRow).sort(), Object.keys(d1Row).sort());
  assert.equal(memRow.tags_json, d1Row.tags_json);
  assert.equal(memRow.idempotency_key, "parity-1");
  assert.equal(memRow.request_hash, d1Row.request_hash);

  // Rehydrate in-memory backup directly into a fresh migrated SQLite DB using D1 column schema
  const restored = createMigratedSqliteD1();
  restored.sqlite.prepare(
    "INSERT INTO memos (id,owner_id,kind,content,tags_json,source_channel,created_at,updated_at,idempotency_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)"
  ).run(memRow.id, memRow.owner_id, memRow.kind, memRow.content, memRow.tags_json, memRow.source_channel,
    memRow.created_at, memRow.updated_at, memRow.idempotency_key, memRow.request_hash);
  const found = await restored.store.searchMemos({ ownerId: OWNER_EMAIL, query: "tagA" });
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].tags, ["tagA", "tagB"]);
  restored.sqlite.close();
  sqlite.close();
});

test("owner export classifies every migrated table and restores all rows with no cross-owner leakage", async t => {
  const { sqlite, db } = createMigratedSqliteD1();
  t.after(() => sqlite.close());
  for (const owner of [OWNER_EMAIL, "other"]) {
    sqlite.prepare("INSERT INTO sessions(id,owner_id,created_at,updated_at) VALUES (?,?,1,1)").run(owner, owner);
    sqlite.prepare("INSERT INTO messages(id,session_id,role,content,created_at) VALUES (?,?,'user','synthetic',1)").run(owner, owner);
    for (let i = 0; i < 101; i++) {
      sqlite.prepare("INSERT INTO goals VALUES (?,?,?,'short','why','high','done','active','note',1,1)").run(owner+i, owner, "sample");
    }
    for (let i = 0; i < 201; i++) {
      sqlite.prepare("INSERT INTO timer_sessions VALUES (?,?,'sample',30,'completed',NULL,'normal',1)").run(owner+i, owner);
    }
  }
  const clock = Date.now();
  const call = await auditClient(createWorkerApp({ now: () => clock }), makeEnv({ DB: db }), clock);
  const snapshot = (await call("backup/export")).data;
  assert.equal(snapshot.counts.goals, 101);
  assert.equal(snapshot.counts.timer_sessions, 201);
  assert.deepEqual(snapshot.data.messages.map(m => m.session_id), [OWNER_EMAIL]);
  assert.equal(snapshot.data.goals[0].progress_note, "note");
  const migrated = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  assert.deepEqual([...Object.keys(snapshot.data), ...snapshot.excluded_tables].sort(), migrated.map(r => r.name).sort());
  assert.deepEqual(Object.keys(snapshot.data).sort(), "sessions messages memos goals recovery_tasks recovery_sessions timer_sessions shared_profiles context_packages notifications proactive_prefs daily_cycles daily_core_tasks daily_reviews proactive_events proactive_candidates now_state now_events".split(" ").sort());
  for (const [table, rows] of Object.entries(snapshot.data)) {
    if (table !== "messages") assert.ok(rows.every(row => row.owner_id === OWNER_EMAIL));
  }
  const { verifyRestore } = await import("../../../scripts/verify-restore.mjs");
  const restored = verifyRestore(JSON.stringify(snapshot));
  t.after(() => restored.close());
  const again = await createD1OperationalStore({
    prepare: sql => ({ bind: owner => () => restored.prepare(sql).all(owner) }),
    batch: statements => statements.map(run => ({ success: true, results: run() }))
  }).exportOwnerBackup({ ownerId: OWNER_EMAIL });
  assert.deepEqual(JSON.parse(JSON.stringify(again)), snapshot.data);
  assert.throws(() => verifyRestore(JSON.stringify(snapshot).replace("sample", "samplE")));
  assert.throws(() => verifyRestore(JSON.stringify({ ...snapshot, request_id: "changed" })));
  const batch = db.batch;
  db.batch = async statements => {
    const results = await batch(statements);
    results[3] = { success: false };
    return results;
  };
  assert.equal((await call("backup/export")).status, 503);
});

test("all 18 memory tables restore with D1 columns and CLI never prints row contents", async t => {
  const store = createInMemoryOperationalStore();
  const nowIso = "2026-12-23T01:00:00Z";
  for (const ownerId of ["first", "second"]) {
    const input = { ownerId, nowIso, kstDate: "2026-12-23", title: "sample", content: "hidden-text" };
    const session = await store.ensureSession(input);
    await store.appendMessage({ ...input, sessionId: session.id, role: "user" });
    await store.saveMemo(input);
    await store.createGoal({ ...input, reason: "test", doneCriteria: "done" });
    await store.saveRecoveryTask({ ...input, lastCheckpoint: "A", firstTinyStep: "B", steps: ["C"] });
    await store.createRecoverySession(input);
    await store.recordTimerSession(input);
    await store.saveSharedProfile({ ...input, version: "1", profile: { test: true } });
    await store.saveContextPackage({ ...input, targetApp: "sample", taskTitle: "test" });
    await store.createNotification({ ...input, body: "text", scheduledAtIso: nowIso, idempotencyKey: ownerId });
    await store.upsertProactivePrefs(input);
    const cycle = await store.upsertDailyCycle(input);
    await store.saveDailyCoreTask({ ...input, cycleId: cycle.id });
    await store.upsertDailyReview(input);
    await store.saveProactiveEvent({ ...input, event: { decision: "allow" } });
    await store.saveProactiveCandidate({ ...input, candidate: {} });
    await store.saveNowState({
      ownerId,
      expectedVersion: 0,
      dataJson: JSON.stringify({ plan: { w: 50, r: 10 }, wishes: [], wants: [], rewards: {}, timer: null }),
      nowIso
    });
    await store.recordNowEvent({
      ownerId,
      event: {
        id: ownerId === "first" ? "00000000-0000-4000-8000-000000000001" : "00000000-0000-4000-8000-000000000002",
        kind: "done",
        task_id: "t1",
        title: "hidden-text",
        minutes: 10,
        counts_today: 1,
        left_count: 1,
        reason: ""
      },
      todayKst: "2026-12-23",
      nowIso
    });
  }
  const response = await handleBackupExport({ method: "GET", requestId: "fixture", store,
    ownerId: "first", nowFn: Date.now, safeAudit: async () => {} });
  const file = await response.json();
  assert.equal(Object.keys(file.counts).length, 18);
  assert.ok(Object.values(file.counts).every(n => n === 1));
  const { verifyRestore } = await import("../../../scripts/verify-restore.mjs");
  const raw = JSON.stringify(file);
  const db = verifyRestore(raw);
  t.after(() => db.close());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "owner-export-"));
  const filename = path.join(folder, "fixture.json");
  t.after(() => { fs.unlinkSync(filename); fs.rmdirSync(folder); });
  for (const [text, valid] of [[raw, true], [raw.replace("hidden-text", "hidden-texT"), false], [raw + " ", false]]) {
    fs.writeFileSync(filename, text);
    const result = spawnSync(process.execPath, ["scripts/verify-restore.mjs", filename], { encoding: "utf8" });
    assert.equal(result.status, valid ? 0 : 1);
    assert.equal(restoreStderr(result.stderr), valid ? "" : "FAIL");
    assert.equal(result.stdout.trim(), valid ? Object.keys(file.counts).map(name => name + " 1 PASS").join("\n") : "");
  }
});

function restoreStderr(stderr) {
  return stderr.replace(/\r\n/g, "\n").replace(
    /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n(?:\(Use \x60node --trace-warnings \.\.\.\x60 to show where the warning was created\)\n)?/m,
    ""
  ).trim();
}

test("restore CLI explains absent files without exposing paths", () => {
  for (const [args, expected] of [
    [[], "백업 파일 경로를 입력해 주세요."],
    [["not-a-real-path/sample.json"], "백업 파일을 찾을 수 없습니다."]
  ]) {
    const result = spawnSync(process.execPath, ["scripts/verify-restore.mjs", ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(restoreStderr(result.stderr), expected);
  }
});
