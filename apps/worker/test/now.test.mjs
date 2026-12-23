import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createWorkerApp } from "../src/app.js";
import { createD1OperationalStore, createInMemoryOperationalStore } from "../src/d1-store.js";
import { handleBackupExport } from "../src/handlers/archive.js";
import { signDevJwtHs256 } from "../src/security.js";
import { verifyRestore } from "../../../scripts/verify-restore.mjs";

const TEST_DEV_KEY = "synthetic-now-server-test-key-2026-12-23";
const OWNER_A = "owner-a@sonseo.test";
const OWNER_B = "owner-b@sonseo.test";

const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function createMigratedSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsDir = path.resolve("apps/worker/migrations");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const db = {
    async batch(statements) {
      return Promise.all(statements.map(async (stmt) => ({ success: true, ...(await stmt.all()) })));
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
    OWNER_ALLOWED_EMAIL: OWNER_A,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    AI_PROVIDER: "deterministic",
    EXTERNAL_SEND_ENABLED: "false",
    TELEGRAM_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    ...overrides
  };
}

async function createClient({ mode, clockRef }) {
  const d1 = mode === "d1" ? createMigratedSqliteD1() : null;
  const store = d1 ? d1.store : createInMemoryOperationalStore();
  const baseEnv = makeEnv(d1 ? { DB: d1.db } : {});
  const app = createWorkerApp({ now: () => clockRef.ms, store });

  async function req(method, pathname, body = undefined, { owner = OWNER_A, auth = true } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (auth) {
      const nowSec = Math.floor(clockRef.ms / 1000);
      headers["Cf-Access-Jwt-Assertion"] = await signDevJwtHs256(
        { email: owner, iat: nowSec - 60, exp: nowSec + 86400 },
        TEST_DEV_KEY
      );
    }
    const reqEnv = owner === OWNER_A ? baseEnv : { ...baseEnv, OWNER_ALLOWED_EMAIL: owner };
    const res = await app.fetch(
      new Request(`https://worker.sonseo.test${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
      reqEnv
    );
    return { status: res.status, data: await res.json() };
  }

  return { req, store, d1, env: baseEnv, app };
}

for (const mode of ["d1", "memory"]) {
  test(`[${mode}] 1. default state on empty store does not create a row`, async () => {
    const clock = { ms: Date.parse("2026-12-23T01:00:00Z") }; // 2026-12-23 10:00 KST
    const { req, d1, store } = await createClient({ mode, clockRef: clock });

    const r = await req("GET", "/api/now");
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.today, "2026-12-23");
    assert.equal(r.data.version, 0);
    assert.deepEqual(r.data.state, {
      plan: { w: 50, r: 10 },
      wishes: [],
      firsts: [],
      wants: [],
      rewards: {},
      timer: null,
      day_start: 0,
      seen: null
    });
    assert.equal(r.data.bank_minutes, 0);
    assert.equal(r.data.postponed_today, 0);
    assert.equal(r.data.postpone_limit, 3);
    assert.deepEqual(r.data.days, []);

    if (d1) {
      const row = d1.sqlite.prepare("SELECT COUNT(*) AS n FROM now_state").get();
      assert.equal(row.n, 0);
    } else {
      assert.equal(await store.getNowState({ ownerId: OWNER_A }), null);
    }

    const r2 = await req("GET", "/now?from=2026-12-23&to=2026-12-23");
    assert.equal(r2.status, 200);
    assert.equal((await req("GET", "/api/now?from=2026-12-24&to=2026-12-23")).status, 400);
    assert.equal((await req("GET", "/api/now?from=2026-01-01&to=2027-02-01")).status, 400);
    assert.equal((await req("GET", "/api/now?from=2026-02-30&to=2026-03-01")).status, 400);
  });

  test(`[${mode}] 2. partial state update, version conflict, and concurrent initial save`, async () => {
    const clock = { ms: Date.parse("2026-12-23T01:00:00Z") };
    const { req } = await createClient({ mode, clockRef: clock });

    const [a, b] = await Promise.all([
      req("PATCH", "/api/now/state", { expected_version: 0, changes: { plan: { w: 25, r: 5 } } }),
      req("PATCH", "/api/now/state", { expected_version: 0, changes: { wants: ["휴식"] } })
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const conflict = a.status === 409 ? a : b;
    const winner = a.status === 200 ? a : b;
    assert.equal(conflict.data.code, "VERSION_CONFLICT");
    assert.equal(conflict.data.version, 1);
    assert.deepEqual(conflict.data.state, winner.data.state);

    const next = await req("PATCH", "/api/now/state", {
      expected_version: 1,
      changes: { rewards: { t1: { t: "차", m: 15 } } }
    });
    assert.equal(next.status, 200);
    assert.equal(next.data.version, 2);
    assert.deepEqual(next.data.state.rewards, { t1: { t: "차", m: 15 } });
    assert.deepEqual(next.data.state.plan, winner.data.state.plan);
    assert.deepEqual(next.data.state.wants, winner.data.state.wants);
  });

  test(`[${mode}] 3. state validation rejects out-of-range, unknown keys, and __proto__`, async () => {
    const clock = { ms: Date.parse("2026-12-23T01:00:00Z") };
    const { req } = await createClient({ mode, clockRef: clock });

    assert.equal(
      (await req("PATCH", "/api/now/state", { expected_version: 0, changes: { plan: { w: 30, r: 10 } } })).status,
      200
    );

    const bad = [
      { expected_version: 1, changes: { plan: { w: 181, r: 10 } } },
      { expected_version: 1, changes: { plan: { w: 30, r: 61 } } },
      { expected_version: 1, changes: { plan: { w: 10.5, r: 10 } } },
      { expected_version: 1, changes: { wishes: [{ t: "a", w: Array(21).fill("x") }] } },
      { expected_version: 1, changes: { wants: ["a", "b", "c", "d", "e"] } },
      { expected_version: 1, changes: { rewards: { t1: { t: "x", m: 0 } } } },
      { expected_version: 1, changes: { timer: { pad: "x".repeat(4100) } } },
      { expected_version: 1, changes: { unknown: 1 } }
    ];
    for (const payload of bad) {
      const r = await req("PATCH", "/api/now/state", payload);
      assert.equal(r.status, 400);
      assert.equal(r.data.code, "INVALID_NOW_STATE");
    }

    // Raw JSON with __proto__
    const rProto = await req("PATCH", "/api/now/state", {
      expected_version: 1,
      changes: JSON.parse('{"__proto__":{"polluted":true}}')
    });
    assert.equal(rProto.status, 400);
    assert.equal(rProto.data.code, "INVALID_NOW_STATE");

    const cur = await req("GET", "/api/now");
    assert.equal(cur.data.version, 1);
    assert.deepEqual(cur.data.state.plan, { w: 30, r: 10 });
  });

  test(`[${mode}] 4. event idempotency, conflict on different body, keeps original day after midnight`, async () => {
    const clock = { ms: Date.parse("2026-12-23T14:55:00Z") }; // 2026-12-23 23:55 KST
    const { req } = await createClient({ mode, clockRef: clock });

    const body = { id: UUID(1), kind: "done", task_id: "t1", title: "합성 할 일", minutes: 20, counts_today: true, left_count: 2 };
    const r1 = await req("POST", "/api/now/events", body);
    assert.equal(r1.status, 201);
    assert.equal(r1.data.event.day_kst, "2026-12-23");
    assert.equal(r1.data.bank_minutes, 20);

    // Move past KST midnight
    clock.ms = Date.parse("2026-12-23T15:05:00Z"); // 2026-12-24 00:05 KST
    const r2 = await req("POST", "/api/now/events", body);
    assert.equal(r2.status, 200);
    assert.equal(r2.data.replayed, true);
    assert.equal(r2.data.event.day_kst, "2026-12-23");
    assert.equal(r2.data.bank_minutes, 20);

    const r3 = await req("POST", "/api/now/events", { ...body, minutes: 30 });
    assert.equal(r3.status, 409);
    assert.equal(r3.data.code, "NOW_EVENT_CONFLICT");

    assert.equal((await req("POST", "/api/now/events", { ...body, id: "not-a-uuid" })).status, 400);
    assert.equal((await req("POST", "/api/now/events", { ...body, id: UUID(2), extra: 1 })).status, 400);
  });

  test(`[${mode}] 5. postpone limit 3 per KST day, undo frees slot, midnight resets`, async () => {
    const clock = { ms: Date.parse("2026-12-23T14:50:00Z") }; // 2026-12-23 23:50 KST
    const { req } = await createClient({ mode, clockRef: clock });

    for (let i = 1; i <= 3; i++) {
      const r = await req("POST", "/api/now/events", { id: UUID(10 + i), kind: "postpone", task_id: `t${i}`, title: "미루기" });
      assert.equal(r.status, 201);
      assert.equal(r.data.postponed_today, i);
    }

    const r4 = await req("POST", "/api/now/events", { id: UUID(14), kind: "postpone", task_id: "t4", title: "미루기" });
    assert.equal(r4.status, 409);
    assert.equal(r4.data.code, "POSTPONE_LIMIT");

    // Replaying an existing postpone at 3/3 still returns 200 replayed
    const replay = await req("POST", "/api/now/events", { id: UUID(13), kind: "postpone", task_id: "t3", title: "미루기" });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);

    const u = await req("POST", `/api/now/events/${UUID(11)}/undo`);
    assert.equal(u.status, 200);
    assert.equal(u.data.postponed_today, 2);

    // Repeating undo stays 200
    const u2 = await req("POST", `/api/now/events/${UUID(11)}/undo`);
    assert.equal(u2.status, 200);
    assert.equal(u2.data.postponed_today, 2);

    const r5 = await req("POST", "/api/now/events", { id: UUID(15), kind: "postpone", task_id: "t5", title: "미루기" });
    assert.equal(r5.status, 201);
    assert.equal(r5.data.postponed_today, 3);

    // Next KST day resets limit
    clock.ms = Date.parse("2026-12-23T15:01:00Z"); // 2026-12-24 00:01 KST
    const nextDay = await req("POST", "/api/now/events", { id: UUID(16), kind: "postpone", task_id: "t6", title: "미루기" });
    assert.equal(nextDay.status, 201);
    assert.equal(nextDay.data.postponed_today, 1);
  });

  test(`[${mode}] 6. spend enforces bank balance atomically and negative bank clamps to 0`, async () => {
    const clock = { ms: Date.parse("2026-12-23T01:00:00Z") };
    const { req } = await createClient({ mode, clockRef: clock });

    const done = await req("POST", "/api/now/events", {
      id: UUID(20), kind: "done", task_id: "t1", title: "집중", minutes: 30, counts_today: true
    });
    assert.equal(done.status, 201);
    assert.equal(done.data.bank_minutes, 30);

    const tooMuch = await req("POST", "/api/now/events", { id: UUID(21), kind: "spend", title: "휴식", minutes: 31 });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.data.code, "BANK_NOT_ENOUGH");

    const [s1, s2] = await Promise.all([
      req("POST", "/api/now/events", { id: UUID(22), kind: "spend", title: "휴식", minutes: 20 }),
      req("POST", "/api/now/events", { id: UUID(23), kind: "spend", title: "휴식", minutes: 20 })
    ]);
    assert.deepEqual([s1.status, s2.status].sort(), [201, 409]);
    const loser = s1.status === 409 ? s1 : s2;
    assert.equal(loser.data.code, "BANK_NOT_ENOUGH");

    // Undo the done event -> raw bank is -20, reported as 0
    const undone = await req("POST", `/api/now/events/${UUID(20)}/undo`);
    assert.equal(undone.status, 200);
    assert.equal(undone.data.bank_minutes, 0);
  });

  test(`[${mode}] 7. days aggregates done and last non-null left excluding undone and counts_today=false`, async () => {
    const clock = { ms: Date.parse("2026-12-22T01:00:00Z") };
    const { req } = await createClient({ mode, clockRef: clock });

    await req("POST", "/api/now/events", { id: UUID(31), kind: "done", task_id: "t1", title: "a", minutes: 10, counts_today: true, left_count: 3 });
    await req("POST", "/api/now/events", { id: UUID(32), kind: "done", task_id: "t2", title: "b", minutes: 10, counts_today: false, left_count: 2 });
    await req("POST", "/api/now/events", { id: UUID(33), kind: "done", task_id: "t3", title: "c", minutes: 10, counts_today: true });
    await req("POST", `/api/now/events/${UUID(33)}/undo`);

    clock.ms = Date.parse("2026-12-23T01:00:00Z");
    await req("POST", "/api/now/events", { id: UUID(34), kind: "reason", task_id: "t4", title: "d", reason: "합성 이유" });

    const snap = await req("GET", "/api/now?from=2026-12-21&to=2026-12-23");
    assert.equal(snap.status, 200);
    assert.deepEqual(snap.data.days, [
      { day: "2026-12-22", done: 1, left: 2 },
      { day: "2026-12-23", done: 0, left: null }
    ]);
  });

  test(`[${mode}] 8. owner isolation prevents reading or undoing another owner's events`, async () => {
    const clock = { ms: Date.parse("2026-12-23T01:00:00Z") };
    const { req } = await createClient({ mode, clockRef: clock });

    const created = await req("POST", "/api/now/events", {
      id: UUID(41), kind: "done", task_id: "t1", title: "A 전용", minutes: 15, counts_today: true
    }, { owner: OWNER_A });
    assert.equal(created.status, 201);

    const bSnap = await req("GET", "/api/now", undefined, { owner: OWNER_B });
    assert.equal(bSnap.status, 200);
    assert.equal(bSnap.data.bank_minutes, 0);
    assert.deepEqual(bSnap.data.days, []);

    const bUndo = await req("POST", `/api/now/events/${UUID(41)}/undo`, undefined, { owner: OWNER_B });
    assert.equal(bUndo.status, 404);
    assert.equal(bUndo.data.code, "NOW_EVENT_NOT_FOUND");
  });

  test(`[${mode}] 9. unauthenticated, wrong method 405, and store error 503`, async () => {
    const clock = { ms: Date.parse("2026-12-23T01:00:00Z") };
    const { req, store, d1 } = await createClient({ mode, clockRef: clock });

    assert.equal((await req("GET", "/api/now", undefined, { auth: false })).status, 401);
    assert.equal((await req("POST", "/api/now")).status, 405);
    assert.equal((await req("GET", "/api/now/state")).status, 405);
    assert.equal((await req("GET", "/api/now/events")).status, 405);
    assert.equal((await req("GET", `/api/now/events/${UUID(99)}/undo`)).status, 405);

    let errRes;
    if (d1) {
      const origPrepare = d1.db.prepare;
      d1.db.prepare = () => { throw new Error("boom"); };
      errRes = await req("GET", "/api/now");
      d1.db.prepare = origPrepare;
    } else {
      const orig = store.getNowSnapshot;
      store.getNowSnapshot = async () => { throw new Error("boom"); };
      errRes = await req("GET", "/api/now");
      store.getNowSnapshot = orig;
    }
    assert.equal(errRes.status, 503);
    assert.equal(errRes.data.code, "NOW_UNAVAILABLE");
  });
}

test("10. backup verifyRestore accepts 18-table and legacy 16-table backups, rejects 17-table backup", async (t) => {
  const store = createInMemoryOperationalStore();
  const nowIso = "2026-12-23T01:00:00Z";
  await store.saveNowState({
    ownerId: OWNER_A,
    expectedVersion: 0,
    dataJson: JSON.stringify({ plan: { w: 40, r: 10 }, wishes: [], wants: [], rewards: {}, timer: null }),
    nowIso
  });
  await store.recordNowEvent({
    ownerId: OWNER_A,
    event: { id: UUID(50), kind: "done", task_id: "t1", title: "backup", minutes: 10, counts_today: 1, left_count: 0, reason: "" },
    todayKst: "2026-12-23",
    nowIso
  });

  const res = await handleBackupExport({
    method: "GET", requestId: "r1", store, ownerId: OWNER_A, nowFn: Date.now, safeAudit: async () => {}
  });
  const file18 = await res.json();
  assert.equal(Object.keys(file18.data).length, 18);
  const db18 = verifyRestore(JSON.stringify(file18));
  t.after(() => db18.close());

  const { now_state, now_events, ...data16 } = file18.data;
  const base16 = {
    ...file18,
    data: data16,
    counts: Object.fromEntries(Object.keys(data16).map((k) => [k, data16[k].length])),
    checksum_sha256: sha256(data16)
  };
  delete base16.envelope_sha256;
  base16.envelope_sha256 = sha256(base16);
  const db16 = verifyRestore(JSON.stringify(base16));
  t.after(() => db16.close());

  const data17 = { ...data16, now_state };
  const base17 = {
    ...file18,
    data: data17,
    counts: Object.fromEntries(Object.keys(data17).map((k) => [k, data17[k].length])),
    checksum_sha256: sha256(data17)
  };
  delete base17.envelope_sha256;
  base17.envelope_sha256 = sha256(base17);
  assert.throws(() => verifyRestore(JSON.stringify(base17)));
});

for (const mode of ["d1", "memory"]) {
  test(`[${mode}] day start keeps events before it on the previous day`, async () => {
    const clock = { ms: Date.parse("2026-12-23T17:00:00Z") }; // 2026-12-24 02:00 KST
    const { req } = await createClient({ mode, clockRef: clock });
    for (const day_start of [-1, 721, 1.5, "07:00", null]) {
      const bad = await req("PATCH", "/api/now/state", { expected_version: 0, changes: { day_start } });
      assert.equal(bad.status, 400);
    }
    const saved = await req("PATCH", "/api/now/state", { expected_version: 0, changes: { day_start: 420 } });
    assert.equal(saved.data.state.day_start, 420);
    const other = await req("PATCH", "/api/now/state", { expected_version: 1, changes: { plan: { w: 30, r: 10 } } });
    assert.equal(other.data.state.day_start, 420);

    const postpone = (n) =>
      req("POST", "/api/now/events", { id: UUID(700 + n), kind: "postpone", task_id: "t", title: "t" });
    for (const n of [1, 2, 3]) assert.equal((await postpone(n)).status, 201);
    assert.equal((await postpone(4)).data.code, "POSTPONE_LIMIT");
    const night = await req("GET", "/api/now");
    assert.equal(night.data.today, "2026-12-23");
    assert.equal(night.data.postponed_today, 3);

    clock.ms = Date.parse("2026-12-23T21:59:00Z"); // 06:59
    assert.equal((await req("GET", "/api/now")).data.today, "2026-12-23");
    clock.ms = Date.parse("2026-12-23T22:00:00Z"); // 07:00
    const morning = await req("GET", "/api/now");
    assert.equal(morning.data.today, "2026-12-24");
    assert.equal(morning.data.postponed_today, 0);
    assert.equal((await postpone(5)).status, 201);
  });
}

for (const mode of ["d1", "memory"]) {
  test(`[${mode}] the last opening is kept from two owner days away until restart`, async () => {
    const at = (s) => Date.parse(s + ":00+09:00");
    const clock = { ms: at("2026-12-21T10:00") };
    const { req } = await createClient({ mode, clockRef: clock });
    const open = async (restart = false) => (await req("POST", "/api/now/seen", { restart })).data;

    assert.equal((await open()).away, false);
    const saved = await req("PATCH", "/api/now/state", { expected_version: 1, changes: { day_start: 420 } });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.state.seen, clock.ms);

    clock.ms = at("2026-12-22T23:00");
    const last = clock.ms;
    assert.equal((await open()).away, false);
    // Still the 23rd until 07:00.
    clock.ms = at("2026-12-24T06:59");
    const read = await req("GET", "/api/now");
    assert.equal(read.data.state.seen, last);
    clock.ms = at("2026-12-24T07:00");
    for (const _ of [1, 2]) {
      const away = await open();
      assert.equal(away.away, true);
      assert.equal(away.seen, last);
    }
    assert.equal((await open(true)).away, false);
    assert.equal((await open()).away, false);

    // Opening the app never invalidates another device's version.
    const other = await req("PATCH", "/api/now/state", { expected_version: 2, changes: { plan: { w: 30, r: 10 } } });
    assert.equal(other.status, 200);
    assert.equal(other.data.state.seen, clock.ms);

    clock.ms = at("2026-12-26T06:59");
    assert.equal((await open()).away, false);
    for (const body of [{}, { restart: "yes" }, []]) {
      assert.equal((await req("POST", "/api/now/seen", body)).status, 400);
    }
    assert.equal((await req("GET", "/api/now/seen")).status, 405);
    assert.equal((await req("PATCH", "/api/now/state", { expected_version: 3, changes: { seen: 1 } })).status, 400);
  });
}

for (const mode of ["d1", "memory"]) {
  test("firsts persist across unrelated writes and visits: " + mode, async () => {
    const clockRef = { ms: Date.parse("2026-12-23T01:00:00Z") };
    const { req, store } = await createClient({ mode, clockRef });
    await store.saveNowState({
      ownerId: OWNER_A, expectedVersion: 0, dataJson: '{"wants":[]}',
      nowIso: new Date(clockRef.ms).toISOString()
    });
    const read = async () => (await req("GET", "/api/now")).data;
    assert.deepEqual((await read()).state.firsts, []);
    const firsts = [{ t: "구름 도감", a: "사진 한 장 펼치기" }];
    for (const changes of [{ firsts }, { timer: { run: { five: true } } }]) {
      const patch = { expected_version: (await read()).version, changes };
      assert.equal((await req("PATCH", "/api/now/state", patch)).status, 200);
      assert.deepEqual((await read()).state.firsts, firsts);
    }
    assert.equal((await req("POST", "/api/now/seen", { restart: false })).status, 200);
    assert.deepEqual((await read()).state.firsts, firsts);
  });

  test("invalid first steps are rejected: " + mode, async () => {
    const { req } = await createClient({ mode, clockRef: { ms: Date.parse("2026-12-23T01:00:00Z") } });
    const pair = { t: "등대 모형", a: "종이 꺼내기" };
    for (const firsts of [Array(41).fill(pair), [{ ...pair, a: "x".repeat(41) }],
      [{ ...pair, t: "x".repeat(101) }], [{ ...pair, t: "" }], [{ ...pair, a: "" }],
      [{ ...pair, a: " " }], [{ ...pair, extra: 1 }], [null], {}]) {
      const r = await req("PATCH", "/api/now/state", { expected_version: 0, changes: { firsts } });
      assert.equal(r.status, 400);
      assert.equal(r.data.code, "INVALID_NOW_STATE");
    }
  });
}
