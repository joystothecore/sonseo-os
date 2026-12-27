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

const origin = "http://localhost:8788";
async function call(app, path, method = "GET", signed = true, payload) {
  const headers = signed ? await makeHeaders({ origin }) : { origin };
  const response = await app.fetch(new Request("https://example.test" + path, { headers, method, body: JSON.stringify(payload) }), BASE_ENV);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  const id = response.headers.get("x-request-id");
  assert.ok(id);
  if (method === "OPTIONS") return response.status;
  const body = await response.json();
  assert.equal(body.request_id, id);
  return { status: response.status, body };
}

test("app API and per-app fallback state", () => {
  const app = createWorkerApp();
  assert.deepEqual(Object.keys(app).sort(), ["fetch", "getMemoryCore", "scheduled", "store"]);
  assert.notEqual(app.store, createWorkerApp().store);
  assert.equal(app.getMemoryCore(), app.getMemoryCore());
});

test("preflight and authentication precede route lookup", async () => {
  const app = createWorkerApp();
  assert.equal(await call(app, "/unknown", "OPTIONS", false), 204);
  assert.equal((await call(app, "/unknown", "GET", false)).status, 401);
  assert.equal((await call(app, "/unknown")).status, 404);
  assert.equal((await call(app, "/api/memos/memo_test", "PATCH", false, { content: "test" })).status, 401);
});

test("latest aliases preserve the owner, limit and channel, and reject writes", async () => {
  const calls = [];
  const app = createWorkerApp({ store: { async getLatestSessionWithMessages(args) {
    calls.push(args);
    return { session: { id: "syn" }, messages: [] };
  } } });
  for (const path of ["/sessions/latest", "/api/sessions/latest/"]) {
    assert.equal((await call(app, path + "?channel=web")).body.session.id, "syn");
    assert.equal((await call(app, path, "POST")).status, 405);
    assert.equal((await call(app, path, "GET", false)).status, 401);
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].ownerId, OWNER);
  assert.equal(calls[0].limit, 30);
  assert.equal(calls[0].channel, "web");
});

test("async store errors stay inside the request audit boundary", async () => {
  const audit = [];
  const app = createWorkerApp({ store: {
    async getLatestSessionWithMessages() { throw new Error("synthetic detail"); },
    async recordAudit(entry) { audit.push(entry); }
  } });
  const { status, body } = await call(app, "/api/sessions/latest");
  assert.equal(status, 500);
  assert.equal(body.code, "INTERNAL_FAIL_CLOSED");
  assert.equal(JSON.stringify(body).includes("synthetic detail"), false);
  assert.equal(audit.at(-1).requestId, body.request_id);
  assert.equal(audit.at(-1).code, "INTERNAL_OTHER");
  assert.equal(audit.length, 1);
});

test("memo writes require authentication and use the verified owner exactly once", async () => {
  const calls = [];
  const app = createWorkerApp({ store: {
    async saveMemo(data) {
      calls.push(data);
      return { id: "memo_syn", ...data };
    }
  } });
  const payload = { content: " synthetic ", ownerId: "other@example.test" };
  assert.equal((await call(app, "/api/memos", "POST", false, payload)).status, 401);
  assert.equal((await call(app, "/memos", "POST", true, { content: "" })).status, 400);
  assert.equal(calls.length, 0);
  const result = await call(app, "/api/memos", "POST", true, payload);
  assert.equal(result.status, 201);
  assert.equal(result.body.memo.id, "memo_syn");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ownerId, OWNER);
  assert.equal(calls[0].sourceChannel, "web");
  assert.equal(calls[0].content, "synthetic");
});
