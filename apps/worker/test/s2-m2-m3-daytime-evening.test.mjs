import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticMemoryCore } from "@sonseo/google-bridge";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-m2-m3-dev-hs256-key-2026-12-11";
const TEST_OWNER = "owner@example.invalid";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: TEST_OWNER,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    AI_PROVIDER: "deterministic",
    ...overrides
  };
}

async function makeOwnerHeaders(env) {
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = await signDevJwtHs256(
    { email: env.OWNER_ALLOWED_EMAIL, iat: nowSec, exp: nowSec + 600 },
    env.DEV_JWT_HS256_SECRET
  );
  return {
    "content-type": "application/json",
    "cf-access-jwt-assertion": jwt
  };
}

test("S2-M2: User-confirmed status only, Option A repeat-low charge-day suggestion, Goal Compass non-judgmental check & idea archive", async () => {
  const app = createWorkerApp({ memoryCore: createSyntheticMemoryCore({ seedFixtures: false }) });
  const env = makeEnv();
  const headers = await makeOwnerHeaders(env);

  // Seed active goal + Morning Start
  await app.fetch(
    new Request("http://localhost:8787/api/goals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "능동형 개인 비서 완성",
        horizon: "long",
        reason: "하루의 시작과 마무리를 안정적으로 지키기 위해",
        importance: "high",
        done_criteria: "Daily Life Cycle 통과"
      })
    }),
    env
  );

  const mRes = await app.fetch(
    new Request("http://localhost:8787/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-12-11", started_at: "2026-12-10T21:30:00.000Z" })
    }),
    env
  );
  const mData = await mRes.json();
  const coreTaskId = mData.core_tasks[0].id;

  // 1. Auto-complete WITHOUT user_confirmed: true MUST be rejected (403)
  const unconfirmed = await app.fetch(
    new Request(`http://localhost:8787/api/daily/core-task/${coreTaskId}/status`, {
      method: "POST",
      headers,
      body: JSON.stringify({ execution_status: "completed" })
    }),
    env
  );
  assert.equal(unconfirmed.status, 403);
  assert.equal((await unconfirmed.json()).code, "USER_CONFIRMATION_REQUIRED");

  // 2. Explicit user_confirmed: true succeeds
  const confirmed = await app.fetch(
    new Request(`http://localhost:8787/api/daily/core-task/${coreTaskId}/status`, {
      method: "POST",
      headers,
      body: JSON.stringify({ execution_status: "completed", user_confirmed: true })
    }),
    env
  );
  assert.equal(confirmed.status, 200);
  const cData = await confirmed.json();
  assert.equal(cData.task.execution_status, "completed");
  assert.equal(cData.auto_completed, false);

  // 3. Option A Adaptive Day: 2 recent 'low' days triggers `suggest_charge_day: true`, zero auto schedule mutation
  await app.fetch(
    new Request("http://localhost:8787/api/daily/condition", {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-12-10", energy_mode: "low" })
    }),
    env
  );
  const cond2 = await (
    await app.fetch(
      new Request("http://localhost:8787/api/daily/condition", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-11", energy_mode: "low" })
      }),
      env
    )
  ).json();
  assert.equal(cond2.ok, true);
  assert.equal(cond2.proposal.energy_mode, "low");
  assert.equal(cond2.proposal.suggest_charge_day, true);
  assert.equal(cond2.proposal.auto_schedule_mutated, false);

  // 4. Goal Compass non-judgmental drift check + archive new interest to D1 memos
  const driftRes = await app.fetch(
    new Request("http://localhost:8787/api/daily/goal-check", {
      method: "POST",
      headers,
      body: JSON.stringify({
        current_activity: "스마트워치 음성 메모 디자인 아이디어 탐색",
        save_as_idea: true
      })
    }),
    env
  );
  assert.equal(driftRes.status, 200);
  const driftData = await driftRes.json();
  assert.equal(driftData.check.is_estimate, true);
  assert.equal(driftData.check.auto_goal_mutated, false);
  assert.ok(driftData.saved_idea_memo?.id);
});

test("S2-M3: Evening Review (skip normal, unverified vs confirmed, pending memory split, crisis safety override, ₩0 goodnight & next-day non-auto-rollover)", async () => {
  const app = createWorkerApp({ memoryCore: createSyntheticMemoryCore({ seedFixtures: false }) });
  const env = makeEnv({ EXTERNAL_SEND_ENABLED: "false", EMERGENCY_KILL_SWITCH: "true" });
  const headers = await makeOwnerHeaders(env);

  // 1. Crisis text in evening review triggers safety-first override (halts productivity prompts)
  const crisis = await (
    await app.fetch(
      new Request("http://localhost:8787/api/daily/evening/review", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-11", difficulties_text: "너무 힘들어서 죽고 싶다" })
      }),
      env
    )
  ).json();
  assert.equal(crisis.response_mode, "safety_first");
  assert.equal(crisis.safety_override, true);
  assert.match(crisis.guidance_text, /109/);

  // 2. Skip evening review -> normal status with ₩0 goodnight fallback
  const skipRes = await (
    await app.fetch(
      new Request("http://localhost:8787/api/daily/evening/review", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-10", status: "skipped" })
      }),
      env
    )
  ).json();
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.review.status, "skipped");
  assert.equal(skipRes.review.goodnight_mode, "deterministic_fallback");

  // 3. Complete evening review on 2026-12-11 with idea + pending memory candidate + handoff note
  const rev1 = await (
    await app.fetch(
      new Request("http://localhost:8787/api/daily/evening/review", {
        method: "POST",
        headers,
        body: JSON.stringify({
          date: "2026-12-11",
          status: "completed",
          achievements_text: "S2-M1 테스트 통과",
          helpful_methods_text: "10분 초경량 스위치",
          incomplete_reason: "오후 회의 연장",
          next_day_handoff_note: "내일은 S2-M4 알림 예산 검토부터 시작",
          save_idea_text: "저녁 리뷰 1초 감정 칩 아이디어",
          memory_candidate_text: "오후 회의가 길어지면 10분 초경량 모드가 효과적임",
          use_ai: true
        })
      }),
      env
    )
  ).json();
  assert.equal(rev1.ok, true);
  assert.equal(rev1.review.id, "drv_2026-12-11");
  assert.equal(rev1.review.goodnight_mode, "deterministic_fallback");
  assert.equal(rev1.auto_rolled_over, false);
  assert.ok(rev1.saved_idea_memo?.id);
  assert.ok(rev1.candidate?.id);
  assert.equal(rev1.candidate.status, "pending");

  // 4. Editing same date updates existing review ID (zero duplicates)
  const rev2 = await (
    await app.fetch(
      new Request("http://localhost:8787/api/daily/evening/review", {
        method: "POST",
        headers,
        body: JSON.stringify({
          date: "2026-12-11",
          status: "completed",
          achievements_text: "S2-M1~M3 테스트 모두 통과"
        })
      }),
      env
    )
  ).json();
  assert.equal(rev2.review.id, "drv_2026-12-11");
  assert.equal(rev2.review.achievements_text, "S2-M1~M3 테스트 모두 통과");

  // 5. Next day (2026-12-12) GET /api/daily/today surfaces previous review as reference ONLY (auto_rolled_over: false)
  const nextDay = await (
    await app.fetch(new Request("http://localhost:8787/api/daily/today?date=2026-12-12", { headers }), env)
  ).json();
  assert.equal(nextDay.ok, true);
  assert.equal(nextDay.previous_review_reference.kst_date, "2026-12-11");
  assert.equal(nextDay.previous_review_reference.auto_rolled_over, false);
  assert.match(nextDay.previous_review_reference.next_day_handoff_note, /S2-M4/);

  // 6. GET /api/daily/evening never auto-completes calendar events
  const evRead = await (
    await app.fetch(new Request("http://localhost:8787/api/daily/evening?date=2026-12-11", { headers }), env)
  ).json();
  assert.equal(evRead.ok, true);
  for (const item of evRead.comparison.items) {
    assert.equal(item.auto_completed, false);
  }
});
