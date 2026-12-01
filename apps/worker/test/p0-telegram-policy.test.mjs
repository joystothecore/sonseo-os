
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createWorkerApp } from "../src/app.js";
import {
  createD1OperationalStore,
  createInMemoryOperationalStore
} from "../src/d1-store.js";
import { signDevJwtHs256 } from "../src/security.js";

// No real network access.
globalThis.fetch = async () => {
  throw new Error("REAL NETWORK BLOCKED");
};

const ownerId = "owner@unit.test";
const t = "2026-12-01T03:00:00.000Z";
const now = Date.parse(t);

const safeText =
  "🔔 [SONSEO OS] 확인이 필요한 알림이 있습니다. 자세한 내용은 SONSEO OS에서 확인해 주세요.";

async function fixture(overrides = {}) {
  const store = createInMemoryOperationalStore();
  const requests = [];

  const env = {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: ownerId,
    DEV_JWT_HS256_SECRET: "synthetic-only-test-secret",
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    TELEGRAM_BOT_TOKEN: "synthetic-test-token",
    TELEGRAM_OWNER_CHAT_ID: "123456789",
    ...overrides
  };

  const app = createWorkerApp({
    store,
    now: () => now,

    fetchFn: async (url, opts) => {
      assert.equal(
        new URL(String(url)).hostname,
        "api.telegram.org"
      );

      requests.push(JSON.parse(opts.body));

      return new Response(
        JSON.stringify({ ok: true }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      );
    }
  });

  for (const channel of ["telegram", "web"]) {
    await store.createNotification({
      ownerId,
      channel,
      title: "PRIVATE_SYNTHETIC_TITLE",
      body: "PRIVATE_SYNTHETIC_BODY",
      scheduledAtIso: t,
      idempotencyKey: "policy-" + channel,
      nowIso: t
    });
  }

  const jwt = await signDevJwtHs256(
    {
      email: ownerId,
      iat: now / 1000 - 1,
      exp: now / 1000 + 600
    },
    env.DEV_JWT_HS256_SECRET
  );

  async function post(path) {
    return app.fetch(
      new Request("http://localhost:8787" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + jwt
        }
      }),
      env
    );
  }

  return {
    app, env, store, requests, post
  };
}

async function assertPending(store) {
  const rows = await store.listNotifications({ ownerId });
  assert.equal(rows.length, 2);

  for (const row of rows) {
    assert.equal(row.status, "scheduled");
    assert.equal(row.delivery_state, "pending");
    assert.equal(row.sent_at, null);
  }
}

test("Telegram default OFF blocks Cron and direct API", async () => {
  const f = await fixture();

  await f.app.scheduled({}, f.env);

  assert.equal(
    (await f.post("/api/notifications/dispatch")).status,
    403
  );

  assert.equal(
    (await f.post("/api/notifications/telegram/test")).status,
    403
  );

  assert.equal(f.requests.length, 0);
  await assertPending(f.store);
});

test("Emergency kill switch overrides Telegram opt-in", async () => {
  const f = await fixture({
    TELEGRAM_SEND_ENABLED: "true",
    EMERGENCY_KILL_SWITCH: "true"
  });

  await f.app.scheduled({}, f.env);

  assert.equal(
    (await f.post("/api/notifications/dispatch")).status,
    503
  );

  assert.equal(
    (await f.post("/api/notifications/telegram/test")).status,
    503
  );

  assert.equal(f.requests.length, 0);
  await assertPending(f.store);
});

test("Telegram opt-in sends generic text only", async () => {
  const f = await fixture({
    TELEGRAM_SEND_ENABLED: "true"
  });

  const first = await f.app.scheduled({}, f.env);
  assert.equal(first.dispatchedCount, 1);

  await f.app.scheduled({}, f.env);

  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].text, safeText);

  const rows = await f.store.listNotifications({ ownerId });

  const tg = rows.find(n => n.channel === "telegram");
  const web = rows.find(n => n.channel === "web");

  assert.equal(tg.status, "sent");
  assert.equal(tg.delivery_state, "delivered");

  assert.equal(web.status, "scheduled");
  assert.equal(web.delivery_state, "pending");
});

test("Telegram direct dispatch respects safe text policy", async () => {
  const f = await fixture({
    TELEGRAM_SEND_ENABLED: "true"
  });

  const response = await f.post(
    "/api/notifications/dispatch"
  );

  assert.equal(response.status, 200);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].text, safeText);

  const directTest = await f.post(
    "/api/notifications/telegram/test"
  );

  assert.equal(directTest.status, 200);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].text, safeText);
});

test("Missing Telegram credentials preserve notifications", async () => {
  const f = await fixture({
    TELEGRAM_SEND_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: ""
  });

  await f.app.scheduled({}, f.env);

  assert.equal(f.requests.length, 0);
  await assertPending(f.store);
});

test("Telegram briefing route blocks before reading workspace and sends safe text only", async () => {
  let calendarReads = 0;
  const store = createInMemoryOperationalStore();
  const sentBodies = [];
  const calendarTasks = {
    backend: "synthetic_spy",
    async listTodayEvents() {
      calendarReads += 1;
      return [{ start: "09:00", end: "10:00", summary: "PRIVATE_CALENDAR_EVENT" }];
    },
    async listOpenTasks() {
      return [{ title: "PRIVATE_TASK_ITEM" }];
    },
    async listActiveGoals() {
      return [];
    }
  };

  const baseEnv = {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: ownerId,
    DEV_JWT_HS256_SECRET: "synthetic-only-test-secret",
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    TELEGRAM_BOT_TOKEN: "synthetic-test-token",
    TELEGRAM_OWNER_CHAT_ID: "123456789"
  };

  const app = createWorkerApp({
    store,
    calendarTasks,
    now: () => now,
    fetchFn: async (_url, opts) => {
      sentBodies.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  const jwt = await signDevJwtHs256(
    { email: ownerId, iat: now / 1000 - 1, exp: now / 1000 + 600 },
    baseEnv.DEV_JWT_HS256_SECRET
  );

  const req = (p, method = "POST") =>
    new Request("http://localhost:8787" + p, {
      method,
      headers: { authorization: "Bearer " + jwt }
    });

  // Default OFF blocks with 403 before touching calendar/tasks
  const offRes = await app.fetch(req("/api/notifications/telegram/briefing"), baseEnv);
  assert.equal(offRes.status, 403);
  assert.equal(calendarReads, 0);
  assert.equal(sentBodies.length, 0);

  // Kill switch overrides opt-in with 503 before touching calendar/tasks
  const killRes = await app.fetch(req("/api/notifications/telegram/briefing"), {
    ...baseEnv,
    TELEGRAM_SEND_ENABLED: "true",
    EMERGENCY_KILL_SWITCH: "true"
  });
  assert.equal(killRes.status, 503);
  assert.equal(calendarReads, 0);
  assert.equal(sentBodies.length, 0);

  // Health & readiness expose telegramSendEnabled accurately
  const healthRes = await app.fetch(req("/api/health", "GET"), baseEnv);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.guardrails.telegramSendEnabled, false);

  const readyRes = await app.fetch(req("/api/m4/readiness", "GET"), baseEnv);
  const readyJson = await readyRes.json();
  assert.equal(readyJson.checks.telegram_send_default_off, true);
  assert.equal(readyJson.checks.telegram_send_enabled, false);
  assert.equal(readyJson.checks.emergency_kill_switch_active, false);

  // Opt-in sends generic safe text only without reading personal events
  const okRes = await app.fetch(req("/api/notifications/telegram/briefing"), {
    ...baseEnv,
    TELEGRAM_SEND_ENABLED: "true"
  });
  assert.equal(okRes.status, 200);
  assert.equal(calendarReads, 0);
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0].text, safeText);
});

function createSqliteD1Shim() {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsDir = path.resolve("apps/worker/migrations");
  for (const file of ["0001_init.sql", "0002_m2_notifications.sql", "0007_notification_delivery_state.sql"]) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const bind = (...args) => ({
        async all() {
          return { results: stmt.all(...args) };
        },
        async first(col) {
          const row = stmt.get(...args) ?? null;
          return col && row ? row[col] : row;
        },
        async run() {
          const r = stmt.run(...args);
          return { success: true, meta: { changes: Number(r.changes) } };
        }
      });
      return { bind, all: () => bind().all(), first: (c) => bind().first(c), run: () => bind().run() };
    }
  };
  return { sqlite, db };
}

test("D1 listNotifications preserves active/attention rows beyond 50 historical rows and returns delivery_state on create", async () => {
  const { sqlite, db } = createSqliteD1Shim();
  try {
    const store = createD1OperationalStore(db);
    // Insert 60 older historical sent/cancelled rows
    for (let i = 0; i < 60; i += 1) {
      const iso = new Date(now - (120 - i) * 60 * 1000).toISOString();
      const status = i % 2 === 0 ? "sent" : "cancelled";
      const deliveryState = status === "sent" ? "delivered" : "pending";
      sqlite
        .prepare(
          "INSERT INTO notifications (id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at) VALUES (?, ?, 'telegram', ?, 'body', ?, ?, ?, ?, 0, ?, ?, ?)"
        )
        .run(
          `ntf_hist_${i}`,
          ownerId,
          `History ${i}`,
          iso,
          status,
          deliveryState,
          `hist_${i}`,
          status === "sent" ? iso : null,
          iso,
          iso
        );
    }

    // Create fresh notification via D1 store and verify delivery_state is returned
    const created = await store.createNotification({
      ownerId,
      channel: "telegram",
      title: "Fresh Active Pending",
      body: "synthetic",
      scheduledAtIso: new Date(now + 5 * 60 * 1000).toISOString(),
      idempotencyKey: "fresh_pending",
      nowIso: t
    });
    assert.equal(created.ok, true);
    assert.equal(created.notification.delivery_state, "pending");

    // Insert failed and uncertain active notifications with newer timestamps
    for (const [id, ds] of [
      ["ntf_failed_1", "failed"],
      ["ntf_uncertain_1", "uncertain"]
    ]) {
      sqlite
        .prepare(
          "INSERT INTO notifications (id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at) VALUES (?, ?, 'telegram', ?, 'body', ?, 'scheduled', ?, ?, 0, NULL, ?, ?)"
        )
        .run(id, ownerId, `Attention ${ds}`, new Date(now + 10 * 60 * 1000).toISOString(), ds, id, t, t);
    }

    const defaultList = await store.listNotifications({ ownerId });
    const defaultIds = new Set(defaultList.map((n) => n.id));
    assert.equal(defaultIds.has(created.notification.id), true);
    assert.equal(defaultIds.has("ntf_failed_1"), true);
    assert.equal(defaultIds.has("ntf_uncertain_1"), true);

    const activeList = await store.listNotifications({ ownerId, status: "active" });
    assert.equal(activeList.length, 3);
    assert.deepEqual(
      activeList.map((n) => n.delivery_state).sort(),
      ["failed", "pending", "uncertain"]
    );
  } finally {
    sqlite.close();
  }
});

test("D1 stuck dispatching reconciles to uncertain after 10m without auto-retry and supports owner acknowledge", async () => {
  const { sqlite, db } = createSqliteD1Shim();
  try {
    let clockMs = now;
    let outboundCalls = 0;
    const env = {
      APP_ENV: "development",
      OWNER_ALLOWED_EMAIL: ownerId,
      DEV_JWT_HS256_SECRET: "synthetic-only-test-secret",
      EXTERNAL_SEND_ENABLED: "false",
      EMERGENCY_KILL_SWITCH: "false",
      TELEGRAM_SEND_ENABLED: "true",
      TELEGRAM_BOT_TOKEN: "synthetic-test-token",
      TELEGRAM_OWNER_CHAT_ID: "123456789",
      DB: db
    };

    const app = createWorkerApp({
      now: () => clockMs,
      fetchFn: async () => {
        outboundCalls += 1;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
    });

    const d1Store = createD1OperationalStore(db);
    const created = await d1Store.createNotification({
      ownerId,
      channel: "telegram",
      title: "Stuck Dispatch Test",
      body: "synthetic",
      scheduledAtIso: new Date(clockMs).toISOString(),
      idempotencyKey: "stuck_dispatch_1",
      nowIso: new Date(clockMs).toISOString()
    });
    const notifId = created.notification.id;

    // Simulate claim followed by Worker crash before finishNotificationDelivery
    const claimed = await d1Store.claimDueNotifications({
      ownerId,
      nowIso: new Date(clockMs).toISOString(),
      channel: "telegram"
    });
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].delivery_state, "dispatching");

    const jwt = await signDevJwtHs256(
      { email: ownerId, iat: Math.floor(clockMs / 1000) - 1, exp: Math.floor(clockMs / 1000) + 3600 },
      env.DEV_JWT_HS256_SECRET
    );
    const authReq = (p, method = "GET") =>
      new Request("http://localhost:8787" + p, {
        method,
        headers: { authorization: "Bearer " + jwt }
      });

    // At +2 minutes: still in-flight dispatching; cannot acknowledge, snooze, cancel, or re-dispatch
    clockMs += 2 * 60 * 1000;
    const earlyAck = await app.fetch(authReq(`/api/notifications/${notifId}/acknowledge`, "POST"), env);
    assert.equal(earlyAck.status, 409);
    const earlySnooze = await app.fetch(authReq(`/api/notifications/${notifId}/snooze`, "POST"), env);
    assert.equal(earlySnooze.status, 409);
    const earlyCron = await app.scheduled({}, env);
    assert.equal(earlyCron.dispatchedCount, 0);
    assert.equal(outboundCalls, 0);

    // At +11 minutes: stale dispatching auto-reconciles to uncertain (NEVER pending, NEVER retried)
    clockMs += 9 * 60 * 1000;
    const afterStaleCron = await app.scheduled({}, env);
    assert.equal(afterStaleCron.dispatchedCount, 0);
    assert.equal(outboundCalls, 0);

    const activeRes = await app.fetch(authReq("/api/notifications?status=active", "GET"), env);
    const activeJson = await activeRes.json();
    assert.equal(activeJson.items.length, 1);
    assert.equal(activeJson.items[0].id, notifId);
    assert.equal(activeJson.items[0].delivery_state, "uncertain");
    assert.equal(activeJson.items[0].status, "scheduled");

    // Owner acknowledges uncertain row -> leaves active list while preserving delivery_state = 'uncertain'
    const ackRes = await app.fetch(authReq(`/api/notifications/${notifId}/acknowledge`, "POST"), env);
    assert.equal(ackRes.status, 200);
    const ackJson = await ackRes.json();
    assert.equal(ackJson.code, "NOTIFICATION_ACKNOWLEDGED");
    assert.equal(ackJson.notification.status, "cancelled");
    assert.equal(ackJson.notification.delivery_state, "uncertain");
    assert.equal(ackJson.notification.sent_at, null);

    // Idempotent repeat acknowledge returns 200 NOTIFICATION_ALREADY_ACKNOWLEDGED
    const ackAgain = await app.fetch(authReq(`/api/notifications/${notifId}/acknowledge`, "POST"), env);
    assert.equal(ackAgain.status, 200);
    assert.equal((await ackAgain.json()).code, "NOTIFICATION_ALREADY_ACKNOWLEDGED");

    // Active list is now empty; pending rows cannot be acknowledged (409)
    const activeAfterAck = await (await app.fetch(authReq("/api/notifications?status=active", "GET"), env)).json();
    assert.equal(activeAfterAck.items.length, 0);

    const pendingCreated = await d1Store.createNotification({
      ownerId,
      channel: "telegram",
      title: "Still Pending",
      body: "synthetic",
      scheduledAtIso: new Date(clockMs + 60000).toISOString(),
      idempotencyKey: "still_pending_1",
      nowIso: new Date(clockMs).toISOString()
    });
    const pendingAck = await app.fetch(
      authReq(`/api/notifications/${pendingCreated.notification.id}/acknowledge`, "POST"),
      env
    );
    assert.equal(pendingAck.status, 409);
  } finally {
    sqlite.close();
  }
});
