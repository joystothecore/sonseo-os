// Stores that forget everything when the process ends, for tests and for running without D1.
import { generateId } from "./shared.js";

export function createInMemoryMemoStore() {
  const items = [];
  return {
    async saveMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso }) {
      const record = {
        id: generateId("memo"),
        owner_id: ownerId,
        kind,
        content,
        tags: Array.isArray(tags) ? tags.map(String) : [],
        source_channel: sourceChannel,
        created_at: nowIso || new Date().toISOString()
      };
      items.unshift(record);
      return structuredClone(record);
    },
    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim().toLowerCase();
      return items
        .filter((m) => m.owner_id === ownerId)
        .filter((m) => !q || m.content.toLowerCase().includes(q) || m.tags.some((t) => t.toLowerCase().includes(q)))
        .slice(0, limit)
        .map((m) => structuredClone(m));
    }
  };
}

export function createInMemoryApprovalStore() {
  const byId = new Map();
  const byIdem = new Map();
  return {
    async createApproval({ ownerId, actionType, payload, idempotencyKey, expiresAtIso, nowIso }) {
      if (byIdem.has(idempotencyKey)) {
        const existing = byId.get(byIdem.get(idempotencyKey));
        if (existing.owner_id !== ownerId) {
          return { ok: false, code: "APPROVAL_IDEMPOTENCY_CONFLICT", approval: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", approval: structuredClone(existing) };
      }
      const approval = {
        id: generateId("appr"),
        owner_id: ownerId,
        action_type: actionType,
        payload: structuredClone(payload),
        idempotency_key: idempotencyKey,
        status: "pending",
        expires_at: expiresAtIso,
        created_at: nowIso,
        resolved_at: null
      };
      byId.set(approval.id, approval);
      byIdem.set(idempotencyKey, approval.id);
      return { ok: true, deduplicated: false, code: "APPROVAL_CREATED", approval: structuredClone(approval) };
    },
    async listApprovals({ ownerId, status = null, nowIso = new Date().toISOString() }) {
      const out = [];
      for (const item of byId.values()) {
        if (item.owner_id !== ownerId) continue;
        if (item.status === "pending" && Date.parse(item.expires_at) <= Date.parse(nowIso)) {
          item.status = "expired";
          item.resolved_at = nowIso;
        }
        if (status && item.status !== status) continue;
        out.push(structuredClone(item));
      }
      return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async resolveApproval({ approvalId, ownerId, decision, nowIso }) {
      const item = byId.get(approvalId);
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
      item.status = decision === "approved" ? "approved" : "rejected";
      item.resolved_at = nowIso;
      return {
        ok: true,
        status: 200,
        code: item.status === "approved" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED",
        approval: structuredClone(item)
      };
    }
  };
}

export function createInMemoryNotificationStore() {
  const byId = new Map();
  const byIdem = new Map();
  return {
    async createNotification({ ownerId, channel = "telegram", title, body, scheduledAtIso, idempotencyKey, nowIso }) {
      if (byIdem.has(idempotencyKey)) {
        const existing = byId.get(byIdem.get(idempotencyKey));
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
        idempotency_key: idempotencyKey,
        snooze_count: 0,
        sent_at: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      byId.set(notif.id, notif);
      byIdem.set(idempotencyKey, notif.id);
      return { ok: true, deduplicated: false, code: "NOTIFICATION_SCHEDULED", notification: structuredClone(notif) };
    },
    async listNotifications({ ownerId, status = null }) {
      const out = [];
      for (const item of byId.values()) {
        if (item.owner_id !== ownerId) continue;
        if (status === "active") {
          if (item.status !== "scheduled" && item.status !== "snoozed") continue;
        } else if (status && item.status !== status) {
          continue;
        }
        out.push(structuredClone(item));
      }
      out.sort((a, b) => {
        if (!status) {
          const rankA = a.status === "scheduled" || a.status === "snoozed" ? 0 : 1;
          const rankB = b.status === "scheduled" || b.status === "snoozed" ? 0 : 1;
          if (rankA !== rankB) return rankA - rankB;
        }
        return a.scheduled_at.localeCompare(b.scheduled_at);
      });
      return out.slice(0, 50);
    },
    async snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso }) {
      const item = byId.get(notificationId);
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
      const item = byId.get(notificationId);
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
      for (const item of byId.values()) {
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
      const item = byId.get(notificationId);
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
      for (const item of byId.values()) {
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
      const item = byId.get(notificationId);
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
    }
  };
}

export function createInMemoryGoalStore() {
  const goals = new Map();
  return {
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
      const out = [];
      for (const g of goals.values()) {
        if (g.owner_id !== ownerId) continue;
        if (status && g.status !== status) continue;
        out.push(structuredClone(g));
      }
      return out.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    },
    async updateGoal({ goalId, ownerId, patch = {}, nowIso }) {
      const existing = goals.get(goalId);
      if (!existing) return { ok: false, status: 404, code: "GOAL_NOT_FOUND", goal: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "GOAL_FORBIDDEN", goal: null };
      if (patch.title !== undefined && String(patch.title).trim()) existing.title = String(patch.title).trim().slice(0, 160);
      if (patch.horizon && ["short", "long"].includes(patch.horizon)) existing.horizon = patch.horizon;
      if (patch.reason !== undefined && String(patch.reason).trim()) existing.reason = String(patch.reason).trim().slice(0, 400);
      if (patch.importance && ["low", "medium", "high"].includes(patch.importance)) existing.importance = patch.importance;
      if (patch.done_criteria !== undefined && String(patch.done_criteria).trim()) {
        existing.done_criteria = String(patch.done_criteria).trim().slice(0, 400);
      }
      if (patch.status && ["active", "paused", "completed", "archived"].includes(patch.status)) existing.status = patch.status;
      if (patch.progress_note !== undefined) existing.progress_note = String(patch.progress_note).slice(0, 500);
      existing.updated_at = nowIso;
      return { ok: true, status: 200, code: "GOAL_UPDATED", goal: structuredClone(existing) };
    }
  };
}

export function createInMemoryRecoveryStore() {
  const tasks = new Map();
  return {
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
      tasks.set(task.id, task);
      return structuredClone(task);
    },
    async listRecoveryTasks({ ownerId, status = null }) {
      const out = [];
      for (const t of tasks.values()) {
        if (t.owner_id !== ownerId) continue;
        if (status && t.status !== status) continue;
        out.push(structuredClone(t));
      }
      return out.sort((a, b) => b.priority_score - a.priority_score || b.updated_at.localeCompare(a.updated_at));
    },
    async updateRecoveryTask({ recoveryId, ownerId, patch = {}, nowIso }) {
      const existing = tasks.get(recoveryId);
      if (!existing) return { ok: false, status: 404, code: "RECOVERY_NOT_FOUND", task: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_FORBIDDEN", task: null };
      if (patch.status && ["paused", "in_progress", "completed"].includes(patch.status)) existing.status = patch.status;
      if (patch.last_checkpoint !== undefined) existing.last_checkpoint = String(patch.last_checkpoint).slice(0, 400);
      if (patch.first_tiny_step !== undefined) existing.first_tiny_step = String(patch.first_tiny_step).slice(0, 300);
      if (patch.abort_reason) existing.abort_reasons.push({ reason: String(patch.abort_reason).slice(0, 200), at: nowIso });
      existing.updated_at = nowIso;
      return { ok: true, status: 200, code: "RECOVERY_UPDATED", task: structuredClone(existing) };
    }
  };
}
