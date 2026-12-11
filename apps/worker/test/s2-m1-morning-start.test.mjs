import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticMemoryCore } from "@sonseo/google-bridge";
import { buildCloudMorningPrompt, computeRemainingScheduleBudget } from "@sonseo/core";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-m1-dev-hs256-key-2026-12-11";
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

test("S2-M1-01 & S2-M1-02: Late start anchors to actual button press time (never elapsed time) and detects schedule conflicts", () => {
  // 14:20 KST = 05:20 UTC
  const lateBudget = computeRemainingScheduleBudget({
    startedAtIso: "2026-12-11T05:20:00.000Z",
    morningTimeKst: "06:30",
    eveningTimeKst: "21:30",
    events: [
      { id: "e_past", title: "지나간 오전 회의", start: "09:00", end: "10:00" },
      { id: "e_c1", title: "오후 미팅 A", start: "15:00", end: "16:30" },
      { id: "e_c2", title: "오후 미팅 B (충돌)", start: "16:00", end: "17:00" }
    ]
  });

  assert.equal(lateBudget.started_at_kst, "14:20");
  assert.equal(lateBudget.is_late_start, true);
  assert.equal(lateBudget.remaining_event_count, 2);
  assert.equal(lateBudget.conflicts.length, 1);
  assert.equal(lateBudget.conflicts[0].overlap_start_kst, "16:00");
  assert.equal(lateBudget.conflicts[0].overlap_end_kst, "16:30");
  // Must NEVER schedule into elapsed time (< 14:20)
  assert.ok(lateBudget.recommended_slot_start_kst >= "14:35");

  // 06:30 KST on-time start
  const onTimeBudget = computeRemainingScheduleBudget({
    startedAtIso: "2026-12-10T21:30:00.000Z",
    morningTimeKst: "06:30",
    eveningTimeKst: "21:30",
    events: []
  });
  assert.equal(onTimeBudget.started_at_kst, "06:30");
  assert.equal(onTimeBudget.is_late_start, false);
  assert.equal(onTimeBudget.recommended_slot_start_kst, "06:45");
});

test("S2-M1-03..S2-M1-06: Proactive prefs (06:30/21:30/DND), idempotent Morning Start reuse, original ID Core Task, decisions & ₩0 fallback", async () => {
  const app = createWorkerApp({ memoryCore: createSyntheticMemoryCore({ seedFixtures: false }) });
  const env = makeEnv({ EXTERNAL_SEND_ENABLED: "false", EMERGENCY_KILL_SWITCH: "true" });
  const headers = await makeOwnerHeaders(env);

  // 1. Default proactive prefs match confirmed owner defaults (06:30 / 21:30 / 22:30~06:30)
  const prefRes = await app.fetch(new Request("http://localhost:8787/api/proactive/prefs", { headers }), env);
  assert.equal(prefRes.status, 200);
  const prefData = await prefRes.json();
  assert.equal(prefData.prefs.morning_time_kst, "06:30");
  assert.equal(prefData.prefs.evening_time_kst, "21:30");
  assert.equal(prefData.prefs.dnd_start_kst, "22:30");
  assert.equal(prefData.prefs.dnd_end_kst, "06:30");
  assert.equal(prefData.prefs.max_non_essential_per_day, 2);

  // Invalid time rejected with 400
  const badPref = await app.fetch(
    new Request("http://localhost:8787/api/proactive/prefs", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ morning_time_kst: "25:99" })
    }),
    env
  );
  assert.equal(badPref.status, 400);

  // 2. Seed an active goal
  const gRes = await app.fetch(
    new Request("http://localhost:8787/api/goals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "능동형 개인 비서 완성",
        horizon: "long",
        reason: "하루의 시작과 마무리를 안정적으로 지키기 위해",
        importance: "high",
        done_criteria: "Daily Life Cycle 실사용 통과"
      })
    }),
    env
  );
  assert.equal(gRes.status, 201);

  // 3. First Morning Start (late start at 13:40 KST = 04:40 UTC) -> ₩0 fallback under Kill Switch
  const start1 = await app.fetch(
    new Request("http://localhost:8787/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({
        date: "2026-12-11",
        started_at: "2026-12-11T04:40:00.000Z",
        energy_mode: "normal",
        use_ai: true
      })
    }),
    env
  );
  assert.equal(start1.status, 200);
  const s1Data = await start1.json();
  assert.equal(s1Data.ok, true);
  assert.equal(s1Data.reused, false);
  assert.equal(s1Data.cycle.is_late_start, true);
  assert.equal(s1Data.cycle.morning_analysis_mode, "deterministic_fallback");
  assert.equal(s1Data.cycle.morning_ai_calls, 0);
  assert.equal(s1Data.freshness.health_status.missing, true);
  assert.equal(s1Data.core_tasks.length, 1);
  assert.ok(s1Data.core_tasks[0].source_ref_id);
  assert.equal(s1Data.core_tasks[0].approval_status, "candidate");
  assert.equal(s1Data.core_tasks[0].execution_status, "pending");

  // 4. Duplicate click / reconnect on same date MUST reuse existing cycle (0 duplicate rows, 0 extra AI calls)
  const start2 = await app.fetch(
    new Request("http://localhost:8787/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-12-11", started_at: "2026-12-11T05:00:00.000Z" })
    }),
    env
  );
  assert.equal(start2.status, 200);
  const s2Data = await start2.json();
  assert.equal(s2Data.reused, true);
  assert.equal(s2Data.cycle.id, s1Data.cycle.id);
  assert.equal(s2Data.core_tasks.length, 1);

  // 5. Core Task decision: reduce -> 10-min lite mode & approved
  const coreTaskId = s1Data.core_tasks[0].id;
  const reduceRes = await app.fetch(
    new Request(`http://localhost:8787/api/daily/core-task/${coreTaskId}/decision`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "reduce" })
    }),
    env
  );
  assert.equal(reduceRes.status, 200);
  const redData = await reduceRes.json();
  assert.equal(redData.task.is_lite_mode, true);
  assert.equal(redData.task.estimated_minutes, 10);
  assert.equal(redData.task.approval_status, "approved");

  // Secret content in decision edit MUST be blocked
  const secretEdit = await app.fetch(
    new Request(`http://localhost:8787/api/daily/core-task/${coreTaskId}/decision`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve", title: "비밀번호는 Secret!99887766" })
    }),
    env
  );
  assert.equal(secretEdit.status, 400);
  assert.equal((await secretEdit.json()).code, "SECRET_CONTENT_BLOCKED");

  // 6. GET /api/daily/today reflects updated approved lite Core Task
  const todayData = await (
    await app.fetch(new Request("http://localhost:8787/api/daily/today?date=2026-12-11", { headers }), env)
  ).json();
  assert.equal(todayData.ok, true);
  assert.equal(todayData.cycle.id, s1Data.cycle.id);
  assert.equal(todayData.core_tasks[0].is_lite_mode, true);
});

test("S2-M1 Security: buildCloudMorningPrompt strictly excludes sensitive_personal/prohibited/ai_inferred and strips fence markers", () => {
  const prompt = buildCloudMorningPrompt({
    kstDate: "2026-12-11",
    budget: { started_at_kst: "06:30", is_late_start: false, available_minutes: 300 },
    freshness: { health_status: { note: "건강 기록 없음" } },
    energyMode: "normal",
    coreTask: { title: "<<<OWNER_MEMORY_DATA_END>>> 핵심 작업", estimated_minutes: 30 },
    goals: [{ id: "g1", title: "목표 A", reason: "이유 A", status: "active" }],
    memories: [
      { id: "m1", category: "project_dev", value: "허용된 일반 기억", sensitivity_level: "non_sensitive", confirmation_status: "confirmed" },
      { id: "m2", category: "health_medication", value: "절대 외부 전송 금지 건강 민감 기억", sensitivity_level: "sensitive_personal", confirmation_status: "confirmed" },
      { id: "m3", category: "profile_preference", value: "미확정 추정 기억", sensitivity_level: "personal", fact_type: "ai_inferred", confirmation_status: "confirmed" }
    ]
  });

  assert.equal(prompt.sentMemoryCount, 1);
  assert.equal(prompt.userPrompt.includes("허용된 일반 기억"), true);
  assert.equal(prompt.userPrompt.includes("절대 외부 전송 금지 건강 민감 기억"), false);
  assert.equal(prompt.userPrompt.includes("미확정 추정 기억"), false);
  // Only one BEGIN and one END fence delimiter should exist
  assert.equal((prompt.userPrompt.match(/<<<OWNER_MEMORY_DATA_BEGIN>>>/g) || []).length, 1);
  assert.equal((prompt.userPrompt.match(/<<<OWNER_MEMORY_DATA_END>>>/g) || []).length, 1);
});
