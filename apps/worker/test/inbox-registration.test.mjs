import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { createWorkerApp } from "../src/app.js";
import { createD1OperationalStore, createInMemoryOperationalStore } from "../src/d1-store.js";
import { registrationOf } from "../src/handlers/proactive-candidates.js";
import { signDevJwtHs256 } from "../src/security.js";

const KEY = "synthetic-inbox-test-key-2026-12-26";
const OWNER = "owner@sonseo.test";
const MINUTE = 60_000;

function d1() {
  const sqlite = new DatabaseSync(":memory:");
  const dir = path.resolve("apps/worker/migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  const runner = (stmt, args) => ({
    all: async () => ({ results: stmt.all(...args) }),
    first: async () => stmt.get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(stmt.run(...args).changes) } })
  });
  return { prepare: (sql) => {
    const stmt = sqlite.prepare(sql);
    return { bind: (...args) => runner(stmt, args), ...runner(stmt, []) };
  } };
}

async function setup(mode) {
  const s = { ms: Date.parse("2026-12-26T01:00:00Z") };
  const store = mode === "d1" ? createD1OperationalStore(d1()) : createInMemoryOperationalStore();
  s.google = createSyntheticCalendarTasks();
  const app = createWorkerApp({ now: () => s.ms, store, calendarTasks: s.google });
  const env = { APP_ENV: "development", AUTH_MODE: "strict", OWNER_ALLOWED_EMAIL: OWNER, DEV_JWT_HS256_SECRET: KEY,
    AI_PROVIDER: "deterministic", EXTERNAL_SEND_ENABLED: "false", TELEGRAM_SEND_ENABLED: "false", EMERGENCY_KILL_SWITCH: "false" };
  s.req = async (method, url, body) => {
    const sec = Math.floor(s.ms / 1000);
    const token = await signDevJwtHs256({ email: OWNER, iat: sec - 60, exp: sec + 3600 }, KEY);
    const res = await app.fetch(new Request("https://api.test" + url, {
      method, headers: { "content-type": "application/json", "Cf-Access-Jwt-Assertion": token },
      body: body && JSON.stringify(body)
    }), env);
    return { status: res.status, data: await res.json() };
  };
  const made = await s.req("POST", "/api/proactive/extract/call",
    { source_access_approved: true, call_meta: {}, transcript: "내일 견본 확인하기." });
  s.id = made.data.candidates[0].id;
  s.review = (decision) => s.req("POST", `/api/proactive/candidates/${s.id}/review`, { decision });
  s.card = (await s.review("approve")).data.approval.id;
  s.confirm = () => s.req("POST", `/api/approvals/${s.card}/approve`);
  s.reg = async () => (await s.req("GET", "/api/proactive/candidates")).data.candidates[0].registration;
  s.count = async () => (await s.google.listOpenTasks()).filter((t) => t.title.includes("견본")).length;
  return s;
}

for (const mode of ["d1", "memory"]) {
  test("an expired card is not registered and can be registered once: " + mode, async () => {
    const s = await setup(mode);
    assert.equal((await s.reg()).state, "waiting");
    assert.equal((await s.review("retry")).status, 409);
    s.ms += 11 * MINUTE;
    assert.deepEqual(await s.reg(), { state: "none", reason: "expired", can_retry: true });
    assert.equal((await s.review("retry")).data.code, "APPROVAL_EXECUTED");
    assert.equal((await s.reg()).state, "done");
    assert.equal((await s.review("retry")).status, 409);
    assert.equal(await s.count(), 1);
  });

  test("a cancelled card is not registered: " + mode, async () => {
    const s = await setup(mode);
    await s.req("POST", `/api/approvals/${s.card}/reject`);
    assert.deepEqual(await s.reg(), { state: "none", reason: "cancelled", can_retry: true });
    assert.equal(await s.count(), 0);
  });

  test("a refused write is not registered, then succeeds: " + mode, async () => {
    const s = await setup(mode);
    const write = s.google.addApprovedTask;
    s.google.addApprovedTask = async () => ({ ok: false, code: "GOOGLE_TASKS_WRITE_FORBIDDEN" });
    assert.equal((await s.confirm()).status, 400);
    assert.deepEqual(await s.reg(), { state: "none", reason: "failed", can_retry: true });
    s.google.addApprovedTask = write;
    assert.equal((await s.review("retry")).status, 200);
    assert.equal((await s.reg()).state, "done");
  });

  test("a lost answer stays unknown and a retry never duplicates: " + mode, async () => {
    const s = await setup(mode);
    const write = s.google.addApprovedTask;
    s.google.addApprovedTask = async (input) => {
      await write(input);
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    };
    await s.confirm();
    assert.deepEqual(await s.reg(), { state: "unknown", reason: null, can_retry: false });
    s.ms += 2 * MINUTE;
    assert.equal((await s.reg()).can_retry, true);
    s.google.addApprovedTask = write;
    const both = await Promise.all([s.review("retry"), s.review("retry")]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await s.reg()).state, "done");
    assert.equal(await s.count(), 1);
  });
}

test("cards approved before results were kept are never called registered", () => {
  const now = Date.parse("2026-12-26T01:00:00Z");
  const old = { status: "approved", action_type: "task_create", payload: {}, expires_at: "", resolved_at: "2026-12-24T01:00:00Z" };
  assert.deepEqual(registrationOf(old, now), { state: "unknown", reason: null, can_retry: false });
  assert.equal(registrationOf({ ...old, action_type: "calendar_create" }, now).can_retry, true);
  assert.equal(registrationOf(undefined, now).state, "unknown");
});
