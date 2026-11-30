import test from "node:test";
import assert from "node:assert/strict";
import { createCoreEngine } from "../src/index.js";
import { createSyntheticMemoryCore, createSyntheticCalendarTasks } from "../../google-bridge/src/index.js";

test("M1-04: all lookup, save, briefing, recovery, and memory flows pass 100% when AI is hard-blocked", async () => {
  let poisonedCalls = 0;
  const blockedAiRouter = {
    async generate() {
      poisonedCalls += 1;
      const err = new Error("AI_DISABLED_FOR_TEST");
      err.code = "AI_HARD_BLOCKED";
      throw err;
    }
  };

  const memoryCore = createSyntheticMemoryCore();
  const calendarTasks = createSyntheticCalendarTasks();
  const engine = createCoreEngine({
    memoryCore,
    calendarTasks,
    aiRouter: blockedAiRouter
  });

  const ownerId = "owner@example.invalid";

  // 1. Memo save (0 AI calls)
  const memoSave = await engine.handleChatTurn({
    ownerId,
    message: "/메모 합성 테스트 메모: 모델 차단 상태 저장 검증",
    allowAi: true,
    aiProvider: "siwc_bridge"
  });
  assert.equal(memoSave.ok, true);
  assert.equal(memoSave.intent, "memo_save");
  assert.equal(memoSave.aiCalled, false);

  // 2. Memo search (0 AI calls)
  const memoSearch = await engine.handleChatTurn({
    ownerId,
    message: "/검색 모델 차단",
    allowAi: true,
    aiProvider: "siwc_bridge"
  });
  assert.equal(memoSearch.ok, true);
  assert.equal(memoSearch.data.count, 1);
  assert.equal(memoSearch.aiCalled, false);

  // 3. Daily briefing (0 AI calls)
  const briefing = await engine.handleChatTurn({
    ownerId,
    message: "/브리핑",
    allowAi: true,
    aiProvider: "siwc_bridge"
  });
  assert.equal(briefing.ok, true);
  assert.ok(briefing.data.events.length >= 1);
  assert.ok(briefing.data.tasks.length >= 1);
  assert.equal(briefing.aiCalled, false);

  // 4. Schedule & tasks (0 AI calls)
  const sched = await engine.handleChatTurn({ ownerId, message: "/일정", allowAi: true });
  const tasks = await engine.handleChatTurn({ ownerId, message: "/할일", allowAi: true });
  assert.equal(sched.ok, true);
  assert.equal(tasks.ok, true);

  // 5. Synthetic approved memory search (0 AI calls)
  const memSearch = await engine.handleChatTurn({
    ownerId,
    message: "/기억 보리차",
    allowAi: true
  });
  assert.equal(memSearch.ok, true);
  assert.equal(memSearch.data.verified_items.length, 1);
  assert.equal(memSearch.aiCalled, false);

  // 6. Memory candidate capture (pending only, 0 AI calls)
  const candCreate = await engine.handleChatTurn({
    ownerId,
    message: "/기억후보 project_dev|project_sonseo_os|m1_check|모델 없이 후보 등록 확인",
    allowAi: true
  });
  assert.equal(candCreate.ok, true);
  assert.equal(candCreate.data.status, "pending");
  assert.equal(candCreate.aiCalled, false);

  // 7. Recovery hint (0 AI calls)
  const recovery = await engine.handleChatTurn({ ownerId, message: "/재시작", allowAi: true });
  assert.equal(recovery.ok, true);
  assert.ok(recovery.data.paused_task);

  assert.equal(poisonedCalls, 0, "Deterministic routes must NEVER invoke AI router");

  // 8. General turn when AI throws must gracefully degrade instead of crashing
  const generalDegraded = await engine.handleChatTurn({
    ownerId,
    message: "일반 대화 fallback 확인",
    allowAi: true,
    aiProvider: "siwc_bridge"
  });
  assert.equal(generalDegraded.ok, true);
  assert.equal(generalDegraded.degraded, true);
  assert.equal(generalDegraded.fallbackCode, "AI_HARD_BLOCKED");
  assert.equal(poisonedCalls, 1);
});
