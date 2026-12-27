import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createWorkerApp } from "../src/app.js";
import { createInMemoryOperationalStore } from "../src/d1-store.js";
import { jsonResponse, signDevJwtHs256 } from "../src/security.js";
import { faultOf, kindOf, placeOf, routeOf } from "../src/services/outcome.js";

const env = {
  APP_ENV: "development",
  OWNER_ALLOWED_EMAIL: "owner@example.invalid",
  DEV_JWT_HS256_SECRET: "synthetic-secret-for-tests"
};
const PRIVATE = "비밀 할 일 제목";

async function setup({ store: patch = {}, google } = {}) {
  const audit = [];
  const store = Object.assign(createInMemoryOperationalStore(), { async recordAudit(entry) { audit.push(entry); } }, patch);
  const down = async () => { throw Object.assign(new Error(PRIVATE), { code: "GOOGLE_OAUTH_REAUTH_REQUIRED" }); };
  const calendarTasks = google || { listTaskBoard: down, listTodayEvents: down, listEventsInRange: down, listDoneTasks: down, listOpenTasks: down };
  const app = createWorkerApp({ store, calendarTasks });
  const sec = Math.floor(Date.now() / 1000);
  const jwt = await signDevJwtHs256({ email: env.OWNER_ALLOWED_EMAIL, iat: sec, exp: sec + 600 }, env.DEV_JWT_HS256_SECRET);
  const call = async (path, init = {}) => {
    const res = await app.fetch(new Request("https://synthetic.invalid" + path, {
      ...init, headers: { "cf-access-jwt-assertion": jwt, ...init.headers }
    }), env);
    return { status: res.status, headers: res.headers, body: await res.json() };
  };
  return { audit, call };
}

async function quietly(run) {
  const lines = [];
  const real = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  try {
    await run();
  } finally {
    console.error = real;
  }
  return lines;
}

test("a Google outage leaves one line and the answer stays as it was", async () => {
  const { audit, call } = await setup();
  for (const [path, status, route] of [
    ["/api/tasks", 200, "GET /api/tasks"],
    ["/api/schedule", 200, "GET /api/schedule"],
    ["/api/tasks/done?from=2026-12-01&to=2026-12-02", 502, "GET /api/tasks/done"]
  ]) {
    audit.length = 0;
    const got = await call(path);
    assert.equal(got.status, status);
    assert.equal(audit.length, 1);
    const { layer, requestId, action, decision, code } = audit[0];
    assert.deepEqual({ layer, requestId, action, decision, code }, {
      layer: "WORKER_RESULT", requestId: got.body.request_id, action: route,
      decision: "FALLBACK", code: "GOOGLE_OAUTH_REAUTH_REQUIRED"
    });
  }
  const { body } = await call("/api/tasks");
  assert.deepEqual(Object.keys(body), ["ok", "degraded", "error_code", "count", "tasks", "archived", "request_id"]);
});

test("a handler's own 503 leaves a line", async () => {
  const { audit, call } = await setup({ store: { async getNowSnapshot() { throw new Error("D1_ERROR"); } } });
  assert.equal((await call("/api/now?from=2026-12-01&to=2026-12-02")).status, 503);
  assert.deepEqual(audit.map((a) => [a.action, a.code]), [["GET /api/now", "NOW_UNAVAILABLE"]]);
});

test("an unexpected error is sorted, told once, and its message is kept nowhere", async () => {
  const { audit, call } = await setup({ store: { async listGoals() { throw new Error("D1_ERROR: " + PRIVATE); } } });
  let got;
  const lines = await quietly(async () => { got = await call("/api/goals"); });
  assert.equal(got.status, 500);
  assert.equal(got.body.code, "INTERNAL_FAIL_CLOSED");
  assert.deepEqual(audit.map((a) => [a.layer, a.action, a.code]), [["WORKER_FAIL_CLOSED", "GET /api/goals", "INTERNAL_D1"]]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /INTERNAL_D1 .*error-trail\.test\.mjs/);
  assert.equal(JSON.stringify([audit, lines, got.body]).includes(PRIVATE), false);
});

test("success and ordinary refusals add nothing, and a refused path keeps no id", async () => {
  const { audit, call } = await setup({ google: { listTaskBoard: async () => ({ tasks: [], archived: [] }) } });
  await call("/api/tasks");
  await call("/api/health");
  await call("/api/nowhere");
  await call("/api/tasks?x=1", { method: "PUT" });
  assert.equal(audit.length, 0);
  await call("/api/tasks/cnAtODZPLXhv/update", { method: "POST", headers: { "cf-access-jwt-assertion": "" } });
  assert.deepEqual(audit.map((a) => [a.action, a.code]), [["POST /api/tasks/:id/update", "AUTH_TOKEN_MISSING"]]);
});

test("a failing audit store does not change the answer", async () => {
  const { call } = await setup({ store: { async recordAudit() { throw new Error("full"); } } });
  const got = await call("/api/tasks");
  assert.equal(got.status, 200);
  assert.equal(got.body.degraded, true);
});

test("codes, kinds and places never carry free text", () => {
  assert.equal(faultOf(jsonResponse({ ok: false, code: PRIVATE }, { status: 502 })), "UNKNOWN_CODE");
  assert.equal(faultOf(jsonResponse({ ok: true, degraded: true })), "DEGRADED");
  assert.equal(faultOf(new Response("", { status: 503 })), "HTTP_503");
  assert.equal(faultOf(jsonResponse({ ok: false, code: "PREVIEW_NONE" }, { status: 502 })), null);
  assert.equal(faultOf(jsonResponse({ ok: false, code: "TASK_CHANGED" }, { status: 400 })), null);
  assert.equal(kindOf(Object.assign(new Error("x"), { name: "TimeoutError" })), "INTERNAL_TIMEOUT");
  assert.equal(kindOf(new TypeError("x")), "INTERNAL_TYPE");
  assert.equal(kindOf(null), "INTERNAL_OTHER");
  assert.equal(placeOf(new Error(`${PRIVATE}\n    at ${PRIVATE}`)).includes(PRIVATE), false);
  assert.equal(routeOf("시험", "/api/tasks"), "OTHER /api/tasks");
});

test("every fixed word of a route is known", () => {
  const source = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const words = new Set();
  for (const [, path] of source.matchAll(/pathname === "([^"]+)"/g)) path.split("/").filter(Boolean).forEach((w) => words.add(w));
  for (const [, pattern] of source.matchAll(/pathname\.match\(\/\^(.+)\$\/\)/g)) {
    pattern.replace(/\[[^\]]*\](?:\+|\{[^}]*\})?/g, " ").match(/[a-z][a-z0-9-]+/g).forEach((w) => words.add(w));
  }
  words.delete("memo_");
  assert.ok(words.size > 60);
  assert.deepEqual([...words].filter((word) => routeOf("GET", "/" + word) !== "GET /" + word), []);
});
