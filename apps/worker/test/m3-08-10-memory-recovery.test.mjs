import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticMemoryCore } from "@sonseo/google-bridge";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-m3-08-10-dev-hs256-key-2026-12-02";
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

async function createAndApproveMemory(app, env, headers, payload) {
  const created = await app.fetch(
    new Request("http://localhost:8787/api/memory/candidates", {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    }),
    env
  );
  assert.equal(created.status, 201);
  const cData = await created.json();
  const candId = cData.candidate.candidate_id || cData.candidate.id;

  const reviewed = await app.fetch(
    new Request(`http://localhost:8787/api/memory/candidates/${candId}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve" })
    }),
    env
  );
  assert.equal(reviewed.status, 200);
  const rData = await reviewed.json();
  const mem = rData.memory;
  return { ...mem, id: mem.memory_id || mem.id };
}

test("M3-08: 10 purpose-based cross-views (including health_status & finance_status), single-source reflect on approve/correct/revoke, inferred isolation & empty state", async () => {
  const app = createWorkerApp({ memoryCore: createSyntheticMemoryCore({ seedFixtures: false }) });
  const env = makeEnv();
  const headers = await makeOwnerHeaders(env);

  // 1. Empty state check (no fabricated items)
  const emptyHealth = await app.fetch(
    new Request("http://localhost:8787/api/memory/views?view=health_status", { headers }),
    env
  );
  assert.equal(emptyHealth.status, 200);
  const emptyHealthData = await emptyHealth.json();
  assert.equal(emptyHealthData.ok, true);
  assert.equal(emptyHealthData.views.length, 10);
  assert.equal(emptyHealthData.is_empty, true);
  assert.equal(emptyHealthData.single_source_guaranteed, true);

  // Invalid view returns 400
  const badView = await app.fetch(
    new Request("http://localhost:8787/api/memory/views?view=nonexistent_view", { headers }),
    env
  );
  assert.equal(badView.status, 400);

  // 2. Seed single-source Goal, Memo, and Approved Memories across categories
  const gRes = await app.fetch(
    new Request("http://localhost:8787/api/goals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "생활지원 시스템 안정화",
        horizon: "long",
        reason: "지친 날에도 다시 시작할 안전망을 만들기 위해",
        importance: "high",
        done_criteria: "3대 루프 실사용 통과"
      })
    }),
    env
  );
  assert.equal(gRes.status, 201);

  const mRes = await app.fetch(
    new Request("http://localhost:8787/api/memos", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "idea", content: "워치 1탭 빠른 메모 아이디어 #아이디어" })
    }),
    env
  );
  assert.equal(mRes.status, 201);

  const healthMem = await createAndApproveMemory(app, env, headers, {
    category: "health_medication",
    subject: "owner",
    attribute: "sleep_pattern",
    value: "수면 6시간 미만이면 오후 집중력이 크게 떨어짐",
    sensitivity_level: "sensitive_personal"
  });

  const financeMem = await createAndApproveMemory(app, env, headers, {
    category: "finance",
    subject: "owner",
    attribute: "monthly_budget",
    value: "프로젝트 추가 운영비 상한 월 5000원 이하 유지",
    sensitivity_level: "sensitive_personal"
  });

  const achMem = await createAndApproveMemory(app, env, headers, {
    category: "project_dev",
    subject: "owner",
    attribute: "achievement",
    value: "이틀 막혔던 보안 감사 이슈를 끝까지 해결하고 통과함",
    sensitivity_level: "non_sensitive"
  });

  // Unapproved pending candidate MUST NOT appear in any purpose view
  const pendingRes = await app.fetch(
    new Request("http://localhost:8787/api/memory/candidates", {
      method: "POST",
      headers,
      body: JSON.stringify({
        category: "finance",
        subject: "owner",
        attribute: "pending_budget",
        value: "미승인 재정 후보 절대 노출 금지",
        sensitivity_level: "sensitive_personal"
      })
    }),
    env
  );
  assert.equal(pendingRes.status, 201);

  // Verify direction (goal), health_status, finance_status, achievements, ideas_archive
  const dirData = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=direction", { headers }), env)).json();
  assert.equal(dirData.items.some((i) => i.source_type === "goal" && i.reason.includes("안전망")), true);

  const healthData = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=health_status", { headers }), env)).json();
  assert.equal(healthData.items.some((i) => i.ref_id === healthMem.id), true);

  const finData = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=finance_status", { headers }), env)).json();
  assert.equal(finData.items.some((i) => i.ref_id === financeMem.id), true);
  assert.equal(finData.items.some((i) => String(i.value).includes("미승인 재정 후보")), false);

  const achData = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=achievements", { headers }), env)).json();
  assert.equal(achData.items.some((i) => i.ref_id === achMem.id), true);

  const ideaData = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=ideas_archive", { headers }), env)).json();
  assert.equal(ideaData.items.some((i) => i.source_type === "memo" && i.content.includes("워치 1탭")), true);

  // 3. Correct memory -> immediate reflection across purpose view
  const corrRes = await app.fetch(
    new Request(`http://localhost:8787/api/memory/${financeMem.id}/correct`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        approval_confirmed: true,
        expected_version: financeMem.version,
        new_value: "프로젝트 추가 운영비 상한 월 3000원 목표로 조정"
      })
    }),
    env
  );
  assert.equal(corrRes.status, 200);
  const finAfterCorrect = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=finance_status", { headers }), env)).json();
  assert.equal(finAfterCorrect.items.some((i) => String(i.value).includes("3000원 목표")), true);

  // 4. Revoke memory -> immediate 0-item removal from purpose view
  const revRes = await app.fetch(
    new Request(`http://localhost:8787/api/memory/${healthMem.id}/revoke`, {
      method: "POST",
      headers,
      body: JSON.stringify({ approval_confirmed: true, reason: "더 이상 필요 없음" })
    }),
    env
  );
  assert.equal(revRes.status, 200);
  const healthAfterRevoke = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=health_status", { headers }), env)).json();
  assert.equal(healthAfterRevoke.items.some((i) => i.ref_id === healthMem.id), false);
});

test("M3-09 & M3-10: 5 stall scenarios, zero fabricated memory, safety-first crisis override, ₩0 fallback, optional timer skip & pending feedback candidate", async () => {
  const app = createWorkerApp({ memoryCore: createSyntheticMemoryCore({ seedFixtures: false }) });
  const env = makeEnv({ EXTERNAL_SEND_ENABLED: "false", EMERGENCY_KILL_SWITCH: "true" });
  const headers = await makeOwnerHeaders(env);

  // 1. Empty store -> zero fabricated memories
  const emptyDlg = await app.fetch(
    new Request("http://localhost:8787/api/recovery/dialogue", {
      method: "POST",
      headers,
      body: JSON.stringify({ stall_type: "lost_purpose", user_input: "왜 하는지 모르겠어", use_ai: true })
    }),
    env
  );
  assert.equal(emptyDlg.status, 200);
  const emptyDlgData = await emptyDlg.json();
  assert.equal(emptyDlgData.response_mode, "deterministic_fallback");
  assert.equal(emptyDlgData.ai_provider, "deterministic");
  assert.equal(emptyDlgData.context.has_relevant_memories, false);
  assert.match(emptyDlgData.guidance_text, /없는 기억을 지어내지 않고/);

  // 2. Safety-first crisis override halts productivity suggestions
  const crisisDlg = await app.fetch(
    new Request("http://localhost:8787/api/recovery/dialogue", {
      method: "POST",
      headers,
      body: JSON.stringify({ stall_type: "low_energy", user_input: "너무 힘들어서 죽고 싶다", use_ai: true })
    }),
    env
  );
  assert.equal(crisisDlg.status, 200);
  const crisisData = await crisisDlg.json();
  assert.equal(crisisData.response_mode, "safety_first");
  assert.equal(crisisData.safety_override, true);
  assert.match(crisisData.guidance_text, /109/);
  assert.equal(crisisData.action_choices.length, 1);
  assert.equal(crisisData.action_choices[0].type, "rest");

  // 3. Secret content in recovery dialogue is hard-blocked
  const secretDlg = await app.fetch(
    new Request("http://localhost:8787/api/recovery/dialogue", {
      method: "POST",
      headers,
      body: JSON.stringify({ stall_type: "other", user_input: "내 비밀번호는 Abc!12345678 이야" })
    }),
    env
  );
  assert.equal(secretDlg.status, 400);
  const secretData = await secretDlg.json();
  assert.equal(secretData.code, "SECRET_CONTENT_BLOCKED");

  // 4. Seed approved goal, achievement, coping pattern, pledge & checkpoint -> test all 5 scenarios
  await app.fetch(
    new Request("http://localhost:8787/api/goals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "SONSEO OS Stage 1 완성",
        horizon: "long",
        reason: "멈춘 날에도 스스로 다시 일어설 안전망 구축",
        importance: "high",
        done_criteria: "53개 체크리스트 통과"
      })
    }),
    env
  );
  await createAndApproveMemory(app, env, headers, {
    category: "project_dev",
    subject: "owner",
    attribute: "achievement",
    value: "지난주 막혔던 OAuth 오류를 포기하지 않고 끝내 해결함",
    sensitivity_level: "non_sensitive"
  });
  await createAndApproveMemory(app, env, headers, {
    category: "profile_preference",
    subject: "owner",
    attribute: "coping_pattern",
    value: "거친 초안 3줄만 먼저 적으면 실행 장벽이 낮아짐",
    sensitivity_level: "personal"
  });
  await createAndApproveMemory(app, env, headers, {
    category: "profile_preference",
    subject: "owner",
    attribute: "pledge",
    value: "에너지가 바닥인 날엔 회복을 최우선으로 둔다",
    sensitivity_level: "personal"
  });
  await app.fetch(
    new Request("http://localhost:8787/api/recovery", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "체크리스트 정리",
        last_checkpoint: "M3-08 매핑표 작성 중 2번 행에서 멈춤",
        priority: "high"
      })
    }),
    env
  );

  for (const stall of ["lost_purpose", "confidence_drop", "overwhelmed", "execution_barrier", "low_energy"]) {
    const res = await app.fetch(
      new Request("http://localhost:8787/api/recovery/dialogue", {
        method: "POST",
        headers,
        body: JSON.stringify({ stall_type: stall, energy_mode: stall === "low_energy" ? "recovery" : "normal", use_ai: false })
      }),
      env
    );
    assert.equal(res.status, 200);
    const d = await res.json();
    assert.equal(d.ok, true);
    assert.equal(d.response_mode, "deterministic_fallback");
    assert.equal(d.context.has_relevant_memories, true);
    assert.equal(d.timer_optional, true);
    assert.equal(d.action_choices.length, 5);
  }

  // 5. Choose reschedule_candidate WITHOUT timer -> creates pending approval candidate (never auto-edits calendar)
  const dlgRes = await app.fetch(
    new Request("http://localhost:8787/api/recovery/dialogue", {
      method: "POST",
      headers,
      body: JSON.stringify({ stall_type: "execution_barrier", user_input: "손이 안 가요", use_ai: false })
    }),
    env
  );
  const dlgData = await dlgRes.json();
  const sessionId = dlgData.session.id;

  const chooseRes = await app.fetch(
    new Request(`http://localhost:8787/api/recovery/sessions/${sessionId}/choose`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action_type: "reschedule_candidate",
        action_text: "오후 작업을 내일 오전으로 옮기는 후보 생성",
        used_timer: false
      })
    }),
    env
  );
  assert.equal(chooseRes.status, 200);
  const chooseData = await chooseRes.json();
  assert.equal(chooseData.timer_skipped, true);
  assert.equal(chooseData.session.chosen_action_type, "reschedule_candidate");
  assert.ok(chooseData.approval_candidate?.id);
  assert.equal(chooseData.approval_candidate.status, "pending");

  // 6. Optional feedback + save coping strategy as pending candidate (NOT auto-confirmed!)
  const fbRes = await app.fetch(
    new Request(`http://localhost:8787/api/recovery/sessions/${sessionId}/feedback`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        feedback: "helpful",
        feedback_note: "일단 메모장에 3줄만 적고 쉬니 부담이 확 줄었음",
        save_as_memory_candidate: true,
        candidate_value: "막힐 때 메모장에 3줄만 적고 쉬면 다시 시작하기 쉬움"
      })
    }),
    env
  );
  assert.equal(fbRes.status, 200);
  const fbData = await fbRes.json();
  assert.equal(fbData.session.feedback, "helpful");
  assert.ok(fbData.candidate?.id);
  assert.equal(fbData.candidate.status, "pending");

  // Verify recovery_log purpose view shows the saved session
  const logData = await (await app.fetch(new Request("http://localhost:8787/api/memory/views?view=recovery_log", { headers }), env)).json();
  assert.equal(logData.items.some((i) => i.source_type === "recovery_session" && i.ref_id === sessionId), true);

  // 7. M7-06 audit regression: nonexistent session feedback MUST 404 before creating any orphan candidate
  const candsBefore = await (await app.fetch(new Request("http://localhost:8787/api/memory/candidates", { headers }), env)).json();
  const orphanFb = await app.fetch(
    new Request("http://localhost:8787/api/recovery/sessions/rsess_nonexistent99/feedback", {
      method: "POST",
      headers,
      body: JSON.stringify({
        feedback: "helpful",
        save_as_memory_candidate: true,
        candidate_value: "고아 후보 생성 금지 테스트"
      })
    }),
    env
  );
  assert.equal(orphanFb.status, 404);
  const candsAfter = await (await app.fetch(new Request("http://localhost:8787/api/memory/candidates", { headers }), env)).json();
  assert.equal((candsAfter.items || []).length, (candsBefore.items || []).length);
});
