/**
 * SONSEO OS — Cloudflare D1 Operational State Store (M1-01 + M2-01..M2-04)
 *
 * Uses real Cloudflare D1 SQL queries when `env.DB` is bound (local wrangler dev / production),
 * and provides a contract-identical in-memory store for isolated unit tests.
 * All D1 queries are 100% parameterized.
 */

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

function safeParseJson(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function summarizeTimerSessions(items = []) {
  const total = items.length;
  const completed = items.filter((i) => i.outcome === "completed").length;
  const incomplete = total - completed;
  const reasonCounts = Object.create(null);
  for (const item of items) {
    if (item.outcome === "incomplete" && item.abort_reason) {
      const r = String(item.abort_reason).trim();
      if (r) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
    }
  }
  const topAbortReasons = Object.entries(reasonCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([reason, count]) => ({ reason, count }));

  return {
    total_count: total,
    completed_count: completed,
    incomplete_count: incomplete,
    completion_rate_pct: total > 0 ? Math.round((completed / total) * 100) : 0,
    top_abort_reasons: topAbortReasons
  };
}

export function createInMemoryOperationalStore() {
  const sessions = new Map();
  const messages = [];
  const memos = [];
  const approvals = new Map();
  const approvalByIdem = new Map();
  const notifications = new Map();
  const notificationByIdem = new Map();
  const telegramUpdates = new Set();
  const goals = new Map();
  const recoveryTasks = new Map();
  const auditLogs = [];
  const usageEvents = [];

  return {
    backend: "in_memory",
    async ensureSession({ sessionId, ownerId, channel = "web", title = "", nowIso }) {
      const id = sessionId || generateId("sess");
      const existing = sessions.get(id);
      if (existing) {
        if (existing.owner_id !== ownerId) {
          const err = new Error("Session owner mismatch");
          err.code = "SESSION_FORBIDDEN";
          throw err;
        }
        existing.updated_at = nowIso;
        return structuredClone(existing);
      }
      const created = {
        id,
        owner_id: ownerId,
        channel,
        title: String(title).slice(0, 120),
        created_at: nowIso,
        updated_at: nowIso
      };
      sessions.set(id, created);
      return structuredClone(created);
    },

    async appendMessage({ sessionId, role, content, intent = "general", aiProvider = "deterministic", degraded = false, nowIso }) {
      const msg = {
        id: generateId("msg"),
        session_id: sessionId,
        role,
        content: String(content),
        intent,
        ai_provider: aiProvider,
        degraded: degraded ? 1 : 0,
        created_at: nowIso
      };
      messages.push(msg);
      return structuredClone(msg);
    },

    async getRecentMessages({ sessionId, ownerId, limit = 8 }) {
      const session = sessions.get(sessionId);
      if (!session || session.owner_id !== ownerId) return [];
      const clamped = Math.min(Math.max(1, Number(limit) || 8), 30);
      return messages
        .filter((m) => m.session_id === sessionId)
        .slice(-clamped)
        .map((m) => structuredClone(m));
    },

    async getSessionWithMessages({ sessionId, ownerId }) {
      const session = sessions.get(sessionId);
      if (!session) return null;
      if (session.owner_id !== ownerId) {
        return { forbidden: true };
      }
      const sessionMessages = messages
        .filter((m) => m.session_id === sessionId)
        .map((m) => structuredClone(m));
      return { session: structuredClone(session), messages: sessionMessages };
    },

    async getLatestSessionWithMessages({ ownerId, channel = "web", limit = 30 }) {
      const mine = [...sessions.values()]
        .filter((s) => s.owner_id === ownerId && (!channel || s.channel === channel))
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      if (mine.length === 0) return null;
      const latest = mine[0];
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 100);
      const msgs = messages
        .filter((m) => m.session_id === latest.id)
        .slice(-clamped)
        .map((m) => structuredClone(m));
      return { session: structuredClone(latest), messages: msgs };
    },

    async exportOwnerBackup({ ownerId }) {
      const goalsArr = Array.isArray(goals) ? goals : [...goals.values()];
      const recArr = Array.isArray(recoveryTasks) ? recoveryTasks : [...recoveryTasks.values()];
      return {
        goals: goalsArr.filter((g) => g.owner_id === ownerId).map((g) => structuredClone(g)),
        memos: memos.filter((m) => m.owner_id === ownerId).map((m) => structuredClone(m)),
        recovery_tasks: recArr.filter((r) => r.owner_id === ownerId).map((r) => structuredClone(r)),
        timer_sessions: (this._timerSessions || []).filter((t) => t.owner_id === ownerId).map((t) => structuredClone(t)),
        shared_profiles: (this._sharedProfiles || []).filter((p) => p.owner_id === ownerId).map((p) => structuredClone(p)),
        context_packages: (this._contextPackages || []).filter((p) => p.owner_id === ownerId).map((p) => structuredClone(p))
      };
    },

    async saveMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso }) {
      const memo = {
        id: generateId("memo"),
        owner_id: ownerId,
        kind,
        content: String(content),
        tags: Array.isArray(tags) ? tags.map(String) : [],
        source_channel: sourceChannel,
        created_at: nowIso
      };
      memos.unshift(memo);
      return structuredClone(memo);
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim().toLowerCase();
      return memos
        .filter((m) => m.owner_id === ownerId)
        .filter((m) => !q || m.content.toLowerCase().includes(q) || m.tags.some((t) => t.toLowerCase().includes(q)))
        .slice(0, limit)
        .map((m) => structuredClone(m));
    },

    async createApproval({ ownerId, actionType, payload, idempotencyKey, expiresAtIso, nowIso }) {
      const existingId = approvalByIdem.get(idempotencyKey);
      if (existingId && approvals.has(existingId)) {
        const existing = approvals.get(existingId);
        if (existing.owner_id !== ownerId) {
          return { ok: false, code: "APPROVAL_IDEMPOTENCY_CONFLICT", approval: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", approval: structuredClone(existing) };
      }

      const approval = {
        id: generateId("appr"),
        owner_id: ownerId,
        action_type: String(actionType),
        payload: structuredClone(payload),
        idempotency_key: String(idempotencyKey),
        status: "pending",
        expires_at: expiresAtIso,
        created_at: nowIso,
        resolved_at: null
      };
      approvals.set(approval.id, approval);
      approvalByIdem.set(approval.idempotency_key, approval.id);
      return { ok: true, deduplicated: false, code: "APPROVAL_CREATED", approval: structuredClone(approval) };
    },

    async listApprovals({ ownerId, status = null, nowIso = new Date().toISOString() }) {
      const list = [];
      for (const item of approvals.values()) {
        if (item.owner_id !== ownerId) continue;
        if (item.status === "pending" && Date.parse(item.expires_at) <= Date.parse(nowIso)) {
          item.status = "expired";
          item.resolved_at = nowIso;
        }
        if (status && item.status !== status) continue;
        list.push(structuredClone(item));
      }
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return list;
    },

    async resolveApproval({ approvalId, ownerId, decision, nowIso }) {
      const item = approvals.get(approvalId);
      if (!item) return { ok: false, status: 404, code: "APPROVAL_NOT_FOUND", approval: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "APPROVAL_FORBIDDEN", approval: null };

      if (item.status === "pending" && Date.parse(item.expires_at) <= Date.parse(nowIso)) {
        item.status = "expired";
        item.resolved_at = nowIso;
        return { ok: false, status: 410, code: "APPROVAL_EXPIRED", approval: structuredClone(item) };
      }
      if (item.status !== "pending") {
        return { ok: false, status: 409, code: "APPROVAL_ALREADY_RESOLVED", approval: structuredClone(item) };
      }

      const nextStatus = decision === "approved" ? "approved" : "rejected";
      item.status = nextStatus;
      item.resolved_at = nowIso;
      return { ok: true, status: 200, code: nextStatus === "approved" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED", approval: structuredClone(item) };
    },

    async createNotification({ ownerId, channel = "telegram", title, body, scheduledAtIso, idempotencyKey, nowIso }) {
      const existingId = notificationByIdem.get(idempotencyKey);
      if (existingId && notifications.has(existingId)) {
        const existing = notifications.get(existingId);
        if (existing.owner_id !== ownerId) {
          return { ok: false, code: "NOTIFICATION_IDEMPOTENCY_CONFLICT", notification: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", notification: structuredClone(existing) };
      }

      const notif = {
        id: generateId("ntf"),
        owner_id: ownerId,
        channel: channel === "web" ? "web" : "telegram",
        title: String(title).slice(0, 120),
        body: String(body).slice(0, 500),
        scheduled_at: scheduledAtIso,
        status: "scheduled",
        delivery_state: "pending",
        idempotency_key: String(idempotencyKey),
        snooze_count: 0,
        sent_at: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      notifications.set(notif.id, notif);
      notificationByIdem.set(notif.idempotency_key, notif.id);
      return { ok: true, deduplicated: false, code: "NOTIFICATION_SCHEDULED", notification: structuredClone(notif) };
    },

    async listNotifications({ ownerId, status = null }) {
      const list = [];
      for (const item of notifications.values()) {
        if (item.owner_id !== ownerId) continue;
        if (status === "active") {
          if (item.status !== "scheduled" && item.status !== "snoozed") continue;
        } else if (status && item.status !== status) {
          continue;
        }
        list.push(structuredClone(item));
      }
      list.sort((a, b) => {
        if (!status) {
          const rankA = a.status === "scheduled" || a.status === "snoozed" ? 0 : 1;
          const rankB = b.status === "scheduled" || b.status === "snoozed" ? 0 : 1;
          if (rankA !== rankB) return rankA - rankB;
        }
        return a.scheduled_at.localeCompare(b.scheduled_at);
      });
      return list.slice(0, 50);
    },

    async snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso }) {
      const item = notifications.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.delivery_state !== "pending" || item.status === "sent" || item.status === "cancelled") {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: structuredClone(item) };
      }
      item.status = "snoozed";
      item.scheduled_at = nextScheduledAtIso;
      item.snooze_count += 1;
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_SNOOZED", notification: structuredClone(item) };
    },

    async cancelNotification({ notificationId, ownerId, nowIso }) {
      const item = notifications.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.status === "sent") {
        return { ok: false, status: 409, code: "NOTIFICATION_ALREADY_SENT", notification: structuredClone(item) };
      }
      if (item.status === "cancelled") {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_CANCELLED", notification: structuredClone(item) };
      }
      if (item.delivery_state !== "pending") {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: structuredClone(item) };
      }
      item.status = "cancelled";
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_CANCELLED", notification: structuredClone(item) };
    },

    async claimDueNotifications({ ownerId, nowIso, channel = null }) {
      const nowMs = Date.parse(nowIso);
      const claimed = [];
      for (const item of notifications.values()) {
        if (item.owner_id !== ownerId) continue;
        if (channel !== null && item.channel !== channel) continue;
        if (item.delivery_state !== "pending") continue;
        if (item.status !== "scheduled" && item.status !== "snoozed") continue;
        if (Date.parse(item.scheduled_at) <= nowMs) {
          item.delivery_state = "dispatching";
          item.updated_at = nowIso;
          claimed.push(structuredClone(item));
        }
      }
      return claimed;
    },

    async finishNotificationDelivery({
      ownerId, notificationId, deliveryState, nowIso
    }) {
      if (!["delivered", "failed", "uncertain"].includes(deliveryState)) {
        return false;
      }
      const item = notifications.get(notificationId);
      if (!item || item.owner_id !== ownerId ||
          item.delivery_state !== "dispatching") return false;
      item.delivery_state = deliveryState;
      if (deliveryState === "delivered") {
        item.status = "sent";
        item.sent_at = nowIso;
      }
      item.updated_at = nowIso;
      return true;
    },

    async reconcileStaleDispatchingNotifications({ ownerId, staleBeforeIso, nowIso }) {
      const staleMs = Date.parse(staleBeforeIso);
      let count = 0;
      for (const item of notifications.values()) {
        if (item.owner_id !== ownerId) continue;
        if (item.delivery_state !== "dispatching") continue;
        if (Date.parse(item.updated_at) <= staleMs) {
          item.delivery_state = "uncertain";
          item.updated_at = nowIso;
          count += 1;
        }
      }
      return count;
    },

    async acknowledgeNotification({ notificationId, ownerId, nowIso }) {
      const item = notifications.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.status === "cancelled" && (item.delivery_state === "failed" || item.delivery_state === "uncertain")) {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_ACKNOWLEDGED", notification: structuredClone(item) };
      }
      if (
        (item.status !== "scheduled" && item.status !== "snoozed") ||
        (item.delivery_state !== "failed" && item.delivery_state !== "uncertain")
      ) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_ACKNOWLEDGEABLE", notification: structuredClone(item) };
      }
      item.status = "cancelled";
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_ACKNOWLEDGED", notification: structuredClone(item) };
    },

    async recordTelegramUpdateOnce({ updateId }) {
      const key = String(updateId);
      if (telegramUpdates.has(key)) return { duplicate: true };
      telegramUpdates.add(key);
      return { duplicate: false };
    },

    async recordUsageEvent(event) {
      usageEvents.push({ ...event });
    },

    async recordAudit({ layer, requestId, action, decision, code, queryHash = null, nowIso }) {
      auditLogs.push({
        id: generateId("aud"),
        layer,
        request_id: requestId,
        action,
        decision,
        code,
        query_hash: queryHash,
        created_at: nowIso
      });
    },

    async createGoal({ ownerId, title, horizon = "long", reason, importance = "high", doneCriteria, nowIso }) {
      const goal = {
        id: generateId("goal"),
        owner_id: ownerId,
        title: String(title).slice(0, 160),
        horizon: horizon === "short" ? "short" : "long",
        reason: String(reason).slice(0, 400),
        importance: ["low", "medium", "high"].includes(importance) ? importance : "high",
        done_criteria: String(doneCriteria).slice(0, 400),
        status: "active",
        progress_note: "",
        created_at: nowIso,
        updated_at: nowIso
      };
      goals.set(goal.id, goal);
      return structuredClone(goal);
    },

    async listGoals({ ownerId, status = null }) {
      const list = [];
      for (const g of goals.values()) {
        if (g.owner_id !== ownerId) continue;
        if (status && g.status !== status) continue;
        list.push(structuredClone(g));
      }
      return list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    },

    async updateGoal({ goalId, ownerId, patch = {}, nowIso }) {
      const existing = goals.get(goalId);
      if (!existing) return { ok: false, status: 404, code: "GOAL_NOT_FOUND", goal: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "GOAL_FORBIDDEN", goal: null };
      if (patch.title !== undefined && String(patch.title).trim()) existing.title = String(patch.title).trim().slice(0, 160);
      if (patch.reason !== undefined && String(patch.reason).trim()) existing.reason = String(patch.reason).trim().slice(0, 400);
      if (patch.done_criteria !== undefined && String(patch.done_criteria).trim()) existing.done_criteria = String(patch.done_criteria).trim().slice(0, 400);
      if (patch.importance && ["low", "medium", "high"].includes(patch.importance)) existing.importance = patch.importance;
      if (patch.horizon && ["short", "long"].includes(patch.horizon)) existing.horizon = patch.horizon;
      if (patch.status && ["active", "paused", "completed", "archived"].includes(patch.status)) existing.status = patch.status;
      if (patch.progress_note !== undefined) existing.progress_note = String(patch.progress_note).slice(0, 500);
      existing.updated_at = nowIso;
      return { ok: true, status: 200, code: "GOAL_UPDATED", goal: structuredClone(existing) };
    },

    async saveRecoveryTask({ ownerId, title, priorityScore = 50, lastCheckpoint, firstTinyStep, steps = [], rewardHint = "", nowIso }) {
      const task = {
        id: generateId("rec"),
        owner_id: ownerId,
        title: String(title).slice(0, 160),
        priority_score: Math.min(Math.max(1, Math.floor(Number(priorityScore) || 50)), 100),
        last_checkpoint: String(lastCheckpoint).slice(0, 400),
        first_tiny_step: String(firstTinyStep).slice(0, 300),
        steps: Array.isArray(steps) ? steps.map((s) => String(s).slice(0, 200)).slice(0, 6) : [],
        reward_hint: String(rewardHint).slice(0, 240),
        status: "paused",
        abort_reasons: [],
        created_at: nowIso,
        updated_at: nowIso
      };
      recoveryTasks.set(task.id, task);
      return structuredClone(task);
    },

    async listRecoveryTasks({ ownerId, status = null }) {
      const list = [];
      for (const t of recoveryTasks.values()) {
        if (t.owner_id !== ownerId) continue;
        if (status && t.status !== status) continue;
        list.push(structuredClone(t));
      }
      return list.sort((a, b) => b.priority_score - a.priority_score || b.updated_at.localeCompare(a.updated_at));
    },

    async updateRecoveryTask({ recoveryId, ownerId, patch = {}, nowIso }) {
      const existing = recoveryTasks.get(recoveryId);
      if (!existing) return { ok: false, status: 404, code: "RECOVERY_NOT_FOUND", task: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_FORBIDDEN", task: null };
      if (patch.status && ["paused", "in_progress", "completed"].includes(patch.status)) existing.status = patch.status;
      if (patch.last_checkpoint !== undefined) existing.last_checkpoint = String(patch.last_checkpoint).slice(0, 400);
      if (patch.first_tiny_step !== undefined) existing.first_tiny_step = String(patch.first_tiny_step).slice(0, 300);
      if (patch.abort_reason) {
        existing.abort_reasons.push({ reason: String(patch.abort_reason).slice(0, 200), at: nowIso });
      }
      existing.updated_at = nowIso;
      return { ok: true, status: 200, code: "RECOVERY_UPDATED", task: structuredClone(existing) };
    },

    async reserveAiQuotaAtomic({ kstDay, kstMonth, dailyLimit = 30, monthlyBudgetUsd = 2, estimatedCostUsd = 0.002, nowIso }) {
      const parsedLimit = Number(dailyLimit);
      const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? Math.min(500, Math.floor(parsedLimit)) : 30;
      const microCost = Math.max(0, Math.round(Number(estimatedCostUsd || 0) * 1_000_000));
      const microBudget = Math.max(0, Math.round(Number(monthlyBudgetUsd ?? 2) * 1_000_000));
      const dayUsed = Number(this._dailyQuota?.get(kstDay) || 0);
      if (dayUsed >= limit) {
        return { ok: false, code: "gpt_internal_limit" };
      }
      const monthUsed = Number(this._monthlyQuota?.get(kstMonth) || 0);
      if (microCost > 0 && monthUsed + microCost > microBudget) {
        return { ok: false, code: "MONTHLY_BUDGET_EXCEEDED" };
      }
      if (!this._dailyQuota) this._dailyQuota = new Map();
      if (!this._monthlyQuota) this._monthlyQuota = new Map();
      this._dailyQuota.set(kstDay, dayUsed + 1);
      this._monthlyQuota.set(kstMonth, monthUsed + microCost);
      return { ok: true, code: "QUOTA_RESERVED", dayUsed: dayUsed + 1, monthSpentUsd: (monthUsed + microCost) / 1_000_000, nowIso };
    },

    async recordTimerSession({ ownerId, taskTitle, durationSec = 300, outcome = "completed", abortReason = null, energyMode = "normal", nowIso }) {
      if (!this._timerSessions) this._timerSessions = [];
      const row = {
        id: generateId("tmr"),
        owner_id: ownerId,
        task_title: String(taskTitle || "5분 첫 행동").slice(0, 160),
        duration_sec: Math.max(1, Math.min(7200, Math.floor(Number(durationSec) || 300))),
        outcome: outcome === "incomplete" ? "incomplete" : "completed",
        abort_reason: outcome === "incomplete" && abortReason ? String(abortReason).slice(0, 200) : null,
        energy_mode: ["normal", "low", "rest"].includes(energyMode) ? energyMode : "normal",
        finished_at: nowIso
      };
      this._timerSessions.unshift(row);
      const mine = this._timerSessions.filter((s) => s.owner_id === ownerId).slice(0, 50);
      return { ok: true, session: structuredClone(row), summary: summarizeTimerSessions(mine) };
    },

    async listTimerSessions({ ownerId, limit = 30 }) {
      const list = (this._timerSessions || [])
        .filter((s) => s.owner_id === ownerId)
        .slice(0, Math.min(Math.max(1, Number(limit) || 30), 100));
      return { items: structuredClone(list), summary: summarizeTimerSessions(list) };
    },

    async saveSharedProfile({ ownerId, version, accessTier = "non_sensitive", includedCount = 0, profile, approvedAt = null, nowIso }) {
      if (!this._sharedProfiles) this._sharedProfiles = [];
      const row = {
        id: generateId("sp"),
        owner_id: ownerId,
        version: String(version),
        access_tier: String(accessTier),
        included_count: Number(includedCount) || 0,
        profile: structuredClone(profile),
        approved_at: approvedAt || nowIso,
        created_at: nowIso
      };
      this._sharedProfiles.unshift(row);
      return structuredClone(row);
    },

    async getLatestSharedProfile({ ownerId }) {
      const mine = (this._sharedProfiles || []).filter((p) => p.owner_id === ownerId);
      return { latest: mine[0] ? structuredClone(mine[0]) : null, version_count: mine.length };
    },

    async saveContextPackage({
      ownerId,
      targetApp,
      taskTitle,
      accessTier = "non_sensitive",
      includedFields = [],
      excludedFields = [],
      charCount = 0,
      status = "approved_ready",
      approvedAt = null,
      nowIso
    }) {
      if (!this._contextPackages) this._contextPackages = [];
      const row = {
        id: generateId("pkg"),
        owner_id: ownerId,
        target_app: String(targetApp),
        task_title: String(taskTitle).slice(0, 140),
        access_tier: String(accessTier),
        included_fields: Array.isArray(includedFields) ? [...includedFields] : [],
        excluded_fields: Array.isArray(excludedFields) ? [...excludedFields] : [],
        char_count: Number(charCount) || 0,
        status: String(status),
        approved_at: approvedAt || nowIso,
        created_at: nowIso
      };
      this._contextPackages.unshift(row);
      return structuredClone(row);
    },

    async listContextPackages({ ownerId, limit = 20 }) {
      return structuredClone(
        (this._contextPackages || [])
          .filter((p) => p.owner_id === ownerId)
          .slice(0, Math.min(Math.max(1, Number(limit) || 20), 50))
      );
    },

    async createRecoverySession({
      ownerId,
      stallType = "other",
      userInput = "",
      energyMode = "normal",
      linkedGoalId = null,
      referencedMemoryIds = [],
      responseMode = "deterministic_fallback",
      aiProvider = "deterministic",
      guidanceText = "",
      nowIso
    }) {
      if (!this._recoverySessions) this._recoverySessions = [];
      const row = {
        id: generateId("rsess"),
        owner_id: ownerId,
        stall_type: String(stallType),
        user_input: String(userInput || "").slice(0, 600),
        energy_mode: ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal",
        linked_goal_id: linkedGoalId ? String(linkedGoalId) : null,
        referenced_memory_ids: Array.isArray(referencedMemoryIds) ? referencedMemoryIds.map(String) : [],
        response_mode: ["cloud_ai", "deterministic_fallback", "safety_first"].includes(responseMode)
          ? responseMode
          : "deterministic_fallback",
        ai_provider: String(aiProvider || "deterministic"),
        guidance_text: String(guidanceText || "").slice(0, 2000),
        chosen_action_type: "none",
        chosen_action_text: "",
        used_timer: false,
        feedback: null,
        feedback_note: "",
        feedback_candidate_id: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      this._recoverySessions.unshift(row);
      return structuredClone(row);
    },

    async getRecoverySession({ sessionId, ownerId }) {
      const found = (this._recoverySessions || []).find((s) => s.id === sessionId);
      if (!found) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      return { ok: true, status: 200, code: "RECOVERY_SESSION_FOUND", session: structuredClone(found) };
    },

    async listRecoverySessions({ ownerId, limit = 20 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 20), 100);
      return structuredClone(
        (this._recoverySessions || []).filter((s) => s.owner_id === ownerId).slice(0, clamped)
      );
    },

    async updateRecoverySessionChoice({ sessionId, ownerId, actionType, actionText = "", usedTimer = false, nowIso }) {
      const found = (this._recoverySessions || []).find((s) => s.id === sessionId);
      if (!found) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      const allowed = new Set(["none", "tiny_step", "reduce_scope", "rest", "reschedule_candidate", "save_checkpoint"]);
      found.chosen_action_type = allowed.has(actionType) ? actionType : "none";
      found.chosen_action_text = String(actionText || "").slice(0, 400);
      found.used_timer = Boolean(usedTimer);
      found.updated_at = nowIso;
      return { ok: true, status: 200, code: "RECOVERY_CHOICE_SAVED", session: structuredClone(found) };
    },

    async updateRecoverySessionFeedback({ sessionId, ownerId, feedback, feedbackNote = "", feedbackCandidateId = null, nowIso }) {
      const found = (this._recoverySessions || []).find((s) => s.id === sessionId);
      if (!found) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      const allowed = new Set(["helpful", "not_helpful", "later"]);
      if (feedback !== undefined && feedback !== null) {
        found.feedback = allowed.has(feedback) ? feedback : null;
      }
      if (feedbackNote !== undefined) {
        found.feedback_note = String(feedbackNote || "").slice(0, 400);
      }
      if (feedbackCandidateId) {
        found.feedback_candidate_id = String(feedbackCandidateId);
      }
      found.updated_at = nowIso;
      return { ok: true, status: 200, code: "RECOVERY_FEEDBACK_SAVED", session: structuredClone(found) };
    },

    getAuditLogs() {
      return auditLogs.map((a) => ({ ...a }));
    }
  };
}

export function createD1OperationalStore(db) {
  function mapApprovalRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      owner_id: row.owner_id,
      action_type: row.action_type,
      payload: safeParseJson(row.payload_json, {}),
      idempotency_key: row.idempotency_key,
      status: row.status,
      expires_at: row.expires_at,
      created_at: row.created_at,
      resolved_at: row.resolved_at
    };
  }

  return {
    backend: "cloudflare_d1",
    async ensureSession({ sessionId, ownerId, channel = "web", title = "", nowIso }) {
      const id = sessionId || generateId("sess");
      const existing = await db
        .prepare("SELECT id, owner_id, channel, title, created_at, updated_at FROM sessions WHERE id = ?")
        .bind(id)
        .first();

      if (existing) {
        if (existing.owner_id !== ownerId) {
          const err = new Error("Session owner mismatch");
          err.code = "SESSION_FORBIDDEN";
          throw err;
        }
        await db.prepare("UPDATE sessions SET updated_at = ? WHERE id = ?").bind(nowIso, id).run();
        return { ...existing, updated_at: nowIso };
      }

      const cleanTitle = String(title).slice(0, 120);
      await db
        .prepare(
          "INSERT INTO sessions (id, owner_id, channel, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, channel, cleanTitle, nowIso, nowIso)
        .run();

      return {
        id,
        owner_id: ownerId,
        channel,
        title: cleanTitle,
        created_at: nowIso,
        updated_at: nowIso
      };
    },

    async appendMessage({ sessionId, role, content, intent = "general", aiProvider = "deterministic", degraded = false, nowIso }) {
      const id = generateId("msg");
      const degInt = degraded ? 1 : 0;
      await db
        .prepare(
          "INSERT INTO messages (id, session_id, role, content, intent, ai_provider, degraded, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, sessionId, role, String(content), intent, aiProvider, degInt, nowIso)
        .run();
      return {
        id,
        session_id: sessionId,
        role,
        content: String(content),
        intent,
        ai_provider: aiProvider,
        degraded: degInt,
        created_at: nowIso
      };
    },

    async getRecentMessages({ sessionId, ownerId, limit = 8 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 8), 30);
      const res = await db
        .prepare(
          "SELECT m.id, m.session_id, m.role, m.content, m.intent, m.ai_provider, m.degraded, m.created_at FROM messages m INNER JOIN sessions s ON s.id = m.session_id WHERE m.session_id = ? AND s.owner_id = ? ORDER BY m.created_at DESC LIMIT ?"
        )
        .bind(sessionId, ownerId, clamped)
        .all();
      return (res?.results || []).reverse();
    },

    async getSessionWithMessages({ sessionId, ownerId }) {
      const session = await db
        .prepare("SELECT id, owner_id, channel, title, created_at, updated_at FROM sessions WHERE id = ?")
        .bind(sessionId)
        .first();
      if (!session) return null;
      if (session.owner_id !== ownerId) {
        return { forbidden: true };
      }
      const res = await db
        .prepare(
          "SELECT id, session_id, role, content, intent, ai_provider, degraded, created_at FROM messages WHERE session_id = ? ORDER BY created_at ASC"
        )
        .bind(sessionId)
        .all();
      return { session, messages: res?.results || [] };
    },

    async getLatestSessionWithMessages({ ownerId, channel = "web", limit = 30 }) {
      const session = await db
        .prepare(
          "SELECT id, owner_id, channel, title, created_at, updated_at FROM sessions WHERE owner_id = ? AND channel = ? ORDER BY updated_at DESC LIMIT 1"
        )
        .bind(ownerId, String(channel || "web"))
        .first();
      if (!session) return null;
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 100);
      const res = await db
        .prepare(
          "SELECT id, session_id, role, content, intent, ai_provider, degraded, created_at FROM messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?"
        )
        .bind(session.id, clamped)
        .all();
      const msgs = (res?.results || []).reverse();
      return { session, messages: msgs };
    },

    async exportOwnerBackup({ ownerId }) {
      const [gRes, mRes, rRes, tRes, spRes, pkgRes] = await Promise.all([
        db.prepare("SELECT id, owner_id, title, reason, importance, done_criteria, status, created_at, updated_at FROM goals WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100").bind(ownerId).all(),
        db.prepare("SELECT id, owner_id, kind, content, tags_json, source_channel, created_at FROM memos WHERE owner_id = ? ORDER BY created_at DESC LIMIT 200").bind(ownerId).all(),
        db.prepare("SELECT id, owner_id, title, priority_score, last_checkpoint, first_tiny_step, status, created_at, updated_at FROM recovery_tasks WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100").bind(ownerId).all(),
        db.prepare("SELECT id, owner_id, task_title, duration_sec, outcome, abort_reason, energy_mode, finished_at FROM timer_sessions WHERE owner_id = ? ORDER BY finished_at DESC LIMIT 200").bind(ownerId).all(),
        db.prepare("SELECT id, owner_id, version, access_tier, included_count, approved_at, created_at FROM shared_profiles WHERE owner_id = ? ORDER BY created_at DESC LIMIT 30").bind(ownerId).all(),
        db.prepare("SELECT id, owner_id, target_app, task_title, access_tier, char_count, status, approved_at, created_at FROM context_packages WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50").bind(ownerId).all()
      ]);
      return {
        goals: gRes?.results || [],
        memos: mRes?.results || [],
        recovery_tasks: rRes?.results || [],
        timer_sessions: tRes?.results || [],
        shared_profiles: spRes?.results || [],
        context_packages: pkgRes?.results || []
      };
    },

    async saveMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso }) {
      const id = generateId("memo");
      const tagsList = Array.isArray(tags) ? tags.map(String) : [];
      await db
        .prepare(
          "INSERT INTO memos (id, owner_id, kind, content, tags_json, source_channel, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, kind, String(content), JSON.stringify(tagsList), sourceChannel, nowIso)
        .run();
      return {
        id,
        owner_id: ownerId,
        kind,
        content: String(content),
        tags: tagsList,
        source_channel: sourceChannel,
        created_at: nowIso
      };
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim();
      const clampedLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
      let res;
      if (q) {
        const escaped = q.replace(/[\\%_]/g, "\\$&");
        const pattern = `%${escaped}%`;
        res = await db
          .prepare(
            "SELECT id, owner_id, kind, content, tags_json, source_channel, created_at FROM memos WHERE owner_id = ? AND (content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\') ORDER BY created_at DESC LIMIT ?"
          )
          .bind(ownerId, pattern, pattern, clampedLimit)
          .all();
      } else {
        res = await db
          .prepare(
            "SELECT id, owner_id, kind, content, tags_json, source_channel, created_at FROM memos WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?"
          )
          .bind(ownerId, clampedLimit)
          .all();
      }
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        kind: row.kind,
        content: row.content,
        tags: safeParseJson(row.tags_json || "[]", []),
        source_channel: row.source_channel,
        created_at: row.created_at
      }));
    },

    async createApproval({ ownerId, actionType, payload, idempotencyKey, expiresAtIso, nowIso }) {
      const idem = String(idempotencyKey);
      const id = generateId("appr");
      const insertRes = await db
        .prepare(
          "INSERT OR IGNORE INTO approvals (id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, NULL)"
        )
        .bind(id, ownerId, String(actionType), JSON.stringify(payload), idem, expiresAtIso, nowIso)
        .run();

      const inserted = Number(insertRes?.meta?.changes ?? 0);
      if (inserted === 0) {
        const existing = await db
          .prepare(
            "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE idempotency_key = ?"
          )
          .bind(idem)
          .first();
        if (!existing || existing.owner_id !== ownerId) {
          return { ok: false, code: "APPROVAL_IDEMPOTENCY_CONFLICT", approval: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", approval: mapApprovalRow(existing) };
      }

      return {
        ok: true,
        deduplicated: false,
        code: "APPROVAL_CREATED",
        approval: {
          id,
          owner_id: ownerId,
          action_type: String(actionType),
          payload,
          idempotency_key: idem,
          status: "pending",
          expires_at: expiresAtIso,
          created_at: nowIso,
          resolved_at: null
        }
      };
    },

    async listApprovals({ ownerId, status = null, nowIso = new Date().toISOString() }) {
      // Expire overdue pending approvals first
      await db
        .prepare(
          "UPDATE approvals SET status = 'expired', resolved_at = ? WHERE owner_id = ? AND status = 'pending' AND expires_at <= ?"
        )
        .bind(nowIso, ownerId, nowIso)
        .run();

      const res = status
        ? await db
            .prepare(
              "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE owner_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50"
            )
            .bind(ownerId, String(status))
            .all()
        : await db
            .prepare(
              "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50"
            )
            .bind(ownerId)
            .all();
      return (res?.results || []).map(mapApprovalRow);
    },

    async resolveApproval({ approvalId, ownerId, decision, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE id = ?"
        )
        .bind(approvalId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "APPROVAL_NOT_FOUND", approval: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "APPROVAL_FORBIDDEN", approval: null };

      if (existing.status === "pending" && Date.parse(existing.expires_at) <= Date.parse(nowIso)) {
        await db
          .prepare("UPDATE approvals SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'pending'")
          .bind(nowIso, approvalId)
          .run();
        return {
          ok: false,
          status: 410,
          code: "APPROVAL_EXPIRED",
          approval: mapApprovalRow({ ...existing, status: "expired", resolved_at: nowIso })
        };
      }

      if (existing.status !== "pending") {
        return { ok: false, status: 409, code: "APPROVAL_ALREADY_RESOLVED", approval: mapApprovalRow(existing) };
      }

      const nextStatus = decision === "approved" ? "approved" : "rejected";
      // Conditional atomic update guards against concurrent double-approval
      const updateRes = await db
        .prepare(
          "UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ? AND owner_id = ? AND status = 'pending' AND expires_at > ?"
        )
        .bind(nextStatus, nowIso, approvalId, ownerId, nowIso)
        .run();

      const changes = Number(updateRes?.meta?.changes ?? 0);
      if (changes === 0) {
        return { ok: false, status: 409, code: "APPROVAL_ALREADY_RESOLVED", approval: mapApprovalRow(existing) };
      }

      return {
        ok: true,
        status: 200,
        code: nextStatus === "approved" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED",
        approval: mapApprovalRow({ ...existing, status: nextStatus, resolved_at: nowIso })
      };
    },

    async createNotification({ ownerId, channel = "telegram", title, body, scheduledAtIso, idempotencyKey, nowIso }) {
      const idem = String(idempotencyKey);
      const id = generateId("ntf");
      const cleanChannel = channel === "web" ? "web" : "telegram";
      const cleanTitle = String(title).slice(0, 120);
      const cleanBody = String(body).slice(0, 500);
      const insertRes = await db
        .prepare(
          "INSERT OR IGNORE INTO notifications (id, owner_id, channel, title, body, scheduled_at, status, idempotency_key, snooze_count, sent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, 0, NULL, ?, ?)"
        )
        .bind(id, ownerId, cleanChannel, cleanTitle, cleanBody, scheduledAtIso, idem, nowIso, nowIso)
        .run();

      const inserted = Number(insertRes?.meta?.changes ?? 0);
      if (inserted === 0) {
        const existing = await db
          .prepare(
            "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE idempotency_key = ?"
          )
          .bind(idem)
          .first();
        if (!existing || existing.owner_id !== ownerId) {
          return { ok: false, code: "NOTIFICATION_IDEMPOTENCY_CONFLICT", notification: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", notification: existing };
      }

      return {
        ok: true,
        deduplicated: false,
        code: "NOTIFICATION_SCHEDULED",
        notification: {
          id,
          owner_id: ownerId,
          channel: cleanChannel,
          title: cleanTitle,
          body: cleanBody,
          scheduled_at: scheduledAtIso,
          status: "scheduled",
          delivery_state: "pending",
          idempotency_key: idem,
          snooze_count: 0,
          sent_at: null,
          created_at: nowIso,
          updated_at: nowIso
        }
      };
    },

    async listNotifications({ ownerId, status = null }) {
      const res =
        status === "active"
          ? await db
              .prepare(
                "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? AND status IN ('scheduled', 'snoozed') ORDER BY scheduled_at ASC LIMIT 50"
              )
              .bind(ownerId)
              .all()
          : status
            ? await db
                .prepare(
                  "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? AND status = ? ORDER BY scheduled_at ASC LIMIT 50"
                )
                .bind(ownerId, String(status))
                .all()
            : await db
                .prepare(
                  "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? ORDER BY CASE WHEN status IN ('scheduled', 'snoozed') THEN 0 ELSE 1 END ASC, scheduled_at ASC LIMIT 50"
                )
                .bind(ownerId)
                .all();
      return res?.results || [];
    },

    async snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (existing.status === "sent" || existing.status === "cancelled") {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: existing };
      }

      const upd = await db
        .prepare(
          "UPDATE notifications SET status = 'snoozed', scheduled_at = ?, snooze_count = snooze_count + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed')"
        )
        .bind(nextScheduledAtIso, nowIso, notificationId, ownerId)
        .run();

      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: existing };
      }

      const updated = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();

      return {
        ok: true,
        status: 200,
        code: "NOTIFICATION_SNOOZED",
        notification: updated || {
          ...existing,
          status: "snoozed",
          scheduled_at: nextScheduledAtIso,
          snooze_count: Number(existing.snooze_count || 0) + 1,
          updated_at: nowIso
        }
      };
    },

    async cancelNotification({ notificationId, ownerId, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (existing.status === "sent") {
        return { ok: false, status: 409, code: "NOTIFICATION_ALREADY_SENT", notification: existing };
      }
      if (existing.status === "cancelled") {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_CANCELLED", notification: existing };
      }

      const upd = await db
        .prepare("UPDATE notifications SET status = 'cancelled', updated_at = ? WHERE id = ? AND owner_id = ? AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed')")
        .bind(nowIso, notificationId, ownerId)
        .run();

      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: existing };
      }

      return {
        ok: true,
        status: 200,
        code: "NOTIFICATION_CANCELLED",
        notification: { ...existing, status: "cancelled", updated_at: nowIso }
      };
    },

    async claimDueNotifications({ ownerId, nowIso, channel = null }) {
      const dueRes = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? AND (? IS NULL OR channel = ?) AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed') AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 20"
        )
        .bind(ownerId, channel, channel, nowIso)
        .all();

      const claimed = [];
      for (const row of dueRes?.results || []) {
        // M-2: Include `AND scheduled_at <= ?` and fail-closed `changes ?? 0` to prevent snooze-vs-dispatch TOCTOU
        const upd = await db
          .prepare(
            "UPDATE notifications SET delivery_state = 'dispatching', updated_at = ? WHERE id = ? AND owner_id = ? AND (? IS NULL OR channel = ?) AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed') AND scheduled_at <= ?"
          )
          .bind(nowIso, row.id, ownerId, channel, channel, nowIso)
          .run();
        if (Number(upd?.meta?.changes ?? 0) > 0) {
          claimed.push({ ...row, delivery_state: "dispatching", updated_at: nowIso });
        }
      }
      return claimed;
    },

    async finishNotificationDelivery({
      ownerId, notificationId, deliveryState, nowIso
    }) {
      if (!["delivered", "failed", "uncertain"].includes(deliveryState)) {
        return false;
      }
      const result = await db.prepare(
        "UPDATE notifications SET delivery_state = ?, status = CASE WHEN ? = 'delivered' THEN 'sent' ELSE status END, sent_at = CASE WHEN ? = 'delivered' THEN ? ELSE NULL END, updated_at = ? WHERE id = ? AND owner_id = ? AND delivery_state = 'dispatching'"
      ).bind(
        deliveryState, deliveryState, deliveryState,
        nowIso, nowIso, notificationId, ownerId
      ).run();
      return Number(result?.meta?.changes ?? 0) > 0;
    },

    async reconcileStaleDispatchingNotifications({ ownerId, staleBeforeIso, nowIso }) {
      const result = await db
        .prepare(
          "UPDATE notifications SET delivery_state = 'uncertain', updated_at = ? WHERE owner_id = ? AND delivery_state = 'dispatching' AND updated_at <= ?"
        )
        .bind(nowIso, ownerId, staleBeforeIso)
        .run();
      return Number(result?.meta?.changes ?? 0);
    },

    async acknowledgeNotification({ notificationId, ownerId, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (existing.status === "cancelled" && (existing.delivery_state === "failed" || existing.delivery_state === "uncertain")) {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_ACKNOWLEDGED", notification: existing };
      }

      const upd = await db
        .prepare(
          "UPDATE notifications SET status = 'cancelled', updated_at = ? WHERE id = ? AND owner_id = ? AND status IN ('scheduled', 'snoozed') AND delivery_state IN ('failed', 'uncertain')"
        )
        .bind(nowIso, notificationId, ownerId)
        .run();

      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_ACKNOWLEDGEABLE", notification: existing };
      }

      return {
        ok: true,
        status: 200,
        code: "NOTIFICATION_ACKNOWLEDGED",
        notification: { ...existing, status: "cancelled", updated_at: nowIso }
      };
    },

    async recordTelegramUpdateOnce({ updateId, chatId, nowIso }) {
      const res = await db
        .prepare("INSERT OR IGNORE INTO telegram_updates (update_id, chat_id, received_at) VALUES (?, ?, ?)")
        .bind(String(updateId), String(chatId), nowIso)
        .run();
      if (Number(res?.meta?.changes ?? 0) === 0) return { duplicate: true };
      return { duplicate: false };
    },

    async recordUsageEvent(event) {
      await db
        .prepare(
          "INSERT OR REPLACE INTO ai_usage_events (id, kst_day, kst_month, provider, model, kind, outcome, error_code, input_tokens, output_tokens, estimated_cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          event.id,
          event.kstDay,
          event.kstMonth,
          event.provider,
          event.model,
          event.kind,
          event.outcome,
          event.errorCode,
          event.inputTokens,
          event.outputTokens,
          event.estimatedCostUsd ?? 0,
          event.at
        )
        .run();
    },

    async createGoal({ ownerId, title, horizon = "long", reason, importance = "high", doneCriteria, nowIso }) {
      const id = generateId("goal");
      const cleanTitle = String(title).slice(0, 160);
      const cleanHorizon = horizon === "short" ? "short" : "long";
      const cleanReason = String(reason).slice(0, 400);
      const cleanImp = ["low", "medium", "high"].includes(importance) ? importance : "high";
      const cleanDone = String(doneCriteria).slice(0, 400);
      await db
        .prepare(
          "INSERT INTO goals (id, owner_id, title, horizon, reason, importance, done_criteria, status, progress_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', '', ?, ?)"
        )
        .bind(id, ownerId, cleanTitle, cleanHorizon, cleanReason, cleanImp, cleanDone, nowIso, nowIso)
        .run();
      return {
        id,
        owner_id: ownerId,
        title: cleanTitle,
        horizon: cleanHorizon,
        reason: cleanReason,
        importance: cleanImp,
        done_criteria: cleanDone,
        status: "active",
        progress_note: "",
        created_at: nowIso,
        updated_at: nowIso
      };
    },

    async listGoals({ ownerId, status = null }) {
      const res = status
        ? await db
            .prepare(
              "SELECT id, owner_id, title, horizon, reason, importance, done_criteria, status, progress_note, created_at, updated_at FROM goals WHERE owner_id = ? AND status = ? ORDER BY updated_at DESC LIMIT 50"
            )
            .bind(ownerId, String(status))
            .all()
        : await db
            .prepare(
              "SELECT id, owner_id, title, horizon, reason, importance, done_criteria, status, progress_note, created_at, updated_at FROM goals WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 50"
            )
            .bind(ownerId)
            .all();
      return res?.results || [];
    },

    async updateGoal({ goalId, ownerId, patch = {}, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, title, horizon, reason, importance, done_criteria, status, progress_note, created_at, updated_at FROM goals WHERE id = ?"
        )
        .bind(goalId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "GOAL_NOT_FOUND", goal: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "GOAL_FORBIDDEN", goal: null };

      const next = {
        title: patch.title !== undefined && String(patch.title).trim() ? String(patch.title).trim().slice(0, 160) : existing.title,
        horizon: patch.horizon && ["short", "long"].includes(patch.horizon) ? patch.horizon : existing.horizon,
        reason: patch.reason !== undefined && String(patch.reason).trim() ? String(patch.reason).trim().slice(0, 400) : existing.reason,
        importance: patch.importance && ["low", "medium", "high"].includes(patch.importance) ? patch.importance : existing.importance,
        done_criteria:
          patch.done_criteria !== undefined && String(patch.done_criteria).trim()
            ? String(patch.done_criteria).trim().slice(0, 400)
            : existing.done_criteria,
        status: patch.status && ["active", "paused", "completed", "archived"].includes(patch.status) ? patch.status : existing.status,
        progress_note: patch.progress_note !== undefined ? String(patch.progress_note).slice(0, 500) : existing.progress_note
      };

      const upd = await db
        .prepare(
          "UPDATE goals SET title = ?, horizon = ?, reason = ?, importance = ?, done_criteria = ?, status = ?, progress_note = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(next.title, next.horizon, next.reason, next.importance, next.done_criteria, next.status, next.progress_note, nowIso, goalId, ownerId)
        .run();
      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 404, code: "GOAL_NOT_FOUND", goal: null };
      }
      return { ok: true, status: 200, code: "GOAL_UPDATED", goal: { ...existing, ...next, updated_at: nowIso } };
    },

    async saveRecoveryTask({ ownerId, title, priorityScore = 50, lastCheckpoint, firstTinyStep, steps = [], rewardHint = "", nowIso }) {
      const id = generateId("rec");
      const cleanTitle = String(title).slice(0, 160);
      const score = Math.min(Math.max(1, Math.floor(Number(priorityScore) || 50)), 100);
      const cleanCheckpoint = String(lastCheckpoint).slice(0, 400);
      const cleanFirst = String(firstTinyStep).slice(0, 300);
      const cleanSteps = Array.isArray(steps) ? steps.map((s) => String(s).slice(0, 200)).slice(0, 6) : [];
      const cleanReward = String(rewardHint).slice(0, 240);
      await db
        .prepare(
          "INSERT INTO recovery_tasks (id, owner_id, title, priority_score, last_checkpoint, first_tiny_step, steps_json, reward_hint, status, abort_reasons_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paused', '[]', ?, ?)"
        )
        .bind(id, ownerId, cleanTitle, score, cleanCheckpoint, cleanFirst, JSON.stringify(cleanSteps), cleanReward, nowIso, nowIso)
        .run();
      return {
        id,
        owner_id: ownerId,
        title: cleanTitle,
        priority_score: score,
        last_checkpoint: cleanCheckpoint,
        first_tiny_step: cleanFirst,
        steps: cleanSteps,
        reward_hint: cleanReward,
        status: "paused",
        abort_reasons: [],
        created_at: nowIso,
        updated_at: nowIso
      };
    },

    async listRecoveryTasks({ ownerId, status = null }) {
      const res = status
        ? await db
            .prepare(
              "SELECT id, owner_id, title, priority_score, last_checkpoint, first_tiny_step, steps_json, reward_hint, status, abort_reasons_json, created_at, updated_at FROM recovery_tasks WHERE owner_id = ? AND status = ? ORDER BY priority_score DESC, updated_at DESC LIMIT 30"
            )
            .bind(ownerId, String(status))
            .all()
        : await db
            .prepare(
              "SELECT id, owner_id, title, priority_score, last_checkpoint, first_tiny_step, steps_json, reward_hint, status, abort_reasons_json, created_at, updated_at FROM recovery_tasks WHERE owner_id = ? ORDER BY priority_score DESC, updated_at DESC LIMIT 30"
            )
            .bind(ownerId)
            .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        title: row.title,
        priority_score: row.priority_score,
        last_checkpoint: row.last_checkpoint,
        first_tiny_step: row.first_tiny_step,
        steps: safeParseJson(row.steps_json, []),
        reward_hint: row.reward_hint,
        status: row.status,
        abort_reasons: safeParseJson(row.abort_reasons_json, []),
        created_at: row.created_at,
        updated_at: row.updated_at
      }));
    },

    async updateRecoveryTask({ recoveryId, ownerId, patch = {}, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, title, priority_score, last_checkpoint, first_tiny_step, steps_json, reward_hint, status, abort_reasons_json, created_at, updated_at FROM recovery_tasks WHERE id = ?"
        )
        .bind(recoveryId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "RECOVERY_NOT_FOUND", task: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_FORBIDDEN", task: null };

      const reasons = safeParseJson(existing.abort_reasons_json, []);
      if (patch.abort_reason) {
        reasons.push({ reason: String(patch.abort_reason).slice(0, 200), at: nowIso });
      }
      const nextStatus = patch.status && ["paused", "in_progress", "completed"].includes(patch.status) ? patch.status : existing.status;
      const nextCheckpoint = patch.last_checkpoint !== undefined ? String(patch.last_checkpoint).slice(0, 400) : existing.last_checkpoint;
      const nextFirst = patch.first_tiny_step !== undefined ? String(patch.first_tiny_step).slice(0, 300) : existing.first_tiny_step;

      const upd = await db
        .prepare(
          "UPDATE recovery_tasks SET status = ?, last_checkpoint = ?, first_tiny_step = ?, abort_reasons_json = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(nextStatus, nextCheckpoint, nextFirst, JSON.stringify(reasons), nowIso, recoveryId, ownerId)
        .run();
      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 404, code: "RECOVERY_NOT_FOUND", task: null };
      }
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_UPDATED",
        task: {
          id: existing.id,
          owner_id: existing.owner_id,
          title: existing.title,
          priority_score: existing.priority_score,
          last_checkpoint: nextCheckpoint,
          first_tiny_step: nextFirst,
          steps: safeParseJson(existing.steps_json, []),
          reward_hint: existing.reward_hint,
          status: nextStatus,
          abort_reasons: reasons,
          created_at: existing.created_at,
          updated_at: nowIso
        }
      };
    },

    async reserveAiQuotaAtomic({ kstDay, kstMonth, dailyLimit = 30, monthlyBudgetUsd = 2, estimatedCostUsd = 0.002, nowIso }) {
      const parsedLimit = Number(dailyLimit);
      const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? Math.min(500, Math.floor(parsedLimit)) : 30;
      const microCost = Math.max(0, Math.round(Number(estimatedCostUsd || 0) * 1_000_000));
      const microBudget = Math.max(0, Math.round(Number(monthlyBudgetUsd ?? 2) * 1_000_000));

      await db
        .prepare("INSERT OR IGNORE INTO ai_daily_quota (kst_day, reserved_calls, updated_at) VALUES (?, 0, ?)")
        .bind(String(kstDay), nowIso)
        .run();
      await db
        .prepare("INSERT OR IGNORE INTO ai_monthly_quota (kst_month, reserved_calls, spent_micro_usd, updated_at) VALUES (?, 0, 0, ?)")
        .bind(String(kstMonth), nowIso)
        .run();

      const dayUpd = await db
        .prepare("UPDATE ai_daily_quota SET reserved_calls = reserved_calls + 1, updated_at = ? WHERE kst_day = ? AND reserved_calls < ?")
        .bind(nowIso, String(kstDay), limit)
        .run();
      if (Number(dayUpd?.meta?.changes ?? 0) === 0) {
        return { ok: false, code: "gpt_internal_limit" };
      }

      const monthUpd = await db
        .prepare(
          "UPDATE ai_monthly_quota SET reserved_calls = reserved_calls + 1, spent_micro_usd = spent_micro_usd + ?, updated_at = ? WHERE kst_month = ? AND spent_micro_usd + ? <= ?"
        )
        .bind(microCost, nowIso, String(kstMonth), microCost, microBudget)
        .run();
      if (Number(monthUpd?.meta?.changes ?? 0) === 0) {
        return { ok: false, code: "MONTHLY_BUDGET_EXCEEDED" };
      }

      return { ok: true, code: "QUOTA_RESERVED" };
    },

    async recordTimerSession({ ownerId, taskTitle, durationSec = 300, outcome = "completed", abortReason = null, energyMode = "normal", nowIso }) {
      const id = generateId("tmr");
      const cleanTitle = String(taskTitle || "5분 첫 행동").slice(0, 160);
      const safeDur = Math.max(1, Math.min(7200, Math.floor(Number(durationSec) || 300)));
      const safeOutcome = outcome === "incomplete" ? "incomplete" : "completed";
      const safeReason = safeOutcome === "incomplete" && abortReason ? String(abortReason).slice(0, 200) : null;
      const safeEnergy = ["normal", "low", "rest"].includes(energyMode) ? energyMode : "normal";

      await db
        .prepare(
          "INSERT INTO timer_sessions (id, owner_id, task_title, duration_sec, outcome, abort_reason, energy_mode, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, cleanTitle, safeDur, safeOutcome, safeReason, safeEnergy, nowIso)
        .run();

      const listed = await this.listTimerSessions({ ownerId, limit: 50 });
      return {
        ok: true,
        session: {
          id,
          owner_id: ownerId,
          task_title: cleanTitle,
          duration_sec: safeDur,
          outcome: safeOutcome,
          abort_reason: safeReason,
          energy_mode: safeEnergy,
          finished_at: nowIso
        },
        summary: listed.summary
      };
    },

    async listTimerSessions({ ownerId, limit = 30 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 100);
      const res = await db
        .prepare(
          "SELECT id, owner_id, task_title, duration_sec, outcome, abort_reason, energy_mode, finished_at FROM timer_sessions WHERE owner_id = ? ORDER BY finished_at DESC LIMIT ?"
        )
        .bind(ownerId, clamped)
        .all();
      const items = res?.results || [];
      return { items, summary: summarizeTimerSessions(items) };
    },

    async saveSharedProfile({ ownerId, version, accessTier = "non_sensitive", includedCount = 0, profile, approvedAt = null, nowIso }) {
      const id = generateId("sp");
      const safeApproved = approvedAt || nowIso;
      await db
        .prepare(
          "INSERT INTO shared_profiles (id, owner_id, version, access_tier, included_count, profile_json, approved_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, String(version), String(accessTier), Number(includedCount) || 0, JSON.stringify(profile), safeApproved, nowIso)
        .run();
      return {
        id,
        owner_id: ownerId,
        version: String(version),
        access_tier: String(accessTier),
        included_count: Number(includedCount) || 0,
        profile,
        approved_at: safeApproved,
        created_at: nowIso
      };
    },

    async getLatestSharedProfile({ ownerId }) {
      const latestRow = await db
        .prepare(
          "SELECT id, owner_id, version, access_tier, included_count, profile_json, approved_at, created_at FROM shared_profiles WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1"
        )
        .bind(ownerId)
        .first();
      const countRow = await db
        .prepare("SELECT COUNT(*) AS cnt FROM shared_profiles WHERE owner_id = ?")
        .bind(ownerId)
        .first();
      return {
        latest: latestRow
          ? {
              id: latestRow.id,
              owner_id: latestRow.owner_id,
              version: latestRow.version,
              access_tier: latestRow.access_tier,
              included_count: latestRow.included_count,
              profile: safeParseJson(latestRow.profile_json, null),
              approved_at: latestRow.approved_at,
              created_at: latestRow.created_at
            }
          : null,
        version_count: Number(countRow?.cnt || 0)
      };
    },

    async saveContextPackage({
      ownerId,
      targetApp,
      taskTitle,
      accessTier = "non_sensitive",
      includedFields = [],
      excludedFields = [],
      charCount = 0,
      status = "approved_ready",
      approvedAt = null,
      nowIso
    }) {
      const id = generateId("pkg");
      const safeApproved = approvedAt || nowIso;
      await db
        .prepare(
          "INSERT INTO context_packages (id, owner_id, target_app, task_title, access_tier, included_fields_json, excluded_fields_json, char_count, status, approved_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          id,
          ownerId,
          String(targetApp),
          String(taskTitle).slice(0, 140),
          String(accessTier),
          JSON.stringify(includedFields),
          JSON.stringify(excludedFields),
          Number(charCount) || 0,
          String(status),
          safeApproved,
          nowIso
        )
        .run();
      return {
        id,
        owner_id: ownerId,
        target_app: String(targetApp),
        task_title: String(taskTitle).slice(0, 140),
        access_tier: String(accessTier),
        included_fields: includedFields,
        excluded_fields: excludedFields,
        char_count: Number(charCount) || 0,
        status: String(status),
        approved_at: safeApproved,
        created_at: nowIso
      };
    },

    async listContextPackages({ ownerId, limit = 20 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 20), 50);
      const res = await db
        .prepare(
          "SELECT id, owner_id, target_app, task_title, access_tier, included_fields_json, excluded_fields_json, char_count, status, approved_at, created_at FROM context_packages WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?"
        )
        .bind(ownerId, clamped)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        target_app: row.target_app,
        task_title: row.task_title,
        access_tier: row.access_tier,
        included_fields: safeParseJson(row.included_fields_json, []),
        excluded_fields: safeParseJson(row.excluded_fields_json, []),
        char_count: row.char_count,
        status: row.status,
        approved_at: row.approved_at,
        created_at: row.created_at
      }));
    },

    async createRecoverySession({
      ownerId,
      stallType = "other",
      userInput = "",
      energyMode = "normal",
      linkedGoalId = null,
      referencedMemoryIds = [],
      responseMode = "deterministic_fallback",
      aiProvider = "deterministic",
      guidanceText = "",
      nowIso
    }) {
      const id = generateId("rsess");
      const safeEnergy = ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal";
      const safeMode = ["cloud_ai", "deterministic_fallback", "safety_first"].includes(responseMode)
        ? responseMode
        : "deterministic_fallback";
      const refIds = Array.isArray(referencedMemoryIds) ? referencedMemoryIds.map(String) : [];
      const cleanInput = String(userInput || "").slice(0, 600);
      const cleanGuidance = String(guidanceText || "").slice(0, 2000);
      await db
        .prepare(
          `INSERT INTO recovery_sessions (
            id, owner_id, stall_type, user_input, energy_mode, linked_goal_id,
            referenced_memory_ids_json, response_mode, ai_provider, guidance_text,
            chosen_action_type, chosen_action_text, used_timer, feedback, feedback_note,
            feedback_candidate_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', '', 0, NULL, '', NULL, ?, ?)`
        )
        .bind(
          id,
          ownerId,
          String(stallType),
          cleanInput,
          safeEnergy,
          linkedGoalId ? String(linkedGoalId) : null,
          JSON.stringify(refIds),
          safeMode,
          String(aiProvider || "deterministic"),
          cleanGuidance,
          nowIso,
          nowIso
        )
        .run();
      return {
        id,
        owner_id: ownerId,
        stall_type: String(stallType),
        user_input: cleanInput,
        energy_mode: safeEnergy,
        linked_goal_id: linkedGoalId ? String(linkedGoalId) : null,
        referenced_memory_ids: refIds,
        response_mode: safeMode,
        ai_provider: String(aiProvider || "deterministic"),
        guidance_text: cleanGuidance,
        chosen_action_type: "none",
        chosen_action_text: "",
        used_timer: false,
        feedback: null,
        feedback_note: "",
        feedback_candidate_id: null,
        created_at: nowIso,
        updated_at: nowIso
      };
    },

    async getRecoverySession({ sessionId, ownerId }) {
      const row = await db
        .prepare("SELECT * FROM recovery_sessions WHERE id = ?")
        .bind(sessionId)
        .first();
      if (!row) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_SESSION_FOUND",
        session: {
          id: row.id,
          owner_id: row.owner_id,
          stall_type: row.stall_type,
          user_input: row.user_input,
          energy_mode: row.energy_mode,
          linked_goal_id: row.linked_goal_id,
          referenced_memory_ids: safeParseJson(row.referenced_memory_ids_json, []),
          response_mode: row.response_mode,
          ai_provider: row.ai_provider,
          guidance_text: row.guidance_text,
          chosen_action_type: row.chosen_action_type,
          chosen_action_text: row.chosen_action_text,
          used_timer: Boolean(row.used_timer),
          feedback: row.feedback,
          feedback_note: row.feedback_note || "",
          feedback_candidate_id: row.feedback_candidate_id,
          created_at: row.created_at,
          updated_at: row.updated_at
        }
      };
    },

    async listRecoverySessions({ ownerId, limit = 20 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 20), 100);
      const res = await db
        .prepare("SELECT * FROM recovery_sessions WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(ownerId, clamped)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        stall_type: row.stall_type,
        user_input: row.user_input,
        energy_mode: row.energy_mode,
        linked_goal_id: row.linked_goal_id,
        referenced_memory_ids: safeParseJson(row.referenced_memory_ids_json, []),
        response_mode: row.response_mode,
        ai_provider: row.ai_provider,
        guidance_text: row.guidance_text,
        chosen_action_type: row.chosen_action_type,
        chosen_action_text: row.chosen_action_text,
        used_timer: Boolean(row.used_timer),
        feedback: row.feedback,
        feedback_note: row.feedback_note || "",
        feedback_candidate_id: row.feedback_candidate_id,
        created_at: row.created_at,
        updated_at: row.updated_at
      }));
    },

    async updateRecoverySessionChoice({ sessionId, ownerId, actionType, actionText = "", usedTimer = false, nowIso }) {
      const existing = await this.getRecoverySession({ sessionId, ownerId });
      if (!existing.ok) return existing;
      const allowed = new Set(["none", "tiny_step", "reduce_scope", "rest", "reschedule_candidate", "save_checkpoint"]);
      const safeType = allowed.has(actionType) ? actionType : "none";
      const safeText = String(actionText || "").slice(0, 400);
      const timerInt = usedTimer ? 1 : 0;
      await db
        .prepare(
          "UPDATE recovery_sessions SET chosen_action_type = ?, chosen_action_text = ?, used_timer = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(safeType, safeText, timerInt, nowIso, sessionId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_CHOICE_SAVED",
        session: {
          ...existing.session,
          chosen_action_type: safeType,
          chosen_action_text: safeText,
          used_timer: Boolean(timerInt),
          updated_at: nowIso
        }
      };
    },

    async updateRecoverySessionFeedback({ sessionId, ownerId, feedback, feedbackNote = "", feedbackCandidateId = null, nowIso }) {
      const existing = await this.getRecoverySession({ sessionId, ownerId });
      if (!existing.ok) return existing;
      const allowed = new Set(["helpful", "not_helpful", "later"]);
      const safeFeedback =
        feedback !== undefined && feedback !== null
          ? allowed.has(feedback)
            ? feedback
            : existing.session.feedback
          : existing.session.feedback;
      const safeNote =
        feedbackNote !== undefined ? String(feedbackNote || "").slice(0, 400) : existing.session.feedback_note;
      const safeCandId = feedbackCandidateId ? String(feedbackCandidateId) : existing.session.feedback_candidate_id;
      await db
        .prepare(
          "UPDATE recovery_sessions SET feedback = ?, feedback_note = ?, feedback_candidate_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(safeFeedback, safeNote, safeCandId, nowIso, sessionId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_FEEDBACK_SAVED",
        session: {
          ...existing.session,
          feedback: safeFeedback,
          feedback_note: safeNote,
          feedback_candidate_id: safeCandId,
          updated_at: nowIso
        }
      };
    },

    async recordAudit({ layer, requestId, action, decision, code, queryHash = null, nowIso }) {
      await db
        .prepare(
          "INSERT INTO audit_logs (id, layer, request_id, action, decision, code, query_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(generateId("aud"), layer, requestId, action, decision, code, queryHash, nowIso)
        .run();
    }
  };
}
