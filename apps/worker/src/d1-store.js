/**
 * SONSEO OS — Cloudflare D1 Operational State Store (M1-01 + M2-01..M2-04)
 *
 * Uses real Cloudflare D1 SQL queries when `env.DB` is bound (local wrangler dev / production),
 * and provides a contract-identical in-memory store for isolated unit tests.
 * All D1 queries are 100% parameterized.
 */

import { d1AiUsage, memoryAiUsage } from "./store/ai-usage.js";
import { d1Approvals, memoryApprovals } from "./store/approvals.js";
import { d1ContextSharing, memoryContextSharing } from "./store/context-sharing.js";
import { d1DailyCoreTasks, memoryDailyCoreTasks } from "./store/daily-core-tasks.js";
import { d1DailyCycles, memoryDailyCycles } from "./store/daily-cycles.js";
import { d1DailyReviews, memoryDailyReviews } from "./store/daily-reviews.js";
import { d1Backup, memoryBackup } from "./store/export.js";
import { d1Goals, memoryGoals } from "./store/goals.js";
import { d1Logs, memoryLogs } from "./store/logs.js";
import { d1Memos, memoryMemos } from "./store/memos.js";
import { d1Notifications, memoryNotifications } from "./store/notifications.js";
import { d1Now, memoryNow } from "./store/now.js";
import { d1ProactiveCandidates, memoryProactiveCandidates } from "./store/proactive-candidates.js";
import { d1ProactiveEvents, memoryProactiveEvents } from "./store/proactive-events.js";
import { d1ProactivePrefs, memoryProactivePrefs } from "./store/proactive-prefs.js";
import { d1RecoverySessions, memoryRecoverySessions } from "./store/recovery-sessions.js";
import { d1RecoveryTasks, memoryRecoveryTasks } from "./store/recovery-tasks.js";
import { d1Sessions, memorySessions } from "./store/sessions.js";
import { d1Timers, memoryTimers } from "./store/timers.js";

export function createInMemoryOperationalStore() {
  // Made once, so every part reads the same records.
  const state = {
    sessions: new Map(),
    messages: [],
    memos: [],
    memoRequests: new Map(),
    approvals: new Map(),
    approvalByIdem: new Map(),
    notifications: new Map(),
    notificationByIdem: new Map(),
    telegramUpdates: new Set(),
    goals: new Map(),
    recoveryTasks: new Map(),
    nowStates: new Map(),
    nowEvents: new Map(),
    nowEventOrder: [],
    auditLogs: [],
    usageEvents: []
  };

  return {
    backend: "in_memory",
    ...memoryGoals(state),
    ...memoryLogs(state),
    ...memorySessions(state),
    ...memoryMemos(state),
    ...memoryApprovals(state),
    ...memoryNotifications(state),
    ...memoryRecoveryTasks(state),
    ...memoryRecoverySessions(),
    ...memoryTimers(),
    ...memoryContextSharing(),
    ...memoryDailyCycles(),
    ...memoryDailyCoreTasks(),
    ...memoryDailyReviews(),
    ...memoryProactivePrefs(),
    ...memoryProactiveEvents(),
    ...memoryProactiveCandidates(),
    ...memoryAiUsage(state),
    ...memoryNow(state),
    ...memoryBackup(state)
  };
}

export function createD1OperationalStore(db) {
  return {
    backend: "cloudflare_d1",
    ...d1Goals(db),
    ...d1Logs(db),
    ...d1Sessions(db),
    ...d1Memos(db),
    ...d1Approvals(db),
    ...d1Notifications(db),
    ...d1RecoveryTasks(db),
    ...d1RecoverySessions(db),
    ...d1Timers(db),
    ...d1ContextSharing(db),
    ...d1DailyCycles(db),
    ...d1DailyCoreTasks(db),
    ...d1DailyReviews(db),
    ...d1ProactivePrefs(db),
    ...d1ProactiveEvents(db),
    ...d1ProactiveCandidates(db),
    ...d1AiUsage(db),
    ...d1Now(db),
    ...d1Backup(db)
  };
}
