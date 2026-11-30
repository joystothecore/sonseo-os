import test from "node:test";
import assert from "node:assert/strict";
import { createCoreEngine } from "../src/index.js";
import { createSyntheticCalendarTasks, createSyntheticMemoryCore } from "../../google-bridge/src/index.js";

const OWNER = "owner@example.invalid";

test("M3-01: goals CRUD (title, reason, importance, done_criteria) and deterministic chat recall", async () => {
  const engine = createCoreEngine({
    calendarTasks: createSyntheticCalendarTasks(),
    memoryCore: createSyntheticMemoryCore()
  });

  // 1. Create goal via API
  const created = await engine.createGoal({
    ownerId: OWNER,
    title: "매일 아침 15분 영어 읽기",
    horizon: "long",
    reason: "해외 기술 문서를 부담 없이 읽기 위해서",
    importance: "high",
    doneCriteria: "주 5회 이상 4주 연속 달성"
  });
  assert.equal(created.ok, true);
  assert.equal(created.status, 201);
  const goalId = created.goal.id;

  // 2. Recall goals & reasons via natural chat (0 AI calls)
  const chatRecall = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "내 목표와 시작 이유 알려줘"
  });
  assert.equal(chatRecall.ok, true);
  assert.equal(chatRecall.intent, "goal_list");
  assert.equal(chatRecall.aiCalled, false);
  assert.ok(chatRecall.reply.includes("해외 기술 문서"));

  // 3. Update goal progress & status
  const updated = await engine.updateGoal({
    ownerId: OWNER,
    goalId,
    patch: { progress_note: "1주차 5일 완료", status: "active" }
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.goal.progress_note, "1주차 5일 완료");
});

test("M3-02: date-specific daily briefing integrates events, priority tasks, goals, and paused recovery", async () => {
  const fixedNow = Date.parse("2026-11-30T06:00:00Z"); // 2026-11-30 KST
  const cal = createSyntheticCalendarTasks();
  const engine = createCoreEngine({ calendarTasks: cal, now: () => fixedNow });

  // Register a goal & an approved tomorrow event (2026-12-01)
  await engine.createGoal({
    ownerId: OWNER,
    title: "Stage 1 M3 완주",
    reason: "실제 생활지원 MVP 기반 완성",
    importance: "high",
    doneCriteria: "M3-01~07 테스트 100% 통과"
  });
  const appr = await engine.createApprovalCard({
    ownerId: OWNER,
    actionType: "calendar_create",
    payload: { summary: "[합성] 12월 1일 디자인 리뷰", dateKst: "2026-12-01", start: "11:00", end: "12:00" },
    idempotencyKey: "m3-brief-evt-01"
  });
  await engine.approveCard({ ownerId: OWNER, approvalId: appr.approval.id });

  const todayBriefing = await engine.buildDailyBriefing({ ownerId: OWNER, dateKst: "2026-11-30" });
  assert.equal(todayBriefing.date_kst, "2026-11-30");
  assert.ok(todayBriefing.events.length >= 2);
  assert.equal(todayBriefing.tasks[0].priority, "high");
  assert.ok(todayBriefing.goals.some((g) => g.title === "Stage 1 M3 완주"));

  const tomorrowBriefing = await engine.buildDailyBriefing({ ownerId: OWNER, dateKst: "2026-12-01" });
  assert.equal(tomorrowBriefing.date_kst, "2026-12-01");
  assert.equal(tomorrowBriefing.events.length, 1);
  assert.ok(tomorrowBriefing.events[0].summary.includes("디자인 리뷰"));
});

test("M3-03: task prioritization, 5-min decomposition, pause checkpoint, and non-judgmental recovery loop", async () => {
  const engine = createCoreEngine({ calendarTasks: createSyntheticCalendarTasks() });

  // 1. Prioritize tasks & get 5-min breakdown
  const pri = await engine.prioritizeTasks({ ownerId: OWNER });
  assert.equal(pri.ok, true);
  assert.equal(pri.tasks[0].priority, "high");
  assert.ok(pri.suggested_breakdown.steps.length === 3);

  // 2. Save paused work checkpoint via chat
  const paused = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "/중단 월간 가계부 정리 | 영수증 사진 3장만 모아두고 중단됨"
  });
  assert.equal(paused.ok, true);
  assert.equal(paused.intent, "recovery_pause");
  const recId = paused.data.id;

  // 3. Recovery card returns top paused item (no overwhelming list)
  const card = await engine.getRecoveryCard({ ownerId: OWNER });
  assert.equal(card.paused_task.id, recId);
  assert.ok(card.paused_task.first_tiny_step.includes("5분 첫 행동"));

  // 4. Record incomplete outcome with blocker reason -> shrinks to 2-min lighter step without blame
  const inc = await engine.recordRecoveryOutcome({
    ownerId: OWNER,
    recoveryId: recId,
    outcome: "incomplete",
    abortReason: "집중이 안 되고 피곤함"
  });
  assert.equal(inc.ok, true);
  assert.equal(inc.task.status, "paused");
  assert.equal(inc.task.abort_reasons.length, 1);
  assert.ok(inc.task.first_tiny_step.includes("2분 초경량 재시작"));

  // 5. Complete recovery task -> status transitions to completed
  const done = await engine.recordRecoveryOutcome({
    ownerId: OWNER,
    recoveryId: recId,
    outcome: "completed"
  });
  assert.equal(done.ok, true);
  assert.equal(done.task.status, "completed");
});
