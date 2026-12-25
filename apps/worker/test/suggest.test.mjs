import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { readIdeas } from "../src/handlers/suggest.js";
import { signDevJwtHs256 } from "../src/security.js";

const KEY = "synthetic-suggest-dev-hs256-key-2026-12-26";
const NOW = Date.parse("2026-12-26T03:00:00Z");
const ANSWER = JSON.stringify([{ title: "책상 정리하기", minutes: 10 }, { title: "노래 한 곡 듣기", minutes: 5 }, { title: "영어 단어 보기", minutes: 90 }]);

async function client({ env = {}, answer = () => ANSWER, done = [] } = {}) {
  const calls = [];
  const app = createWorkerApp({
    now: () => NOW,
    calendarTasks: { listDoneTasks: async () => done, listOpenTasks: async () => [], listTodayEvents: async () => [] },
    openaiAdapter: {
      name: "openai_api", model: "synthetic", isExternal: true, consumesQuota: true, estimatedCostUsd: 0.002,
      async generate(input) { calls.push(input); return { text: answer() }; }
    }
  });
  const all = {
    APP_ENV: "development", OWNER_ALLOWED_EMAIL: "owner@example.invalid", DEV_JWT_HS256_SECRET: KEY, AI_PROVIDER: "deterministic",
    EXTERNAL_SEND_ENABLED: "false", SUGGEST_AI_ENABLED: "true", EMERGENCY_KILL_SWITCH: "false", OPENAI_API_KEY: "synthetic_configured_key", ...env
  };
  const iat = NOW / 1000;
  const token = await signDevJwtHs256({ email: all.OWNER_ALLOWED_EMAIL, iat, exp: iat + 600 }, KEY);
  const post = async (path, body, method = "POST") => {
    const res = await app.fetch(new Request("https://example.test/api/" + path, {
      method, headers: { "content-type": "application/json", "cf-access-jwt-assertion": token }, body: body && JSON.stringify(body)
    }), all);
    return { status: res.status, data: await res.json() };
  };
  return { post, calls };
}
const ask = { owner_pressed: true, energy_mode: "normal", minutes_left: 300 };

test("suggestions are asked for once, with goals and finished names only", async () => {
  const { post, calls } = await client({ done: [{ title: "방 청소" }, { title: "비밀번호: hunter2-secret" }, { title: "방 청소" }] });
  await post("goals", { title: "기타 연습 이어가기", horizon: "long", reason: "비공개 이유", done_criteria: "공연" });
  await post("memos", { content: "비공개 메모" });
  const { data } = await post("suggest", ask);
  assert.deepEqual(data.ideas, [{ title: "책상 정리하기", minutes: 10 }, { title: "노래 한 곡 듣기", minutes: 5 }]);
  assert.equal(calls.length, 1);
  const sent = JSON.stringify(calls[0]);
  assert.match(sent, /기타 연습 이어가기/);
  assert.equal(sent.match(/방 청소/g).length, 1);
  assert.doesNotMatch(sent, /hunter2|비공개/);
});

test("the switch opens only this button, and the other guards still hold", async () => {
  const only = await client();
  assert.equal((await only.post("ai/external", { provider: "openai_api", prompt: "synthetic" })).data.ok, false);
  assert.equal((await only.post("m4/readiness", null, "GET")).data.checks.suggest_ai_ready, true);
  assert.equal(only.calls.length, 0);
  for (const [env, code] of [
    [{ SUGGEST_AI_ENABLED: "false" }, "AI_OFF"],
    [{ EMERGENCY_KILL_SWITCH: "true" }, "AI_OFF"],
    [{ AI_DAILY_LIMIT: "1" }, "AI_LIMIT"]
  ]) {
    const { post, calls } = await client({ env });
    if (code === "AI_LIMIT") assert.equal((await post("suggest", ask)).data.ok, true);
    const { data } = await post("suggest", ask);
    assert.deepEqual([data.ok, data.code], [false, code]);
    assert.equal(calls.length, code === "AI_LIMIT" ? 1 : 0);
  }
});

test("a bad request or a failed answer never calls twice", async () => {
  const { post, calls } = await client({ answer: () => { throw Error("lost"); } });
  assert.equal((await post("suggest", { ...ask, owner_pressed: false })).status, 403);
  assert.equal((await post("suggest", { ...ask, energy_mode: "rest" })).status, 400);
  assert.equal((await post("suggest", { ...ask, minutes_left: "많이" })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await post("suggest", ask)).data.code, "AI_FAILED");
  assert.equal(calls.length, 1);
});

test("only short, plain ideas of the agreed shape are kept", () => {
  const rows = [
    { title: "주식 알아보기", minutes: 5 }, { title: "=IMPORTXML(1)", minutes: 5 }, { title: "너무 긴 일", minutes: 31 },
    { title: "창문 열기", minutes: "5" }, { title: "<b>물 마시기</b>", minutes: 5 }, { title: "스트레칭하기", minutes: 5 }, { title: "스트레칭하기", minutes: 6 }
  ];
  assert.deepEqual(readIdeas("답:\n```json\n" + JSON.stringify(rows) + "\n```", 30), [{ title: "b 물 마시기 /b", minutes: 5 }, { title: "스트레칭하기", minutes: 5 }]);
  assert.deepEqual(readIdeas("죄송해요", 60), []);
  assert.deepEqual(readIdeas("[1, null]", 60), []);
});
