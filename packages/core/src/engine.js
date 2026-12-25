/**
 * SONSEO OS — Deterministic Life-Support Core (M1-04 + M2-01..M2-07)
 *
 * Guarantees that intent classification, schedule/task lookup & approval cards,
 * quick-capture memos/ideas, notification scheduling/control, approved-only memory
 * lookup & candidate extraction, morning briefing, and recovery work 100% offline
 * at ₩0 even when AI models are blocked, offline, or over budget.
 */

import {
  classifyDeterministicIntent,
  classifyNaturalIntent,
  extractMemoryCandidatesFromText,
  inferMemoryCategory
} from "./nlu.js";

const KST_OFFSET_MS = 9 * 3600 * 1000;
const APPROVAL_TTL_MS = 10 * 60 * 1000; // 10-minute one-time approval TTL
const STALE_DISPATCHING_MS = 10 * 60 * 1000; // Reconcile crashed dispatching rows to uncertain (never auto-retry)

const CATEGORY_LABELS_KO = Object.freeze({
  project_dev: "프로젝트 · 개발",
  profile_preference: "성향 · 취향",
  work_study_goal: "업무 · 학습 · 목표",
  health_medication: "건강 · 정신건강 · 복용약",
  family_relationship: "가족 · 인간관계",
  finance: "재정 (일반)"
});

function formatMemoriesByCategory(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  const grouped = new Map();
  for (const item of items) {
    const cat = String(item?.category || "profile_preference");
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat).push(item);
  }
  const blocks = [];
  for (const [cat, list] of grouped.entries()) {
    const label = CATEGORY_LABELS_KO[cat] || cat;
    blocks.push(`[${label}]`);
    for (const m of list) {
      blocks.push(`- ${m.value}`);
    }
  }
  return blocks.join("\n");
}

function toKstDate(nowMs) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export { classifyDeterministicIntent, classifyNaturalIntent, extractMemoryCandidatesFromText, inferMemoryCategory };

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

  async function saveMemo({ ownerId, content, kind = "memo", tags = [], sourceChannel = "web", idempotencyKey, title = null, x = null, y = null, color = null }) {
    const clean = String(content ?? "").trim();
    if (!clean && !title) {
      return { ok: false, code: "EMPTY_MEMO_CONTENT", memo: null };
    }
    const input = {
      ownerId,
      kind: kind === "idea" ? "idea" : "memo",
      content: clean,
      tags,
      sourceChannel,
      title,
      x,
      y,
      color,
      nowIso: new Date(now()).toISOString()
    };
    if (idempotencyKey) {
      if (typeof memoStore.saveMemoOnce !== "function") {
        return { ok: false, status: 503, code: "MEMO_RETRY_UNAVAILABLE" };
      }
      return memoStore.saveMemoOnce(input, idempotencyKey);
    }
    const memo = await memoStore.saveMemo(input);
    return { ok: true, code: "MEMO_SAVED", memo };
  }

  async function searchMemos({ ownerId, query = "", limit = 20 }) {
    const memos = await memoStore.searchMemos({ ownerId, query, limit });
    return { ok: true, query: String(query ?? ""), count: memos.length, items: memos };
  }

  async function createApprovalCard({ ownerId, actionType, payload, idempotencyKey = null, ttlMs = APPROVAL_TTL_MS }) {
    const allowedActions = new Set(["calendar_create", "task_create", "memory_correct", "memory_revoke"]);
    if (!allowedActions.has(actionType)) {
      return { ok: false, status: 400, code: "UNSUPPORTED_APPROVAL_ACTION", approval: null };
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { ok: false, status: 400, code: "INVALID_APPROVAL_PAYLOAD", approval: null };
    }
    if (actionType === "calendar_create" && !String(payload.summary ?? "").trim()) {
      return { ok: false, status: 400, code: "EMPTY_EVENT_SUMMARY", approval: null };
    }
    if (actionType === "task_create" && !String(payload.title ?? "").trim()) {
      return { ok: false, status: 400, code: "EMPTY_TASK_TITLE", approval: null };
    }
    if ((actionType === "memory_correct" || actionType === "memory_revoke") && !String(payload.memory_id ?? "").trim()) {
      return { ok: false, status: 400, code: "MISSING_MEMORY_ID", approval: null };
    }
    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    const expiresAtIso = new Date(currentMs + Math.min(Math.max(1000, ttlMs), APPROVAL_TTL_MS)).toISOString();
    const idem =
      idempotencyKey && String(idempotencyKey).trim()
        ? String(idempotencyKey).trim().slice(0, 120)
        : `${actionType}_${ownerId}_${JSON.stringify(payload).slice(0, 80)}_${toKstDate(currentMs)}`;

    const res = await approvals.createApproval({
      ownerId,
      actionType,
      payload,
      idempotencyKey: idem,
      expiresAtIso,
      nowIso
    });
    return { status: res.ok ? (res.deduplicated ? 200 : 201) : 409, ...res };
  }

  async function listApprovalCards({ ownerId, status = null }) {
    const nowIso = new Date(now()).toISOString();
    const items = await approvals.listApprovals({ ownerId, status, nowIso });
    return { ok: true, count: items.length, items };
  }

  async function approveCard({ ownerId, approvalId }) {
    const nowIso = new Date(now()).toISOString();
    const resolved = await approvals.resolveApproval({
      approvalId,
      ownerId,
      decision: "approved",
      nowIso
    });
    if (!resolved.ok) {
      return { ...resolved, executed: false, result: null };
    }

    const appr = resolved.approval;
    // An approved card only means the write was allowed, so keep how the write itself ended.
    const recordExecution = async (ok, code) => {
      try {
        await approvals.recordApprovalExecution?.({ approvalId, ownerId, execution: { ok, code, at: nowIso } });
      } catch {
        // The write is already done. Without a record the result reads as unknown.
      }
    };
    let execRes = null;
    if (appr.action_type === "calendar_create" && calendarTasks?.addApprovedEvent) {
      execRes = await calendarTasks.addApprovedEvent({
        ...appr.payload,
        approvalId: appr.id,
        idempotencyKey: appr.idempotency_key
      });
    } else if (appr.action_type === "task_create" && calendarTasks?.addApprovedTask) {
      execRes = await calendarTasks.addApprovedTask({
        ...appr.payload,
        approvalId: appr.id,
        idempotencyKey: appr.idempotency_key
      });
    } else if (appr.action_type === "memory_correct" && memoryCore?.correctMemory) {
      execRes = await memoryCore.correctMemory({
        memoryId: appr.payload.memory_id,
        newValue: appr.payload.new_value,
        expectedVersion: appr.payload.expected_version ?? null,
        reason: appr.payload.reason || "approved_correction",
        approved: true,
        approvalId: appr.id
      });
    } else if (appr.action_type === "memory_revoke" && memoryCore?.revokeMemory) {
      execRes = await memoryCore.revokeMemory({
        memoryId: appr.payload.memory_id,
        reason: appr.payload.reason || "approved_revocation",
        approved: true,
        approvalId: appr.id
      });
    } else {
      await recordExecution(false, "WORKSPACE_WRITE_UNAVAILABLE");
      return {
        ok: false,
        status: 500,
        code: "WORKSPACE_WRITE_UNAVAILABLE",
        approval: appr,
        executed: false,
        result: null
      };
    }

    await recordExecution(Boolean(execRes?.ok), String(execRes?.code || "EXECUTION_FAILED"));
    return {
      ok: Boolean(execRes?.ok),
      status: execRes?.ok ? 200 : 400,
      code: execRes?.ok ? "APPROVAL_EXECUTED" : execRes?.code || "EXECUTION_FAILED",
      approval: appr,
      executed: Boolean(execRes?.ok),
      result: execRes
    };
  }

  // Writes again under the same idempotency key, so Google can recognise an earlier write.
  async function retryCard({ ownerId, approval }) {
    const currentMs = now();
    const reopened = await approvals.reopenApproval({
      approvalId: approval.id,
      ownerId,
      status: approval.status,
      resolvedAt: approval.resolved_at,
      expiresAtIso: new Date(currentMs + APPROVAL_TTL_MS).toISOString()
    });
    if (!reopened) return { ok: false, status: 409, code: "APPROVAL_CHANGED", executed: false, result: null };
    return approveCard({ ownerId, approvalId: approval.id });
  }

  async function rejectCard({ ownerId, approvalId }) {
    const nowIso = new Date(now()).toISOString();
    const resolved = await approvals.resolveApproval({
      approvalId,
      ownerId,
      decision: "rejected",
      nowIso
    });
    return { ...resolved, executed: false };
  }

  async function scheduleNotification({
    ownerId,
    title,
    body,
    scheduledAtIso = null,
    delayMinutes = null,
    channel = "telegram",
    idempotencyKey = null
  }) {
    const cleanTitle = String(title ?? "").trim();
    const cleanBody = String(body ?? cleanTitle).trim();
    if (!cleanTitle) {
      return { ok: false, status: 400, code: "EMPTY_NOTIFICATION_TITLE", notification: null };
    }

    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    let targetMs;
    if (scheduledAtIso !== null && scheduledAtIso !== undefined && String(scheduledAtIso).trim() !== "") {
      targetMs = Date.parse(String(scheduledAtIso).trim());
      if (!Number.isFinite(targetMs)) {
        return { ok: false, status: 400, code: "INVALID_SCHEDULED_AT", notification: null };
      }
    } else {
      const mins = Number.isFinite(Number(delayMinutes)) ? Math.min(Math.max(0, Number(delayMinutes)), 10080) : 10;
      targetMs = currentMs + mins * 60 * 1000;
    }
    // M-3: Always canonicalize to UTC ISO-8601 so D1 TEXT lexicographical comparisons match chronologically
    const targetIso = new Date(targetMs).toISOString();

    const idem =
      idempotencyKey && String(idempotencyKey).trim()
        ? String(idempotencyKey).trim().slice(0, 120)
        : `ntf_${ownerId}_${cleanTitle.slice(0, 40)}_${targetIso}`;

    const res = await notifications.createNotification({
      ownerId,
      channel,
      title: cleanTitle,
      body: cleanBody,
      scheduledAtIso: targetIso,
      idempotencyKey: idem,
      nowIso
    });
    return { status: res.ok ? (res.deduplicated ? 200 : 201) : 409, ...res };
  }

  async function reconcileStaleDispatching({ ownerId, staleThresholdMs = STALE_DISPATCHING_MS }) {
    if (typeof notifications.reconcileStaleDispatchingNotifications !== "function") return 0;
    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    const staleBeforeIso = new Date(currentMs - Math.max(0, Number(staleThresholdMs) || STALE_DISPATCHING_MS)).toISOString();
    return notifications.reconcileStaleDispatchingNotifications({ ownerId, staleBeforeIso, nowIso });
  }

  async function listNotifications({ ownerId, status = null }) {
    await reconcileStaleDispatching({ ownerId });
    const items = await notifications.listNotifications({ ownerId, status });
    return { ok: true, count: items.length, items };
  }

  async function snoozeNotification({ ownerId, notificationId, minutes = 10 }) {
    const clamped = Math.min(Math.max(1, Math.floor(Number(minutes) || 10)), 1440);
    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    const nextScheduledAtIso = new Date(currentMs + clamped * 60 * 1000).toISOString();
    return notifications.snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso });
  }

  async function cancelNotification({ ownerId, notificationId }) {
    const nowIso = new Date(now()).toISOString();
    return notifications.cancelNotification({ notificationId, ownerId, nowIso });
  }

  async function acknowledgeNotification({ ownerId, notificationId }) {
    if (typeof notifications.acknowledgeNotification !== "function") {
      return { ok: false, status: 501, code: "NOTIFICATION_ACK_UNSUPPORTED", notification: null };
    }
    await reconcileStaleDispatching({ ownerId });
    const nowIso = new Date(now()).toISOString();
    return notifications.acknowledgeNotification({ notificationId, ownerId, nowIso });
  }


  async function dispatchDueNotifications({
    ownerId, senderFn = null, channel = null
  }) {
    if (typeof senderFn !== "function") {
      return {
        ok: false,
        code: "NOTIFICATION_SENDER_NOT_CONFIGURED",
        dispatched_count: 0,
        deliveries: []
      };
    }

    await reconcileStaleDispatching({ ownerId });
    const nowIso = new Date(now()).toISOString();
    const claimed = await notifications.claimDueNotifications({
      ownerId, nowIso, channel
    });
    const deliveries = [];

    for (const notif of claimed) {
      let deliveryStatus = "delivery_failed";
      let deliveryState = "uncertain";

      try {
        const sent = await senderFn(notif);

        if (sent?.ok === true) {
          deliveryStatus = "delivered";
          deliveryState = "delivered";
        } else {
          deliveryStatus = sent?.code || "delivery_failed";
          if ([
            "TELEGRAM_NOT_CONFIGURED",
            "EMPTY_TELEGRAM_TEXT",
            "NOTIFICATION_CHANNEL_BLOCKED",
            "KILL_SWITCH_ACTIVE",
            "TELEGRAM_SEND_BLOCKED"
          ].includes(deliveryStatus)) {
            deliveryState = "failed";
          }
        }
      } catch {
        deliveryStatus = "delivery_exception";
      }

      const finishedAt = new Date(now()).toISOString();

      try {
        const saved = await notifications.finishNotificationDelivery({
          ownerId,
          notificationId: notif.id,
          deliveryState,
          nowIso: finishedAt
        });

        if (!saved) {
          deliveryStatus = "delivery_record_failed";
          deliveryState = "uncertain";
        }
      } catch {
        deliveryStatus = "delivery_record_failed";
        deliveryState = "uncertain";
      }

      deliveries.push({
        notification_id: notif.id,
        idempotency_key: notif.idempotency_key || null,
        channel: notif.channel,
        title: notif.title,
        status: deliveryStatus,
        delivery_state: deliveryState,
        sent_at: deliveryState === "delivered" ? finishedAt : null
      });
    }

    const deliveredCount = deliveries.filter((d) => d.delivery_state === "delivered").length;
    return {
      ok: true,
      dispatched_count: deliveries.length,
      delivered_count: deliveredCount,
      attempted_count: deliveries.length,
      deliveries
    };
  }

  // --- M3-01: Goals Management (100% deterministic, ₩0) ---
  async function createGoal({ ownerId, title, horizon = "long", reason, importance = "high", doneCriteria }) {
    const cleanTitle = String(title ?? "").trim();
    const cleanReason = String(reason ?? "").trim();
    const cleanDone = String(doneCriteria ?? "").trim();
    if (!cleanTitle || !cleanReason || !cleanDone) {
      return { ok: false, status: 400, code: "INCOMPLETE_GOAL_FIELDS", goal: null };
    }
    const goal = await goals.createGoal({
      ownerId,
      title: cleanTitle,
      horizon,
      reason: cleanReason,
      importance,
      doneCriteria: cleanDone,
      nowIso: new Date(now()).toISOString()
    });
    return { ok: true, status: 201, code: "GOAL_CREATED", goal };
  }

  async function listGoals({ ownerId, status = null }) {
    const stored = await goals.listGoals({ ownerId, status });
    if (stored.length > 0 || status !== null) {
      return { ok: true, count: stored.length, items: stored };
    }
    const fallback = calendarTasks ? await calendarTasks.listActiveGoals() : [];
    return { ok: true, count: fallback.length, items: fallback };
  }

  async function updateGoal({ ownerId, goalId, patch = {} }) {
    return goals.updateGoal({ goalId, ownerId, patch, nowIso: new Date(now()).toISOString() });
  }

  // --- M3-03: Task Prioritization, 5-Min Tiny Step Decomposition & Recovery ---
  function decomposeTask({ title, priority = "normal", blockerReason = null }) {
    const cleanTitle = String(title ?? "").trim();
    if (!cleanTitle) {
      return { ok: false, status: 400, code: "EMPTY_TASK_TITLE" };
    }
    const isLighter = Boolean(blockerReason && String(blockerReason).trim());
    const firstTinyStep = isLighter
      ? `[2분 초경량 재시작] "${cleanTitle}" 관련 화면/문서만 열고 첫 줄 제목 1개만 적어보기 (부담 0%)`
      : `[5분 첫 행동] "${cleanTitle}"을(를) 위해 필요한 파일·메모 1개만 열고 첫 항목 1줄 시작하기`;
    const steps = [
      firstTinyStep,
      `[10분 핵심 구간] "${cleanTitle}"의 가장 작은 핵심 단위 1개만 마무리하기`,
      `[3분 정리] 진행한 지점을 한 줄 체크포인트로 남기고 보상 챙기기`
    ];
    const priorityScore = priority === "high" ? 90 : priority === "low" ? 30 : 60;
    return {
      ok: true,
      status: 200,
      title: cleanTitle,
      priority,
      priority_score: priorityScore,
      first_tiny_step: firstTinyStep,
      steps,
      reward_hint: "5분 첫 행동만 끝내도 충분히 잘한 거예요! 끝나면 좋아하는 음료나 10분 휴식을 챙기세요."
    };
  }

  async function prioritizeTasks({ ownerId }) {
    const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
    const activeGoals = (await listGoals({ ownerId, status: "active" })).items;
    const rank = { high: 3, normal: 2, low: 1 };
    const sorted = [...tasks].sort((a, b) => (rank[b.priority] || 2) - (rank[a.priority] || 2));
    const topTask = sorted[0] || null;
    const breakdown = topTask ? decomposeTask({ title: topTask.title, priority: topTask.priority }) : null;
    return {
      ok: true,
      aiCalled: false,
      count: sorted.length,
      tasks: sorted,
      top_task: topTask,
      suggested_breakdown: breakdown,
      linked_goals_count: activeGoals.length
    };
  }

  async function saveRecoveryCheckpoint({
    ownerId,
    title,
    lastCheckpoint,
    priority = "normal",
    rewardHint = ""
  }) {
    const cleanTitle = String(title ?? "").trim();
    const cleanCheckpoint = String(lastCheckpoint ?? "").trim();
    if (!cleanTitle || !cleanCheckpoint) {
      return { ok: false, status: 400, code: "INCOMPLETE_RECOVERY_FIELDS", task: null };
    }
    const decomposed = decomposeTask({ title: cleanTitle, priority });
    const saved = await recovery.saveRecoveryTask({
      ownerId,
      title: cleanTitle,
      priorityScore: decomposed.priority_score,
      lastCheckpoint: cleanCheckpoint,
      firstTinyStep: decomposed.first_tiny_step,
      steps: decomposed.steps,
      rewardHint: rewardHint || decomposed.reward_hint,
      nowIso: new Date(now()).toISOString()
    });
    return { ok: true, status: 201, code: "RECOVERY_SAVED", task: saved };
  }

  async function recordRecoveryOutcome({ ownerId, recoveryId, outcome, abortReason = "" }) {
    const nowIso = new Date(now()).toISOString();
    if (outcome === "completed") {
      const updated = await recovery.updateRecoveryTask({
        recoveryId,
        ownerId,
        patch: { status: "completed" },
        nowIso
      });
      return {
        ...updated,
        encouragement: updated.ok ? "해냈어요! 작은 첫 행동을 끝낸 것만으로도 큰 진전입니다." : null
      };
    }
    if (outcome === "incomplete" || outcome === "aborted") {
      const existingList = await recovery.listRecoveryTasks({ ownerId });
      const target = existingList.find((t) => t.id === recoveryId);
      const lighter = target
        ? decomposeTask({ title: target.title, blockerReason: abortReason || "에너지 부족" }).first_tiny_step
        : "[2분 초경량 재시작] 부담 없이 문서만 열어두고 1줄만 확인하기";
      const updated = await recovery.updateRecoveryTask({
        recoveryId,
        ownerId,
        patch: {
          status: "paused",
          first_tiny_step: lighter,
          abort_reason: abortReason || "지금은 잠시 쉬어감"
        },
        nowIso
      });
      return {
        ...updated,
        encouragement: updated.ok
          ? "괜찮아요! 비난 없이 이유만 기록했고, 다음엔 더 가벼운 2분 첫 행동으로 준비해 두었습니다."
          : null
      };
    }
    return { ok: false, status: 400, code: "INVALID_RECOVERY_OUTCOME", task: null };
  }

  // --- M3-02: Date-Aware Daily Briefing (Schedule + Priority Tasks + Goals + Recovery) ---
  async function buildDailyBriefing({ ownerId, dateKst = toKstDate(now()) } = {}) {
    const todayKst = toKstDate(now());
    let events = [];
    let workspaceDegraded = false;
    let workspaceError = null;
    if (calendarTasks) {
      try {
        if (dateKst === todayKst) {
          const allToday = await calendarTasks.listTodayEvents();
          events = allToday.filter((e) => e.dateKst === "today" || e.dateKst === todayKst);
        } else if (typeof calendarTasks.listEventsByDate === "function") {
          events = await calendarTasks.listEventsByDate(dateKst);
        }
      } catch (err) {
        workspaceDegraded = true;
        workspaceError = err?.code || "GOOGLE_CALENDAR_UNAVAILABLE";
      }
    }
    let prioritized = { items: [], top_task: null };
    try {
      prioritized = await prioritizeTasks({ ownerId });
    } catch (err) {
      workspaceDegraded = true;
      workspaceError = workspaceError || err?.code || "GOOGLE_TASKS_UNAVAILABLE";
    }
    const activeGoals = (await listGoals({ ownerId, status: "active" })).items;
    const recentMemos = ownerId ? await memoStore.searchMemos({ ownerId, query: "", limit: 3 }) : [];
    const pendingApprovals = ownerId ? (await listApprovalCards({ ownerId, status: "pending" })).items : [];
    const recoveryCard = await getRecoveryCard({ ownerId });
    const focusEvent = events.find((e) => e.isFocus) || events[0] || null;
    const topGoal = activeGoals[0] || null;

    const headline = focusEvent
      ? `${dateKst} 핵심 일정은 "${focusEvent.summary}" (${focusEvent.start}~${focusEvent.end})입니다.${topGoal ? ` 본질 목표: "${topGoal.title}"` : ""}`
      : `${dateKst} 고정 일정이 여유롭습니다.${prioritized.top_task ? ` 가장 중요한 1가지: "${prioritized.top_task.title}"` : " 가장 가벼운 5분 첫 행동부터 시작해 보세요."}`;

    return {
      ok: true,
      mode: "deterministic_zero_cost",
      workspace_degraded: workspaceDegraded,
      workspace_error: workspaceError,
      aiCalled: false,
      date_kst: dateKst,
      headline,
      focus_event: focusEvent,
      events,
      tasks: prioritized.tasks,
      top_task: prioritized.top_task,
      goals: activeGoals,
      paused_recovery: recoveryCard.paused_task,
      recent_memos: recentMemos,
      pending_approvals_count: pendingApprovals.length
    };
  }

  async function getRecoveryCard({ ownerId = null } = {}) {
    if (ownerId) {
      const pausedList = await recovery.listRecoveryTasks({ ownerId, status: "paused" });
      if (pausedList.length > 0) {
        const top = pausedList[0];
        return {
          ok: true,
          aiCalled: false,
          paused_task: top,
          message: `지금 부담 없이 다시 시작할 1가지: ${top.first_tiny_step}`
        };
      }
    }
    const paused = calendarTasks ? await calendarTasks.getPausedTask() : null;
    if (!paused) {
      return {
        ok: true,
        aiCalled: false,
        paused_task: null,
        message: "중단된 업무가 없습니다. 오늘 브리핑에서 가벼운 항목 1개를 선택해 보세요."
      };
    }
    return {
      ok: true,
      aiCalled: false,
      paused_task: paused,
      message: `지금 부담 없이 다시 시작할 1가지: ${paused.firstTinyStep}`
    };
  }

  /**
   * Safe Memory Core retrieval wrapper with access-level control & failure fallback (M2-05, M2-07).
   */
  async function searchMemory({
    query,
    maxItems = 5,
    categories = null,
    maxSensitivity = "personal",
    targetSurface = "local_owner"
  } = {}) {
    if (!memoryCore) {
      return {
        ok: false,
        code: "MEMORY_CORE_UNAVAILABLE",
        degraded: true,
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        }
      };
    }
    try {
      const res = await memoryCore.retrieveContext({
        query,
        maxItems,
        categories,
        maxSensitivity,
        targetSurface
      });

      // H-2: Validate adapter shape strictly & allowlist returned properties (no raw spread leakage)
      if (!res || typeof res !== "object") {
        return {
          ok: false,
          code: "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: maxSensitivity,
            target_surface: targetSurface,
            denied_by_access_level_count: 0
          }
        };
      }

      if (res.ok === false) {
        return {
          ok: false,
          code: typeof res.code === "string" && res.code ? res.code : "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: res.access_control?.max_sensitivity ?? maxSensitivity,
            target_surface: res.access_control?.target_surface ?? targetSurface,
            denied_by_access_level_count: Number(res.access_control?.denied_by_access_level_count || 0)
          }
        };
      }

      if (!Array.isArray(res.verified_items) || !Array.isArray(res.needs_confirmation_items)) {
        return {
          ok: false,
          code: "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: maxSensitivity,
            target_surface: targetSurface,
            denied_by_access_level_count: 0
          }
        };
      }

      return {
        ok: true,
        code: typeof res.code === "string" ? res.code : "OK",
        degraded: false,
        mode: typeof res.mode === "string" ? res.mode : "rule_based_zero_cost",
        verified_items: res.verified_items,
        needs_confirmation_items: res.needs_confirmation_items,
        access_control: res.access_control || {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        },
        budget: res.budget || null,
        untrusted_data_fence: res.untrusted_data_fence || null
      };
    } catch {
      // M2-07: Memory search failure must fail safely without leaking raw errors or unverified data.
      return {
        ok: false,
        code: "MEMORY_SEARCH_FAILED_FALLBACK",
        degraded: true,
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        }
      };
    }
  }

  async function submitMemoryCandidate(input, opts = {}) {
    if (!memoryCore || typeof memoryCore.createCandidate !== "function") {
      return { ok: false, code: "MEMORY_CORE_UNAVAILABLE", candidate: null };
    }
    try {
      const res = await memoryCore.createCandidate(input, opts);
      if (!res || typeof res !== "object") {
        return { ok: false, code: "MEMORY_CANDIDATE_FAILED_FALLBACK", candidate: null };
      }
      return {
        ok: Boolean(res.ok),
        deduplicated: Boolean(res.deduplicated),
        code: typeof res.code === "string" ? res.code : res.ok ? "CANDIDATE_CREATED" : "MEMORY_CANDIDATE_FAILED_FALLBACK",
        message: typeof res.message === "string" ? res.message : undefined,
        candidate: res.candidate ?? null
      };
    } catch {
      return { ok: false, code: "MEMORY_CANDIDATE_FAILED_FALLBACK", candidate: null };
    }
  }

  async function handleChatTurn({
    ownerId,
    message,
    channel = "web",
    allowAi = false,
    aiProvider = "deterministic",
    recentMessages = [],
    maxSensitivity = "personal",
    overrideContextSummary = null,
    overrideApprovedItems = null,
    memoryDegradedOverride = false,
    memoryFallbackCodeOverride = null
  }) {
    const pendingApprovals = ownerId ? (await listApprovalCards({ ownerId, status: "pending" })).items : [];
    const classified = classifyNaturalIntent(message, {
      recentMessages,
      pendingApprovals,
      nowMs: now()
    });
    const { intent, payload } = classified;

    if (intent === "empty") {
      return {
        ok: false,
        code: "EMPTY_MESSAGE",
        intent,
        reply: "메시지 내용을 입력해 주세요.",
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-02: Approval confirmation / rejection via chat or Telegram callback
    if (intent === "approval_confirm") {
      const approved = await approveCard({ ownerId, approvalId: classified.approvalId });
      return {
        ok: approved.ok,
        code: approved.code,
        intent,
        reply: approved.ok
          ? `[승인 반영 완료 · AI 미호출] 요청(${classified.approvalId})이 안전하게 등록되었습니다.`
          : `[승인 처리 불가] ${approved.code}`,
        data: approved,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "approval_reject") {
      const rejected = await rejectCard({ ownerId, approvalId: classified.approvalId });
      return {
        ok: rejected.ok,
        code: rejected.code,
        intent,
        reply: rejected.ok
          ? `[승인 취소 완료 · AI 미호출] 요청(${classified.approvalId})이 취소되어 등록되지 않았습니다.`
          : `[취소 처리 불가] ${rejected.code}`,
        data: rejected,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-02: Natural schedule/task creation creates a 1-time approval card (NEVER auto-writes!)
    if (intent === "schedule_create_candidate") {
      const card = await createApprovalCard({
        ownerId,
        actionType: "calendar_create",
        payload: classified.extracted
      });
      const appr = card.approval;
      return {
        ok: card.ok,
        code: card.code,
        intent,
        reply: card.ok
          ? `[일정 등록 승인 대기 카드 생성 · AI 미호출]\n- 내용: ${appr.payload.summary}\n- 일시: ${appr.payload.dateKst} ${appr.payload.start}~${appr.payload.end}\n- 승인 ID: ${appr.id} (10분 만료 · "승인" 또는 "취소"로 확정)`
          : `[일정 승인 카드 생성 실패] ${card.code}`,
        data: { approval: appr, deduplicated: card.deduplicated },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_create_candidate") {
      const card = await createApprovalCard({
        ownerId,
        actionType: "task_create",
        payload: classified.extracted
      });
      const appr = card.approval;
      return {
        ok: card.ok,
        code: card.code,
        intent,
        reply: card.ok
          ? `[할 일 등록 승인 대기 카드 생성 · AI 미호출]\n- 내용: ${appr.payload.title}\n- 마감: ${appr.payload.dueDate} (${appr.payload.priority})\n- 승인 ID: ${appr.id} (10분 만료 · "승인" 또는 "취소"로 확정)`
          : `[할 일 승인 카드 생성 실패] ${card.code}`,
        data: { approval: appr, deduplicated: card.deduplicated },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-04: Notifications via chat
    if (intent === "notification_create") {
      const scheduled = await scheduleNotification({
        ownerId,
        title: classified.extracted.title,
        body: classified.extracted.body,
        scheduledAtIso: classified.extracted.scheduledAtIso,
        channel: channel === "telegram" ? "telegram" : "telegram"
      });
      return {
        ok: scheduled.ok,
        code: scheduled.code,
        intent,
        reply: scheduled.ok
          ? `[알림 예약 완료 · AI 미호출] "${scheduled.notification.title}" (${classified.extracted.delayMinutes}분 뒤, ID: ${scheduled.notification.id})`
          : `[알림 예약 실패] ${scheduled.code}`,
        data: scheduled,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_list") {
      const list = await listNotifications({ ownerId });
      const lines =
        list.items.map((n) => `- [${n.status}] ${n.title} (${n.scheduled_at}, ID: ${n.id})`).join("\n") ||
        "- 예약된 알림이 없습니다.";
      return {
        ok: true,
        code: "NOTIFICATION_LIST_OK",
        intent,
        reply: `[알림 목록 ${list.count}건 · AI 미호출]\n${lines}`,
        data: list,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_cancel") {
      let targetId = classified.notificationId;
      if (!targetId) {
        const open = (await listNotifications({ ownerId, status: "active" })).items.filter(
          (n) => (n.delivery_state ?? "pending") === "pending"
        );
        targetId = open[0]?.id || null;
      }
      if (!targetId) {
        return {
          ok: false,
          code: "NOTIFICATION_NOT_FOUND",
          intent,
          reply: "취소할 예약 알림이 없습니다.",
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: false
        };
      }
      const res = await cancelNotification({ ownerId, notificationId: targetId });
      return {
        ok: res.ok,
        code: res.code,
        intent,
        reply: res.ok ? `[알림 해제 완료 · AI 미호출] (${targetId})` : `[알림 해제 실패] ${res.code}`,
        data: res,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_snooze") {
      let targetId = classified.notificationId;
      if (!targetId) {
        const open = (await listNotifications({ ownerId, status: "active" })).items.filter(
          (n) => (n.delivery_state ?? "pending") === "pending"
        );
        targetId = open[0]?.id || null;
      }
      if (!targetId) {
        return {
          ok: false,
          code: "NOTIFICATION_NOT_FOUND",
          intent,
          reply: "연기할 알림이 없습니다.",
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: false
        };
      }
      const res = await snoozeNotification({ ownerId, notificationId: targetId, minutes: classified.minutes });
      return {
        ok: res.ok,
        code: res.code,
        intent,
        reply: res.ok
          ? `[알림 ${classified.minutes}분 연기 완료 · AI 미호출] (${targetId})`
          : `[알림 연기 실패] ${res.code}`,
        data: res,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-03: Quick Capture Memos & Ideas
    if (intent === "memo_save" || intent === "idea_save") {
      const saved = await saveMemo({
        ownerId,
        content: payload,
        kind: intent === "idea_save" ? "idea" : "memo",
        tags: classified.tags || [],
        sourceChannel: channel
      });
      return {
        ok: saved.ok,
        code: saved.code,
        intent,
        reply: saved.ok
          ? `[${intent === "idea_save" ? "아이디어" : "메모"} 저장 완료 · AI 미호출] ${saved.memo.content}`
          : "저장할 내용을 입력해 주세요.",
        data: saved.memo,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memo_search") {
      const found = await searchMemos({ ownerId, query: payload });
      const lines =
        found.count > 0
          ? found.items.map((m, idx) => `${idx + 1}. [${m.kind}] ${m.content}`).join("\n")
          : `"${payload}"와 일치하는 저장 메모가 없습니다.`;
      return {
        ok: true,
        code: "MEMO_SEARCH_OK",
        intent,
        reply: `[메모 검색 결과 ${found.count}건 · AI 미호출]\n${lines}`,
        data: found,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "briefing") {
      const briefing = await buildDailyBriefing({
        ownerId,
        dateKst: classified.dateKst || toKstDate(now())
      });
      const eventLines = briefing.events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 일정 없음";
      const taskLines = briefing.tasks.map((t) => `- [${t.priority}] ${t.title}`).join("\n") || "- 할 일 없음";
      const goalLines =
        briefing.goals.map((g) => `- ${g.title} (이유: ${g.reason})`).join("\n") || "- 등록된 활성 목표 없음";
      return {
        ok: true,
        code: "BRIEFING_OK",
        intent,
        reply: `[아침 브리핑 · ${briefing.date_kst} · AI 미호출]\n${briefing.headline}\n\n[일정]\n${eventLines}\n\n[핵심 할 일]\n${taskLines}\n\n[활성 목표]\n${goalLines}`,
        data: briefing,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "goal_create") {
      const parts = payload.split("|").map((s) => s.trim());
      const created = await createGoal({
        ownerId,
        title: parts[0] || "",
        reason: parts[1] || "일상 실행력 향상",
        importance: parts[2] || "high",
        doneCriteria: parts[3] || "핵심 마일스톤 완료 확인"
      });
      return {
        ok: created.ok,
        code: created.code,
        intent,
        reply: created.ok
          ? `[목표 등록 완료 · AI 미호출] "${created.goal.title}" (이유: ${created.goal.reason}, 완료 기준: ${created.goal.done_criteria})`
          : `[목표 등록 실패] ${created.code}`,
        data: created.goal,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "goal_list") {
      const list = await listGoals({ ownerId, status: "active" });
      const lines =
        list.items
          .map((g, idx) => `${idx + 1}. [${g.importance}] ${g.title}\n   · 시작 이유: ${g.reason}\n   · 완료 기준: ${g.done_criteria || g.doneCriteria}`)
          .join("\n") || "- 활성 목표가 없습니다.";
      return {
        ok: true,
        code: "GOAL_LIST_OK",
        intent,
        reply: `[활성 목표 ${list.count}건 · AI 미호출]\n${lines}`,
        data: list,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_decompose") {
      const dec = decomposeTask({ title: payload });
      return {
        ok: dec.ok,
        code: dec.ok ? "TASK_DECOMPOSED" : dec.code,
        intent,
        reply: dec.ok
          ? `[5분 작은 행동 분해 · AI 미호출]\n1. ${dec.steps[0]}\n2. ${dec.steps[1]}\n3. ${dec.steps[2]}\n💡 ${dec.reward_hint}`
          : "분해할 업무 제목을 입력해 주세요.",
        data: dec,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_prioritize") {
      const pri = await prioritizeTasks({ ownerId });
      const lines = pri.tasks.map((t, i) => `${i + 1}. [${t.priority}] ${t.title}`).join("\n") || "- 열린 할 일 없음";
      return {
        ok: true,
        code: "TASK_PRIORITIZED",
        intent,
        reply: `[우선순위 정렬 · AI 미호출]\n${lines}${pri.suggested_breakdown ? `\n\n▶ 지금 5분 첫 행동: ${pri.suggested_breakdown.first_tiny_step}` : ""}`,
        data: pri,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "recovery_pause") {
      const parts = payload.split("|").map((s) => s.trim());
      const saved = await saveRecoveryCheckpoint({
        ownerId,
        title: parts[0] || "",
        lastCheckpoint: parts[1] || "잠시 중단됨"
      });
      return {
        ok: saved.ok,
        code: saved.code,
        intent,
        reply: saved.ok
          ? `[중단 지점 보존 완료 · AI 미호출] "${saved.task.title}" (${saved.task.last_checkpoint})\n다음 복귀 첫 행동: ${saved.task.first_tiny_step}`
          : `[중단 지점 저장 실패] ${saved.code}`,
        data: saved.task,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "schedule_list") {
      const events = calendarTasks ? await calendarTasks.listTodayEvents() : [];
      const lines = events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 오늘 일정 없음";
      return {
        ok: true,
        code: "SCHEDULE_LIST_OK",
        intent,
        reply: `[오늘 일정 ${events.length}건 · AI 미호출]\n${lines}`,
        data: { events },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_list") {
      const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
      const lines = tasks.map((t) => `- [${t.priority}] ${t.title}`).join("\n") || "- 열린 할 일 없음";
      return {
        ok: true,
        code: "TASK_LIST_OK",
        intent,
        reply: `[할 일 ${tasks.length}건 · AI 미호출]\n${lines}`,
        data: { tasks },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memory_search") {
      const mem = await searchMemory({ query: payload, maxSensitivity, targetSurface: "local_owner" });
      if (!mem.ok) {
        return {
          ok: true,
          code: "MEMORY_SEARCH_FALLBACK",
          fallbackCode: mem.code,
          intent,
          reply: `[기억 검색 안전 폴백 · ${mem.code}] 현재 조건에서 기억을 조회하지 못했습니다. 다른 기능(일정·할 일·메모)은 정상 사용 가능합니다.`,
          data: mem,
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: true
        };
      }
      const verifiedLines =
        mem.verified_items.length > 0
          ? formatMemoriesByCategory(mem.verified_items)
          : "승인된 일치 기억이 없습니다.";
      return {
        ok: true,
        code: "MEMORY_SEARCH_OK",
        intent,
        reply: `[승인 기억 검색 ${mem.verified_items.length}건 · 재확인 필요 ${mem.needs_confirmation_items.length}건 · AI 미호출]\n${verifiedLines}`,
        data: mem,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memory_candidate_create") {
      const parts = payload.split("|").map((s) => s.trim());
      const candidateInput =
        parts.length >= 4
          ? { category: parts[0], subject: parts[1], attribute: parts[2], value: parts.slice(3).join(" | ") }
          : { category: inferMemoryCategory(payload), subject: "self", attribute: "chat_note", value: payload };

      const created = await submitMemoryCandidate(candidateInput);
      return {
        ok: created.ok,
        code: created.code,
        intent,
        reply: created.ok
          ? `[기억 후보 검토 대기 등록 완료 · AI 미호출] 상태: pending (${created.candidate.candidate_id})`
          : `[기억 후보 등록 차단] ${created.code}: ${created.message}`,
        data: created.candidate,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "recovery_hint") {
      const card = await getRecoveryCard({ ownerId });
      return {
        ok: true,
        code: "RECOVERY_OK",
        intent,
        reply: `[재시작 가이드 · AI 미호출]\n${card.message}`,
        data: card,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // --- General conversation turn ---
    // M2-06: Auto-extract memory candidates from natural text -> CANDIDATES(pending) only!
    const extractedCandidates = [];
    const candidateSpecs = extractMemoryCandidatesFromText(payload);
    for (const spec of candidateSpecs) {
      const res = await submitMemoryCandidate(spec);
      if (res.ok && res.candidate) {
        extractedCandidates.push(res.candidate);
      }
    }

    // M2-05 + M2-07: Approved-only memory personalization (strictly excludes pending & revoked, honors access level & fails safely)
    const isExternalProvider =
      allowAi &&
      aiProvider !== "deterministic" &&
      aiProvider !== "local_ollama";

    let personalizationRes;
    let approvedContextItems;
    let contextSummary;

    if (overrideContextSummary !== null) {
      personalizationRes = {
        ok: !memoryDegradedOverride,
        degraded: Boolean(memoryDegradedOverride),
        code: memoryFallbackCodeOverride || "OK",
        verified_items: Array.isArray(overrideApprovedItems) ? overrideApprovedItems : []
      };
      approvedContextItems = personalizationRes.verified_items;
      contextSummary = String(overrideContextSummary);
    } else {
      personalizationRes = memoryCore
        ? await searchMemory({
            query: payload,
            maxItems: 6,
            maxSensitivity: isExternalProvider ? "non_sensitive" : maxSensitivity,
            targetSurface: isExternalProvider ? "external_ai" : "local_owner"
          })
        : { ok: true, degraded: false, verified_items: [], needs_confirmation_items: [] };

      approvedContextItems = personalizationRes.ok ? personalizationRes.verified_items : [];
      contextSummary = formatMemoriesByCategory(approvedContextItems);
    }

    const candidateNotice =
      extractedCandidates.length > 0
        ? `\n[기억 후보 ${extractedCandidates.length}건 검토 대기함(pending) 저장 · 승인 전까지 개인화에 미사용]`
        : "";

    const memoryFallbackNotice = personalizationRes.degraded
      ? `\n[기억 검색 폴백: ${personalizationRes.code || "MEMORY_UNAVAILABLE"}]`
      : "";

    // General conversation with optional AI adapter + guaranteed fail-closed fallback
    if (allowAi && aiRouter && typeof aiRouter.generate === "function") {
      try {
        const aiRes = await aiRouter.generate({
          provider: aiProvider,
          prompt: payload,
          contextSummary,
          recentMessages,
          kind: "chat"
        });
        if (aiRes.ok && aiRes.text) {
          return {
            ok: true,
            code: "OK",
            intent,
            reply: `${aiRes.text}${candidateNotice}${memoryFallbackNotice}`,
            aiCalled: Boolean(aiRes.modelCalled),
            aiProvider: aiRes.provider,
            aiModel: aiRes.model || null,
            degraded: Boolean(personalizationRes.degraded),
            fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
            data: {
              approved_memory_used: approvedContextItems,
              extracted_candidates: extractedCandidates,
              memory_degraded: Boolean(personalizationRes.degraded),
              usage: aiRes.usage || null
            }
          };
        }
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: aiRes.code || "AI_UNAVAILABLE",
          intent,
          reply: `[안전 폴백 · ${aiRes.code || "AI_UNAVAILABLE"}] AI 호출 없이 입력을 보존했습니다. 조회·저장은 /브리핑, /일정, /할일, /메모, /기억 명령으로 즉시 사용할 수 있습니다.${candidateNotice}`,
          aiCalled: Boolean(aiRes.modelCalled),
          aiProvider: "deterministic_fallback",
          degraded: true,
          data: {
            approved_memory_used: approvedContextItems,
            extracted_candidates: extractedCandidates,
            memory_degraded: Boolean(personalizationRes.degraded)
          }
        };
      } catch (err) {
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: err?.code || "AI_EXCEPTION",
          intent,
          reply: `[안전 폴백 · AI_EXCEPTION] AI 오류가 발생했지만 핵심 데이터 조회·저장은 정상 동작합니다.${candidateNotice}`,
          aiCalled: false,
          aiProvider: "deterministic_fallback",
          degraded: true,
          data: {
            approved_memory_used: approvedContextItems,
            extracted_candidates: extractedCandidates,
            memory_degraded: Boolean(personalizationRes.degraded)
          }
        };
      }
    }

    const personalizedBlock = contextSummary ? `\n[승인 기억 참고]\n${contextSummary}` : "";
    return {
      ok: true,
      code: personalizationRes.degraded ? "MEMORY_SEARCH_FALLBACK" : "DETERMINISTIC_OK",
      fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
      intent,
      reply: `[결정적 처리 · ₩0] "${payload}" 메시지를 세션에 기록했습니다.${personalizedBlock}${candidateNotice}${memoryFallbackNotice}`,
      aiCalled: false,
      aiProvider: "deterministic",
      degraded: Boolean(personalizationRes.degraded),
      data: {
        approved_memory_used: approvedContextItems,
        extracted_candidates: extractedCandidates,
        memory_degraded: Boolean(personalizationRes.degraded)
      }
    };
  }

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
