import assert from "node:assert/strict";
import test from "node:test";
import { buildLongTermPatternSummary, runLocalAiBatchAssistant } from "@sonseo/core";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-opt-dev-hs256-key-2026-12-11";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    AUTH_MODE: "strict",
    OWNER_ALLOWED_EMAIL: "owner@sonseo.test",
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    AI_PROVIDER: "deterministic",
    AI_DAILY_LIMIT: "100",
    AI_MONTHLY_BUDGET_USD: "2",
    EXTERNAL_SEND_ENABLED: "false",
    TELEGRAM_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    ...overrides
  };
}

async function ownerHeaders(email = "owner@sonseo.test") {
  const now = Math.floor(Date.now() / 1000);
  const token = await signDevJwtHs256({ email, iat: now - 10, exp: now + 3600 }, TEST_DEV_KEY);
  return {
    "Content-Type": "application/json",
    "Cf-Access-Jwt-Assertion": token
  };
}

test("S2-OPT-01: weekly & monthly pattern summary uses only approved non-sensitive data, handles unrecorded days neutrally, and never auto-mutates goals", async () => {
  // 1. Unit check: strictly filters out sensitive_personal, revoked, pending, and ai_inferred memories
  const summary = buildLongTermPatternSummary({
    period: "weekly",
    nowIso: "2026-12-11T05:00:00Z",
    cycles: [
      { kst_date: "2026-12-11", status: "started", is_late_start: true, energy_mode: "low" },
      { kst_date: "2026-12-10", status: "started", is_late_start: false, energy_mode: "normal" }
    ],
    reviews: [
      { kst_date: "2026-12-11", status: "completed", helpful_methods_text: "10분 초경량 스텝으로 시작하니 부담이 줄었다" },
      { kst_date: "2026-12-09", status: "skipped", helpful_methods_text: "" }
    ],
    goals: [{ id: "g1", title: "SONSEO OS 안정화", status: "active", importance: "high" }],
    approvedMemories: [
      { memory_id: "m1", status: "approved", sensitivity: "non_sensitive", origin_type: "user_stated", value: "아침 산책을 좋아함" },
      { memory_id: "m2", status: "approved", sensitivity: "sensitive_personal", origin_type: "user_stated", value: "민감 건강 기록" },
      { memory_id: "m3", status: "pending", sensitivity: "non_sensitive", origin_type: "user_stated", value: "미승인 후보" },
      { memory_id: "m4", status: "approved", sensitivity: "non_sensitive", origin_type: "ai_inferred", value: "AI 추정 성격" },
      { memory_id: "m5", status: "revoked", sensitivity: "non_sensitive", origin_type: "user_stated", value: "철회된 기억" }
    ]
  });

  assert.equal(summary.period, "weekly");
  assert.equal(summary.window_days, 7);
  assert.equal(summary.metrics.recorded_days, 3);
  assert.equal(summary.metrics.unrecorded_days, 4);
  assert.equal(summary.metrics.evening_skipped_days, 1);
  assert.equal(summary.metrics.approved_memory_refs_count, 1);
  assert.equal(summary.auto_goal_mutated, false);
  assert.equal(summary.auto_schedule_mutated, false);
  assert.equal(summary.external_ai_sent, false);
  assert.match(summary.non_diagnostic_notice, /진단이 아닙니다/);

  // 2. Worker API end-to-end check: GET /api/daily/patterns?period=weekly|monthly
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await ownerHeaders();

  await app.fetch(
    new Request("https://api.test/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ use_ai: false })
    }),
    env
  );

  const weeklyRes = await app.fetch(new Request("https://api.test/api/daily/patterns?period=weekly", { headers }), env);
  assert.equal(weeklyRes.status, 200);
  const weeklyData = await weeklyRes.json();
  assert.equal(weeklyData.ok, true);
  assert.equal(weeklyData.pattern.window_days, 7);
  assert.equal(weeklyData.pattern.auto_goal_mutated, false);

  const monthlyRes = await app.fetch(new Request("https://api.test/api/daily/patterns?period=monthly", { headers }), env);
  assert.equal(monthlyRes.status, 200);
  assert.equal((await monthlyRes.json()).pattern.window_days, 30);

  const invalidRes = await app.fetch(new Request("https://api.test/api/daily/patterns?period=yearly", { headers }), env);
  assert.equal(invalidRes.status, 400);
});

test("S2-OPT-02: optional PC local AI batch assistant enforces loopback-only, non-24h PC ₩0 fallback, secret block, and 0% core-reasoning substitution", async () => {
  // 1. Local PC online + loopback -> executes eligible simple jobs, blocks core reasoning & secrets, falls back on malformed JSON
  const validLocalNode = {
    enabled: true,
    online: true,
    endpoint_url: "http://127.0.0.1:11434",
    allow_external_egress: false,
    allow_direct_mutation: false
  };

  const mockLocalExecutor = async ({ jobId, text }) => {
    if (jobId === "j_bad_json") return "{invalid json";
    return JSON.stringify({ label: "로컬 분류 완료", summary: text.slice(0, 40), items: [text.slice(0, 20)] });
  };

  const batch = await runLocalAiBatchAssistant({
    localNode: validLocalNode,
    localExecutor: mockLocalExecutor,
    jobs: [
      { job_id: "j1", task_type: "simple_classification", text: "내일 오후 2시 치과 예약 확인" },
      { job_id: "j2", task_type: "daily_log_cleanup", text: "오늘 20분 산책하고 물 1.5L 마심" },
      { job_id: "j_bad_json", task_type: "simple_summary", text: "회의 요약 테스트 문장" },
      { job_id: "j_core_forbidden", task_type: "core_task_selection", text: "오늘 핵심 행동 골라줘" },
      { job_id: "j_secret", task_type: "simple_extraction", text: "비밀번호: mySecret9999 확인" }
    ]
  });

  assert.equal(batch.ok, true);
  assert.equal(batch.requires_24h_pc, false);
  assert.equal(batch.local_ai_substituted_core, false);
  assert.equal(batch.external_egress, false);
  assert.equal(batch.auto_mutated, false);
  assert.equal(batch.summary.local_executed, 2);
  assert.equal(batch.summary.deterministic_fallback, 1);
  assert.equal(batch.summary.blocked, 2);
  assert.equal(batch.results.find((r) => r.job_id === "j_core_forbidden").status, "blocked_core_task");
  assert.equal(batch.results.find((r) => r.job_id === "j_secret").status, "blocked_secret");
  assert.equal(batch.results.find((r) => r.job_id === "j_bad_json").execution_mode, "deterministic_fallback");

  // 2. Local PC offline/sleeping -> 100% ₩0 deterministic fallback via Worker API POST /api/ai/local-batch
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await ownerHeaders();

  const apiRes = await app.fetch(
    new Request("https://api.test/api/ai/local-batch", {
      method: "POST",
      headers,
      body: JSON.stringify({
        local_node: { enabled: true, online: false, endpoint_url: "http://127.0.0.1:11434" },
        jobs: [
          { job_id: "b1", task_type: "simple_classification", text: "금요일 오후 3시 프로젝트 미팅" },
          { job_id: "b2", task_type: "recovery_dialogue", text: "막혀서 재시작 상담 필요" }
        ]
      })
    }),
    env
  );
  assert.equal(apiRes.status, 200);
  const apiData = await apiRes.json();
  assert.equal(apiData.local_node_status, "LOCAL_NODE_OFFLINE");
  assert.equal(apiData.summary.deterministic_fallback, 1);
  assert.equal(apiData.summary.blocked, 1);
  assert.equal(apiData.local_ai_substituted_core, false);
  assert.equal(apiData.minimal_log.estimated_cost_cents, 0);

  // 3. Batch cap (>20 jobs) rejected cleanly (400)
  const overCapRes = await app.fetch(
    new Request("https://api.test/api/ai/local-batch", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jobs: Array.from({ length: 21 }, (_, i) => ({ job_id: `x_${i}`, task_type: "simple_summary", text: "테스트" }))
      })
    }),
    env
  );
  assert.equal(overCapRes.status, 400);
  assert.equal((await overCapRes.json()).code, "BATCH_LIMIT_EXCEEDED");
});
