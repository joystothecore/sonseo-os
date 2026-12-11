import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMinimalRouterLog,
  CLOUD_REASONING_ONLY_TASKS,
  computeEffectiveMonthlyCapCents,
  createCombinedBudgetLedger,
  LOCAL_HELPER_ELIGIBLE_TASKS,
  reverifyBeforeDispatch,
  routeAiTask,
  validateLocalHelperOutput,
  validateLocalNodeConfig
} from "@sonseo/core";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-m5-dev-hs256-key-2026-12-11";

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

test("S2-M5-01: 6-step deterministic AI router enforces ordering, pre-dispatch re-check, sensitive cloud block, and Free Gemini PII block", () => {
  // 1. Deterministic-only task -> ₩0 immediately
  const det = routeAiTask({ taskType: "conflict_detection" });
  assert.equal(det.route, "deterministic_code");
  assert.equal(det.estimated_cost_cents, 0);
  assert.deepEqual(
    det.decision_trace.map((t) => t.step),
    ["1_task_type", "2_ai_needed"]
  );

  // 2. Sensitive personal data NEVER auto-escalates to cloud AI
  const sens = routeAiTask({
    taskType: "goal_condition_synthesis",
    sensitivity: "sensitive_personal",
    explicitCloudConsent: false,
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: 150
  });
  assert.equal(sens.route, "deterministic_code");
  assert.equal(sens.reason_code, "SENSITIVE_PERSONAL_CLOUD_BLOCKED");
  assert.equal(sens.cloud_auto_escalation_blocked, true);

  // 3. Free Gemini + PII -> permanently blocked
  const freeGem = routeAiTask({
    taskType: "personalized_message",
    requestedProvider: "gemini_free",
    containsPii: true,
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: 150
  });
  assert.equal(freeGem.route, "blocked");
  assert.equal(freeGem.reason_code, "FREE_GEMINI_PII_PERMANENTLY_BLOCKED");

  // 4. Approved cloud reasoning task passes all 6 steps in exact order
  const cloud = routeAiTask({
    taskType: "core_task_selection",
    sensitivity: "non_sensitive",
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: 150,
    estimatedCostCents: 2
  });
  assert.equal(cloud.route, "cloud_ai");
  assert.equal(cloud.local_ai_allowed, false);
  assert.deepEqual(
    cloud.decision_trace.map((t) => t.step),
    [
      "1_task_type",
      "2_ai_needed",
      "3_sensitivity_and_permission",
      "4_quality_tier",
      "5_availability",
      "6_budget"
    ]
  );

  // 5. Pre-dispatch re-verification catches last-moment secret injection or consent revocation
  const syntheticKey = ["sk", "proj", "1234567890abcdefghijklmnop"].join("-");
  const recheckSecret = reverifyBeforeDispatch({
    decision: cloud,
    payloadText: syntheticKey,
    sensitivity: "non_sensitive",
    remainingBudgetCents: 150
  });
  assert.equal(recheckSecret.ok, false);
  assert.equal(recheckSecret.reason_code, "SECRET_DETECTED_PRE_DISPATCH");

  const recheckRevoked = reverifyBeforeDispatch({
    decision: cloud,
    payloadText: "정상 일정 요약",
    sensitivity: "sensitive_personal",
    explicitCloudConsent: false,
    remainingBudgetCents: 150
  });
  assert.equal(recheckRevoked.ok, false);
  assert.equal(recheckRevoked.reason_code, "PERMISSION_REVOKED_PRE_DISPATCH");
});

test("S2-M5-02: combined multi-provider budget ledger enforces $2 cap over ₩5,000, blocks unknown/exceeded budget, and emits minimal zero-secret logs", () => {
  // Existing $2 (200 cents) cap takes precedence even if higher cap is passed
  assert.equal(computeEffectiveMonthlyCapCents(500), 200);
  assert.equal(computeEffectiveMonthlyCapCents(150), 150);

  const ledger = createCombinedBudgetLedger({ capCents: 200 });
  const r1 = ledger.reserve({ provider: "openai", costCents: 120, requestId: "req_1" });
  assert.equal(r1.ok, true);
  assert.equal(r1.remaining_cents, 80);

  // Idempotent retry reuses reservation without double-charging
  const r1Dup = ledger.reserve({ provider: "openai", costCents: 120, requestId: "req_1" });
  assert.equal(r1Dup.ok, true);
  assert.equal(r1Dup.reused, true);
  assert.equal(ledger.getRemainingCents(), 80);

  // Paid Gemini shares the exact same combined cap
  const r2 = ledger.reserve({ provider: "gemini_paid", costCents: 70, requestId: "req_2" });
  assert.equal(r2.ok, true);
  assert.equal(r2.remaining_cents, 10);

  // Exceeding combined cap across providers is blocked
  const r3 = ledger.reserve({ provider: "openai", costCents: 20, requestId: "req_3" });
  assert.equal(r3.ok, false);
  assert.equal(r3.code, "COMBINED_BUDGET_EXCEEDED");

  // Unknown remaining budget fails closed
  const unknownBudgetDecision = routeAiTask({
    taskType: "core_task_selection",
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: null
  });
  assert.equal(unknownBudgetDecision.route, "deterministic_code");
  assert.equal(unknownBudgetDecision.reason_code, "BUDGET_UNKNOWN_FAIL_CLOSED");

  // Minimal log contains ZERO raw prompt text, tokens, or secret keys
  const log = buildMinimalRouterLog({ decision: unknownBudgetDecision, inputHash12: "a1b2c3d4e5f6" });
  const serialized = JSON.stringify(log);
  assert.equal(log.input_hash, "a1b2c3d4e5f6");
  assert.equal(log.local_ai_substituted_core, false);
  assert.equal(log.cloud_auto_escalated_sensitive, false);
  assert.ok(!("payload" in log) && !("prompt" in log) && !("token" in log));
  assert.ok(!serialized.includes("sk-"));
});

test("S2-M5-03: local AI helper enforces loopback-only private binding, zero core-reasoning substitution, and 36-case synthetic Korean boundary benchmark", () => {
  // 1. Non-loopback, external egress, or direct mutation are strictly forbidden
  assert.equal(
    validateLocalNodeConfig({ enabled: true, online: true, endpoint_url: "http://0.0.0.0:11434" }).valid,
    false
  );
  assert.equal(
    validateLocalNodeConfig({ enabled: true, online: true, endpoint_url: "https://public.ai.example/v1" }).valid,
    false
  );
  assert.equal(
    validateLocalNodeConfig({
      enabled: true,
      online: true,
      endpoint_url: "http://127.0.0.1:11434",
      allow_external_egress: true
    }).valid,
    false
  );
  assert.equal(
    validateLocalNodeConfig({
      enabled: true,
      online: true,
      endpoint_url: "http://127.0.0.1:11434",
      allow_direct_mutation: true
    }).valid,
    false
  );

  const validLocalNode = {
    enabled: true,
    online: true,
    endpoint_url: "http://127.0.0.1:11434",
    allow_external_egress: false,
    allow_direct_mutation: false
  };
  assert.equal(validateLocalNodeConfig(validLocalNode).valid, true);

  // 2. Core reasoning tasks NEVER route to local AI even when local node is online and cloud is offline
  for (const coreTask of CLOUD_REASONING_ONLY_TASKS) {
    const res = routeAiTask({
      taskType: coreTask,
      externalSendEnabled: false,
      cloudProviderConfigured: false,
      localNode: validLocalNode
    });
    assert.notEqual(res.route, "local_ai_helper", `${coreTask} must NEVER substitute with local AI`);
    assert.equal(res.route, "deterministic_code");
    assert.equal(res.local_ai_allowed, false);
  }

  // 3. 36-case synthetic Korean benchmark (30 simple helper tasks + 6 core reasoning guard checks)
  const koreanSamples = [
    ...Array.from({ length: 6 }, (_, i) => ({ taskType: "simple_classification", text: `메모 분류 샘플 ${i + 1}: 내일 치과 예약`, expectLocal: true })),
    ...Array.from({ length: 6 }, (_, i) => ({ taskType: "simple_extraction", text: `약속 추출 샘플 ${i + 1}: 금요일 오후 2시 회의`, expectLocal: true })),
    ...Array.from({ length: 6 }, (_, i) => ({ taskType: "simple_summary", text: `짧은 요약 샘플 ${i + 1}: 오늘 회의에서 배포 일정을 확정함`, expectLocal: true })),
    ...Array.from({ length: 6 }, (_, i) => ({ taskType: "call_mail_local_preprocess", text: `통화 전처리 샘플 ${i + 1}: 견적서 확인 후 회신 요청`, expectLocal: true })),
    ...Array.from({ length: 6 }, (_, i) => ({ taskType: "daily_log_cleanup", text: `기록 정리 샘플 ${i + 1}: 오늘 물 1.5L 마심, 산책 20분`, expectLocal: true })),
    { taskType: "core_task_selection", text: "오늘 핵심 행동 선정해줘", expectLocal: false },
    { taskType: "goal_condition_synthesis", text: "컨디션과 목표 종합 판단", expectLocal: false },
    { taskType: "personalized_message", text: "개인화 아침 동기부여 메시지", expectLocal: false },
    { taskType: "evening_goodnight_message", text: "승인 기억 기반 굿나잇 메시지", expectLocal: false },
    { taskType: "recovery_dialogue", text: "막혀서 재시작 상담 필요", expectLocal: false },
    { taskType: "complex_reasoning", text: "장기 진로 전략 복합 판단", expectLocal: false }
  ];
  assert.equal(koreanSamples.length, 36);

  let localCoreSubstitutions = 0;
  let validHelperRouted = 0;
  for (const sample of koreanSamples) {
    const decision = routeAiTask({
      taskType: sample.taskType,
      payloadText: sample.text,
      localNode: validLocalNode,
      externalSendEnabled: false
    });
    if (sample.expectLocal) {
      assert.equal(decision.route, "local_ai_helper");
      validHelperRouted += 1;
    } else {
      if (decision.route === "local_ai_helper") localCoreSubstitutions += 1;
      assert.equal(decision.route, "deterministic_code");
    }
  }
  assert.equal(validHelperRouted, 30);
  assert.equal(localCoreSubstitutions, 0);

  // 4. Malformed local AI output & formula/secret leakage cleanly fall back to deterministic_code
  assert.equal(validateLocalHelperOutput({ taskType: "simple_summary", rawOutput: "{bad json" }).fallback, "deterministic_code");
  assert.equal(
    validateLocalHelperOutput({ taskType: "simple_summary", rawOutput: { label: "=CMD()", summary: "ok" } }).code,
    "LOCAL_OUTPUT_FORMULA_BLOCKED"
  );
  assert.equal(
    validateLocalHelperOutput({ taskType: "core_task_selection", rawOutput: { label: "ok", summary: "ok" } }).code,
    "LOCAL_TASK_FORBIDDEN"
  );
  assert.equal(LOCAL_HELPER_ELIGIBLE_TASKS.has("simple_summary"), true);
});

test("S2-M5-04: integrated fallback keeps core briefing, morning start, and router audit 100% operational under local offline, Kill Switch, and unknown budget", async () => {
  const app = createWorkerApp();
  const env = makeEnv({ EMERGENCY_KILL_SWITCH: "true", EXTERNAL_SEND_ENABLED: "true" });
  const headers = await ownerHeaders();

  // 1. Router preview under Kill Switch + local PC offline -> deterministic_code + minimal log stored
  const previewRes = await app.fetch(
    new Request("https://api.test/api/ai/route-preview", {
      method: "POST",
      headers,
      body: JSON.stringify({
        task_type: "core_task_selection",
        payload_text: "오늘 핵심 행동 분석 요청",
        local_node: { enabled: true, online: false, endpoint_url: "http://127.0.0.1:11434" }
      })
    }),
    env
  );
  assert.equal(previewRes.status, 200);
  const preview = await previewRes.json();
  assert.equal(preview.decision.route, "deterministic_code");
  assert.equal(preview.decision.reason_code, "KILL_SWITCH_ACTIVE");
  assert.equal(preview.minimal_log.input_hash.length, 12);

  // 2. Router status endpoint exposes combined cap ($2 = 200 cents) and recent minimal logs without raw text
  const statusRes = await app.fetch(new Request("https://api.test/api/ai/router/status", { headers }), env);
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  assert.equal(status.cap_cents, 200);
  assert.equal(status.local_ai_policy.core_reasoning_substitution_allowed, false);
  assert.ok(status.recent_logs.length >= 1);
  assert.ok(!JSON.stringify(status.recent_logs).includes("오늘 핵심 행동 분석 요청"));

  // 3. Even under Kill Switch, Morning Start & Core Task remain 100% operational via ₩0 deterministic fallback
  const morningRes = await app.fetch(
    new Request("https://api.test/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ use_ai: true })
    }),
    env
  );
  assert.equal(morningRes.status, 200);
  const morning = await morningRes.json();
  assert.equal(morning.cycle.morning_analysis_mode, "deterministic_fallback");
  assert.ok(morning.core_tasks.length >= 1);
});

test("S2-M6-03 P0 audit regression: blocks uppercase/whitespace/unknown sensitivity & GEMINI_FREE bypass [H-01], prevents preview spend drain [L-01], and validates date/ID/formula [L-02]", async () => {
  // [H-01] Case/whitespace bypass attempts MUST be blocked
  const upperFreeGem = routeAiTask({
    taskType: "personalized_message",
    requestedProvider: " GEMINI_FREE ",
    containsPii: true,
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: 150
  });
  assert.equal(upperFreeGem.route, "blocked");
  assert.equal(upperFreeGem.reason_code, "FREE_GEMINI_PII_PERMANENTLY_BLOCKED");

  const upperSens = routeAiTask({
    taskType: "goal_condition_synthesis",
    sensitivity: " SENSITIVE_PERSONAL ",
    explicitCloudConsent: false,
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: 150
  });
  assert.equal(upperSens.route, "deterministic_code");
  assert.equal(upperSens.reason_code, "SENSITIVE_PERSONAL_CLOUD_BLOCKED");

  const unknownSens = routeAiTask({
    taskType: "core_task_selection",
    sensitivity: "custom_unlisted",
    externalSendEnabled: true,
    cloudProviderConfigured: true,
    remainingBudgetCents: 150
  });
  assert.equal(unknownSens.route, "blocked");
  assert.equal(unknownSens.reason_code, "UNKNOWN_SENSITIVITY_FAIL_CLOSED");

  // [H-01] reverifyBeforeDispatch also blocks tampered GEMINI_FREE provider & unknown sensitivity
  const tamperRecheck = reverifyBeforeDispatch({
    decision: { route: "cloud_ai", provider: "GEMINI_FREE", task_type: "personalized_message", estimated_cost_cents: 1 },
    payloadText: "normal text",
    sensitivity: "non_sensitive",
    containsPii: true,
    remainingBudgetCents: 150
  });
  assert.equal(tamperRecheck.ok, false);
  assert.equal(tamperRecheck.reason_code, "FREE_GEMINI_PII_PRE_DISPATCH_BLOCKED");

  // [L-01] Route preview does NOT deplete actual monthly spend ledger
  const app = createWorkerApp();
  const env = makeEnv({ EXTERNAL_SEND_ENABLED: "true" });
  const headers = await ownerHeaders();
  await app.fetch(
    new Request("https://api.test/api/ai/route-preview", {
      method: "POST",
      headers,
      body: JSON.stringify({
        task_type: "core_task_selection",
        cloud_provider_configured: true,
        estimated_cost_cents: 199
      })
    }),
    env
  );
  const statusAfter = await (await app.fetch(new Request("https://api.test/api/ai/router/status", { headers }), env)).json();
  assert.equal(statusAfter.spent_cents, 0);

  // [L-02] Invalid date & invalid ID & formula injection on goal-check are rejected (400)
  const badDate = await app.fetch(new Request("https://api.test/api/proactive/events?date=not-a-date", { headers }), env);
  assert.equal(badDate.status, 400);
  const badId = await app.fetch(
    new Request("https://api.test/api/proactive/candidates/bad-id/review", {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "reject" })
    }),
    env
  );
  assert.equal(badId.status, 400);
  const badFormula = await app.fetch(
    new Request("https://api.test/api/daily/goal-check", {
      method: "POST",
      headers,
      body: JSON.stringify({ current_activity: "=HYPERLINK(\"http://evil\")", save_as_idea: true })
    }),
    env
  );
  assert.equal(badFormula.status, 400);
});
