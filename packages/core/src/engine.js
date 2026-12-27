/**
 * SONSEO OS — Deterministic Life-Support Core (M1-04 + M2-01..M2-07)
 *
 * Guarantees that intent classification, schedule/task lookup & approval cards,
 * quick-capture memos/ideas, notification scheduling/control, approved-only memory
 * lookup & candidate extraction, morning briefing, and recovery work 100% offline
 * at ₩0 even when AI models are blocked, offline, or over budget.
 */

import {
  createInMemoryApprovalStore, createInMemoryGoalStore, createInMemoryMemoStore,
  createInMemoryNotificationStore, createInMemoryRecoveryStore
} from "./engine/in-memory-stores.js";
import { makeMemos } from "./engine/memos.js";
import { makeApprovals } from "./engine/approvals.js";
import { makeNotifications } from "./engine/notifications.js";
import { makeGoals } from "./engine/goals.js";
import { makeRecovery } from "./engine/recovery.js";
import { makeBriefing } from "./engine/briefing.js";
import { makeMemory } from "./engine/memory.js";
import { makeChat } from "./engine/chat.js";

export {
  classifyDeterministicIntent, classifyNaturalIntent, extractMemoryCandidatesFromText, inferMemoryCategory
} from "./nlu.js";
export {
  createInMemoryMemoStore, createInMemoryApprovalStore, createInMemoryNotificationStore,
  createInMemoryGoalStore, createInMemoryRecoveryStore
} from "./engine/in-memory-stores.js";

export function createCoreEngine({
  memoStore = createInMemoryMemoStore(),
  approvalStore = null,
  notificationStore = null,
  goalStore = null,
  recoveryStore = null,
  memoryCore = null,
  calendarTasks = null,
  aiRouter = null,
  now = () => Date.now()
} = {}) {
  const approvals = approvalStore || createInMemoryApprovalStore();
  const notifications = notificationStore || createInMemoryNotificationStore();
  const goals = goalStore || createInMemoryGoalStore();
  const recovery = recoveryStore || createInMemoryRecoveryStore();

  const { saveMemo, searchMemos } = makeMemos({ memoStore, now });
  const { createApprovalCard, listApprovalCards, approveCard, retryCard, rejectCard } = makeApprovals({ approvals, calendarTasks, memoryCore, now });
  const {
    scheduleNotification, reconcileStaleDispatching, listNotifications, snoozeNotification,
    cancelNotification, acknowledgeNotification, dispatchDueNotifications
  } = makeNotifications({ notifications, now });
  const { createGoal, listGoals, updateGoal, decomposeTask, prioritizeTasks } = makeGoals({ calendarTasks, goals, now });
  const { saveRecoveryCheckpoint, recordRecoveryOutcome, getRecoveryCard } = makeRecovery({ calendarTasks, decomposeTask, now, recovery });
  const { buildDailyBriefing } = makeBriefing({
    calendarTasks, getRecoveryCard, listApprovalCards, listGoals, memoStore, now, prioritizeTasks
  });
  const { searchMemory, submitMemoryCandidate } = makeMemory({ memoryCore });
  const { handleChatTurn } = makeChat({
    aiRouter, approveCard, buildDailyBriefing, calendarTasks, cancelNotification, createApprovalCard,
    createGoal, decomposeTask, getRecoveryCard, listApprovalCards, listGoals, listNotifications, memoryCore,
    now, prioritizeTasks, rejectCard, saveMemo, saveRecoveryCheckpoint, scheduleNotification, searchMemory,
    searchMemos, snoozeNotification, submitMemoryCandidate
  });

  return {
    saveMemo,
    searchMemos,
    createApprovalCard,
    listApprovalCards,
    approveCard,
    retryCard,
    rejectCard,
    scheduleNotification,
    listNotifications,
    snoozeNotification,
    cancelNotification,
    acknowledgeNotification,
    reconcileStaleDispatching,
    dispatchDueNotifications,
    createGoal,
    listGoals,
    updateGoal,
    decomposeTask,
    prioritizeTasks,
    saveRecoveryCheckpoint,
    recordRecoveryOutcome,
    buildDailyBriefing,
    getRecoveryCard,
    searchMemory,
    submitMemoryCandidate,
    handleChatTurn
  };
}
