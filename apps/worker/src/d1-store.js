/**
 * SONSEO OS — Cloudflare D1 Operational State Store (M1-01 + M2-01..M2-04)
 *
 * Uses real Cloudflare D1 SQL queries when `env.DB` is bound (local wrangler dev / production),
 * and provides a contract-identical in-memory store for isolated unit tests.
 * All D1 queries are 100% parameterized.
 */

import { sha256Hex } from "@sonseo/google-bridge";
import { included, orderKey } from "./owner-export.js";

function memoryRows(collection, ownerId) {
  const rows = [...(collection?.values() ?? [])].filter(row => row.owner_id === ownerId);
  return rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (value && typeof value === "object") return [key + "_json", JSON.stringify(value)];
    return [key, typeof value === "boolean" ? Number(value) : value];
  })));
}

function memoFromRow(row) {
  return {
    id: row.id,
    owner_id: row.owner_id,
    kind: row.kind,
    content: row.content,
    tags: safeParseJson(row.tags_json || "[]", []),
    source_channel: row.source_channel,
    created_at: row.created_at,
    updated_at: row.updated_at ?? row.created_at,
    title: row.title ?? null,
    board_x: row.board_x ?? null,
    board_y: row.board_y ?? null,
    color: row.color ?? null,
    links: safeParseJson(row.links_json || "[]", [])
  };
}

// The title joins only when there is one, so keys used before titles existed still match.
async function memoFingerprint({ kind, content, tags, sourceChannel, title }) {
  return sha256Hex(JSON.stringify([kind, content, tags, sourceChannel, ...(title ? [title] : [])]));
}

function memoReplay(memo, originalHash, hash) {
  if (originalHash !== hash) return { ok: false, status: 409, code: "MEMO_KEY_CONFLICT" };
  return { ok: true, status: 200, code: "MEMO_REPLAYED", memo };
}

function memoEditError(row, ownerId, expectedUpdatedAt) {
  if (!row || row.deleted_at) return { ok: false, status: 404, code: "MEMO_NOT_FOUND" };
  if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "MEMO_FORBIDDEN" };
  if ((row.updated_at ?? row.created_at) !== expectedUpdatedAt) return versionConflict();
}

function makeMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso,
  title = null, x = null, y = null, color = null }) {
  return {
    id: generateId("memo"), owner_id: ownerId, kind, content: String(content),
    tags: Array.isArray(tags) ? tags.map(String) : [], source_channel: sourceChannel,
    created_at: nowIso, updated_at: nowIso,
    title: title || null, board_x: x, board_y: y, color, links: []
  };
}

const MEMO_LIMIT = 1000;
const linkText = (title) => `[[${title}]]`;
// Only the fields that were sent change.
function memoChange(row, { content = row.content, title = row.title ?? null, links }) {
  return { content, title, links_json: links ? JSON.stringify(links) : row.links_json ?? null };
}

// Keep the comparison token distinct even under a fixed or low-resolution clock.
function nextTimestamp(previous, nowIso) {
  return new Date(Math.max(Date.parse(nowIso), Date.parse(previous) + 1)).toISOString();
}

function versionConflict() {
  return { ok: false, status: 409, code: "VERSION_CONFLICT" };
}

function mapNowEventRow(row) {
  return {
    id: row.id,
    owner_id: row.owner_id,
    day_kst: row.day_kst,
    kind: row.kind,
    task_id: row.task_id ?? null,
    title: row.title ?? "",
    minutes: Number(row.minutes ?? 0),
    counts_today: Number(row.counts_today ?? 0),
    left_count: row.left_count === null || row.left_count === undefined ? null : Number(row.left_count),
    reason: row.reason ?? "",
    created_at: row.created_at,
    undone_at: row.undone_at ?? null
  };
}

function sameNowEvent(existing, incoming) {
  return (
    existing.kind === incoming.kind &&
    (existing.task_id ?? null) === (incoming.task_id ?? null) &&
    (existing.title ?? "") === (incoming.title ?? "") &&
    Number(existing.minutes ?? 0) === Number(incoming.minutes ?? 0) &&
    Number(existing.counts_today ?? 0) === Number(incoming.counts_today ?? 0) &&
    (existing.left_count ?? null) === (incoming.left_count ?? null) &&
    (existing.reason ?? "") === (incoming.reason ?? "")
  );
}

function aggregateNowDays(rows) {
  const byDay = new Map();
  for (const row of rows) {
    let entry = byDay.get(row.day_kst);
    if (!entry) {
      entry = { day: row.day_kst, done: 0, left: null };
      byDay.set(row.day_kst, entry);
    }
    if (row.kind === "done" && Number(row.counts_today) === 1) entry.done += 1;
    if (row.left_count !== null && row.left_count !== undefined) entry.left = Number(row.left_count);
  }
  return [...byDay.values()];
}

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
  const memoRequests = new Map();
  const approvals = new Map();
  const approvalByIdem = new Map();
  const notifications = new Map();
  const notificationByIdem = new Map();
  const telegramUpdates = new Set();
  const goals = new Map();
  const recoveryTasks = new Map();
  const nowStates = new Map();
  const nowEvents = new Map();
  const nowEventOrder = [];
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
      const metadata = new Map();
      for (const [ownerKey, { id, hash }] of memoRequests) {
        const [owner, key] = JSON.parse(ownerKey);
        if (owner === ownerId) metadata.set(id, { idempotency_key: key, request_hash: hash });
      }
      const owned = collection => memoryRows(collection, ownerId);
      return {
        sessions: owned(sessions),
        messages: messages.filter(m => sessions.get(m.session_id)?.owner_id === ownerId).map(m => ({ ...m })),
        goals: owned(goals),
        memos: memos.filter((m) => m.owner_id === ownerId).map((m) => ({
          id: m.id,
          owner_id: m.owner_id,
          kind: m.kind,
          content: m.content,
          tags_json: JSON.stringify(Array.isArray(m.tags) ? m.tags : []),
          source_channel: m.source_channel,
          created_at: m.created_at,
          updated_at: m.updated_at ?? m.created_at,
          idempotency_key: null,
          request_hash: null,
          title: m.title ?? null,
          board_x: m.board_x ?? null,
          board_y: m.board_y ?? null,
          color: m.color ?? null,
          links_json: m.links?.length ? JSON.stringify(m.links) : null,
          deleted_at: m.deleted_at ?? null,
          ...metadata.get(m.id)
        })),
        recovery_tasks: owned(recoveryTasks),
        recovery_sessions: owned(this._recoverySessions),
        timer_sessions: owned(this._timerSessions),
        shared_profiles: owned(this._sharedProfiles),
        context_packages: owned(this._contextPackages),
        notifications: owned(notifications),
        proactive_prefs: owned(this._proactivePrefs),
        daily_cycles: owned(this._dailyCycles),
        daily_core_tasks: owned(this._dailyCoreTasks),
        daily_reviews: owned(this._dailyReviews),
        proactive_events: owned(this._proactiveEvents),
        proactive_candidates: owned(this._proactiveCandidates),
        now_state: [...nowStates.values()]
          .filter((row) => row.owner_id === ownerId)
          .sort((a, b) => a.owner_id.localeCompare(b.owner_id))
          .map((row) => ({
            owner_id: row.owner_id,
            data_json: row.data_json,
            version: row.version,
            updated_at: row.updated_at
          })),
        now_events: [...nowEvents.values()]
          .filter((row) => row.owner_id === ownerId)
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(mapNowEventRow)
      };
    },

    async saveMemo(input) {
      const memo = makeMemo(input);
      memos.unshift(memo);
      return structuredClone(memo);
    },

    async saveMemoOnce(input, key) {
      const ownerKey = JSON.stringify([input.ownerId, key]);
      const hash = await memoFingerprint(input);
      const prior = memoRequests.get(ownerKey);
      if (prior) {
        const memo = memos.find(item => item.id === prior.id && item.owner_id === input.ownerId);
        return memoReplay(structuredClone(memo), prior.hash, hash);
      }
      // No await between the key check and both writes.
      const memo = makeMemo(input);
      memos.unshift(memo);
      memoRequests.set(ownerKey, { id: memo.id, hash });
      return { ok: true, status: 201, code: "MEMO_SAVED", memo: structuredClone(memo) };
    },

    async updateMemo({ ownerId, memoId, expectedUpdatedAt, relinkFrom, relinkTo, nowIso, ...fields }) {
      const memo = memos.find(item => item.id === memoId);
      const error = memoEditError(memo, ownerId, expectedUpdatedAt);
      if (error) return error;
      const next = memoChange(memo, fields);
      memo.content = next.content;
      memo.title = next.title;
      if (fields.links) memo.links = [...fields.links];
      memo.updated_at = nextTimestamp(expectedUpdatedAt, nowIso);
      const name = memo.title || relinkTo;
      if (relinkFrom && name) {
        for (const other of memos) {
          if (other.owner_id !== ownerId || other.id === memoId || other.deleted_at) continue;
          if (!other.content.includes(linkText(relinkFrom))) continue;
          other.content = other.content.replaceAll(linkText(relinkFrom), () => linkText(name));
          other.updated_at = nextTimestamp(other.updated_at, nowIso);
        }
      }
      return { ok: true, memo: memoFromRow({ ...memo, links_json: JSON.stringify(memo.links ?? []), tags_json: JSON.stringify(memo.tags) }) };
    },

    async placeMemos({ ownerId, items, onlyEmpty }) {
      for (const { id, x, y, color } of items) {
        const memo = memos.find((m) => m.id === id && m.owner_id === ownerId && !m.deleted_at);
        if (!memo || (onlyEmpty && memo.board_x != null)) continue;
        Object.assign(memo, { board_x: x, board_y: y, color: memo.color ?? color ?? null });
      }
    },

    async paintMemo({ ownerId, memoId, color }) {
      const memo = memos.find((m) => m.id === memoId && m.owner_id === ownerId && !m.deleted_at);
      if (memo) memo.color = color;
      return !!memo;
    },

    async setMemoDeleted({ ownerId, memoId, deletedAt }) {
      const memo = memos.find((m) => m.id === memoId && m.owner_id === ownerId);
      if (!memo) return false;
      memo.deleted_at = deletedAt;
      return true;
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim().toLowerCase();
      return memos
        .filter((m) => m.owner_id === ownerId && !m.deleted_at)
        .filter((m) => !q || [m.title ?? "", m.content, ...m.tags].some((t) => t.toLowerCase().includes(q)))
        .slice(0, limit)
        .map(({ deleted_at, ...m }) => structuredClone(m));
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

    async recordApprovalExecution({ approvalId, ownerId, execution }) {
      const item = approvals.get(approvalId);
      if (item?.owner_id === ownerId) item.payload.execution = structuredClone(execution);
    },

    async reopenApproval({ approvalId, ownerId, status, resolvedAt, expiresAtIso }) {
      const item = approvals.get(approvalId);
      if (item?.owner_id !== ownerId || item.status !== status || item.resolved_at !== resolvedAt) return false;
      delete item.payload.execution;
      Object.assign(item, { status: "pending", expires_at: expiresAtIso, resolved_at: null });
      return true;
    },

    async listCandidateApprovals({ ownerId }) {
      return [...(this._proactiveCandidates || new Map()).values()]
        .filter((c) => c.owner_id === ownerId && approvals.has(c.approved_approval_id))
        .map((c) => structuredClone(approvals.get(c.approved_approval_id)));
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

    async readAiQuota({ kstDay, kstMonth }) {
      return {
        used: this._dailyQuota?.get(kstDay) ?? 0,
        monthlySpentUsd: (this._monthlyQuota?.get(kstMonth) ?? 0) / 1_000_000
      };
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

    async getProactivePrefs({ ownerId }) {
      const stored = this._proactivePrefs?.get(ownerId);
      if (stored) return structuredClone(stored);
      return {
        owner_id: ownerId,
        morning_time_kst: "06:30",
        evening_time_kst: "21:30",
        dnd_start_kst: "22:30",
        dnd_end_kst: "06:30",
        max_non_essential_per_day: 2,
        default_core_task_count: 1,
        channel_prefs: { web: true, telegram: true },
        paused_until: null,
        updated_at: null
      };
    },

    async upsertProactivePrefs({ ownerId, patch = {}, nowIso }) {
      if (!this._proactivePrefs) this._proactivePrefs = new Map();
      const cur = await this.getProactivePrefs({ ownerId });
      const next = {
        ...cur,
        morning_time_kst: patch.morning_time_kst ?? cur.morning_time_kst,
        evening_time_kst: patch.evening_time_kst ?? cur.evening_time_kst,
        dnd_start_kst: patch.dnd_start_kst ?? cur.dnd_start_kst,
        dnd_end_kst: patch.dnd_end_kst ?? cur.dnd_end_kst,
        max_non_essential_per_day:
          patch.max_non_essential_per_day !== undefined
            ? Math.max(0, Math.min(10, Math.floor(Number(patch.max_non_essential_per_day))))
            : cur.max_non_essential_per_day,
        default_core_task_count:
          patch.default_core_task_count !== undefined
            ? Math.max(1, Math.min(5, Math.floor(Number(patch.default_core_task_count))))
            : cur.default_core_task_count,
        channel_prefs: patch.channel_prefs ? { ...cur.channel_prefs, ...patch.channel_prefs } : cur.channel_prefs,
        paused_until: patch.paused_until !== undefined ? patch.paused_until : cur.paused_until,
        updated_at: nowIso
      };
      this._proactivePrefs.set(ownerId, next);
      return structuredClone(next);
    },

    async getDailyCycle({ ownerId, kstDate }) {
      const key = `${ownerId}::${kstDate}`;
      const found = this._dailyCycles?.get(key);
      return found ? structuredClone(found) : null;
    },

    async upsertDailyCycle({ ownerId, kstDate, data = {}, nowIso }) {
      if (!this._dailyCycles) this._dailyCycles = new Map();
      const key = `${ownerId}::${kstDate}`;
      const existing = this._dailyCycles.get(key);
      const id = existing?.id || generateId("dcy");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: kstDate,
        timezone: data.timezone || existing?.timezone || "Asia/Seoul",
        morning_started_at: data.morning_started_at ?? existing?.morning_started_at ?? null,
        is_late_start: data.is_late_start !== undefined ? Boolean(data.is_late_start) : Boolean(existing?.is_late_start),
        energy_mode: ["normal", "low", "recovery"].includes(data.energy_mode)
          ? data.energy_mode
          : existing?.energy_mode || "normal",
        available_minutes:
          data.available_minutes !== undefined ? Number(data.available_minutes) : Number(existing?.available_minutes || 0),
        conflicts: Array.isArray(data.conflicts) ? structuredClone(data.conflicts) : existing?.conflicts || [],
        data_freshness:
          data.data_freshness && typeof data.data_freshness === "object"
            ? structuredClone(data.data_freshness)
            : existing?.data_freshness || {},
        morning_analysis_mode:
          data.morning_analysis_mode === "cloud_ai"
            ? "cloud_ai"
            : data.morning_analysis_mode === "deterministic_fallback"
              ? "deterministic_fallback"
              : existing?.morning_analysis_mode || "deterministic_fallback",
        morning_ai_calls:
          data.morning_ai_calls !== undefined ? Number(data.morning_ai_calls) : Number(existing?.morning_ai_calls || 0),
        morning_summary:
          data.morning_summary !== undefined
            ? String(data.morning_summary).slice(0, 1200)
            : existing?.morning_summary || "",
        motivation_note:
          data.motivation_note !== undefined
            ? String(data.motivation_note).slice(0, 800)
            : existing?.motivation_note || "",
        status: ["not_started", "started", "paused", "skipped"].includes(data.status)
          ? data.status
          : existing?.status || "not_started",
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso
      };
      this._dailyCycles.set(key, row);
      return structuredClone(row);
    },

    async claimDailyCycleMorningStart({ ownerId, kstDate, claimToken, nowIso, staleBeforeIso }) {
      if (!this._dailyCycles) this._dailyCycles = new Map();
      const key = `${ownerId}::${kstDate}`;
      const existing = this._dailyCycles.get(key);
      if (!existing) {
        const created = await this.upsertDailyCycle({
          ownerId,
          kstDate,
          data: {
            status: "not_started",
            data_freshness: {
              morning_claim: { token: claimToken, state: "in_progress", claimed_at: nowIso }
            }
          },
          nowIso
        });
        return { claimed: true, state: "claimed", cycle: created };
      }
      if (existing.status === "started") {
        return { claimed: false, state: "already_started", cycle: structuredClone(existing) };
      }
      const mc = existing.data_freshness?.morning_claim;
      if (mc?.state === "uncertain" || (mc?.state === "ai_dispatched" && mc.claimed_at <= staleBeforeIso)) {
        return { claimed: false, state: "uncertain_fallback", cycle: structuredClone(existing) };
      }
      if ((mc?.state === "in_progress" || mc?.state === "ai_dispatched") && mc.claimed_at > staleBeforeIso) {
        return { claimed: false, state: "in_progress", cycle: structuredClone(existing) };
      }
      existing.data_freshness = {
        ...(existing.data_freshness || {}),
        morning_claim: { token: claimToken, state: "in_progress", claimed_at: nowIso }
      };
      existing.updated_at = nowIso;
      return { claimed: true, state: "claimed", cycle: structuredClone(existing) };
    },

    async updateDailyCycleClaimState({ ownerId, kstDate, claimToken, state, nowIso }) {
      const key = `${ownerId}::${kstDate}`;
      const existing = this._dailyCycles?.get(key);
      if (!existing) return false;
      existing.data_freshness = {
        ...(existing.data_freshness || {}),
        morning_claim: {
          token: claimToken,
          state,
          claimed_at: existing.data_freshness?.morning_claim?.claimed_at || nowIso,
          updated_at: nowIso
        }
      };
      existing.updated_at = nowIso;
      return true;
    },

    async listDailyCoreTasks({ ownerId, kstDate }) {
      return structuredClone(
        (this._dailyCoreTasks || []).filter((t) => t.owner_id === ownerId && t.kst_date === kstDate)
      );
    },

    async saveDailyCoreTask({ ownerId, cycleId, kstDate, task = {}, nowIso }) {
      if (!this._dailyCoreTasks) this._dailyCoreTasks = [];
      const row = {
        id: task.id || generateId("dct"),
        cycle_id: cycleId,
        owner_id: ownerId,
        kst_date: kstDate,
        source_kind: ["google_event", "google_task", "goal", "recovery_task", "new_candidate"].includes(task.source_kind)
          ? task.source_kind
          : "new_candidate",
        source_ref_id: task.source_ref_id ? String(task.source_ref_id) : null,
        title: String(task.title || "오늘의 핵심 행동").slice(0, 200),
        selection_reason: String(task.selection_reason || "").slice(0, 400),
        start_time_kst: String(task.start_time_kst || "").slice(0, 32),
        estimated_minutes: Math.max(5, Math.min(480, Math.floor(Number(task.estimated_minutes) || 30))),
        steps: Array.isArray(task.steps) ? structuredClone(task.steps) : [],
        reduced_fallback:
          task.reduced_fallback && typeof task.reduced_fallback === "object"
            ? structuredClone(task.reduced_fallback)
            : {},
        done_criteria: String(task.done_criteria || "").slice(0, 300),
        is_lite_mode: Boolean(task.is_lite_mode),
        approval_status: ["candidate", "approved", "rejected", "deferred"].includes(task.approval_status)
          ? task.approval_status
          : "candidate",
        execution_status: ["pending", "in_progress", "completed", "paused", "deferred"].includes(task.execution_status)
          ? task.execution_status
          : "pending",
        created_at: nowIso,
        updated_at: nowIso
      };
      this._dailyCoreTasks.push(row);
      return structuredClone(row);
    },

    async updateDailyCoreTask({ taskId, ownerId, patch = {}, nowIso, expectedUpdatedAt }) {
      const found = (this._dailyCoreTasks || []).find((t) => t.id === taskId);
      if (!found) return { ok: false, status: 404, code: "CORE_TASK_NOT_FOUND", task: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "CORE_TASK_FORBIDDEN", task: null };
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== found.updated_at) return versionConflict();
      if (patch.title !== undefined) found.title = String(patch.title).slice(0, 200);
      if (patch.start_time_kst !== undefined) found.start_time_kst = String(patch.start_time_kst).slice(0, 32);
      if (patch.estimated_minutes !== undefined) {
        found.estimated_minutes = Math.max(5, Math.min(480, Math.floor(Number(patch.estimated_minutes) || 30)));
      }
      if (Array.isArray(patch.steps)) found.steps = structuredClone(patch.steps);
      if (patch.done_criteria !== undefined) found.done_criteria = String(patch.done_criteria).slice(0, 300);
      if (patch.is_lite_mode !== undefined) found.is_lite_mode = Boolean(patch.is_lite_mode);
      if (["candidate", "approved", "rejected", "deferred"].includes(patch.approval_status)) {
        found.approval_status = patch.approval_status;
      }
      if (["pending", "in_progress", "completed", "paused", "deferred"].includes(patch.execution_status)) {
        found.execution_status = patch.execution_status;
      }
      found.updated_at = nextTimestamp(found.updated_at, nowIso);
      return { ok: true, status: 200, code: "CORE_TASK_UPDATED", task: structuredClone(found) };
    },

    async listRecentDailyCycles({ ownerId, limit = 7 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 7), 30);
      const list = [];
      for (const row of (this._dailyCycles || new Map()).values()) {
        if (row.owner_id === ownerId) list.push(structuredClone(row));
      }
      return list.sort((a, b) => b.kst_date.localeCompare(a.kst_date)).slice(0, clamped);
    },

    async getDailyReview({ ownerId, kstDate }) {
      const key = `${ownerId}::${kstDate}`;
      const found = this._dailyReviews?.get(key);
      return found ? structuredClone(found) : null;
    },

    async getLatestDailyReviewBefore({ ownerId, beforeKstDate }) {
      const list = [];
      for (const row of (this._dailyReviews || new Map()).values()) {
        if (row.owner_id === ownerId && row.kst_date < beforeKstDate) list.push(row);
      }
      list.sort((a, b) => b.kst_date.localeCompare(a.kst_date));
      return list[0] ? structuredClone(list[0]) : null;
    },

    async listRecentDailyReviews({ ownerId, limit = 30 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 60);
      const list = [];
      for (const row of (this._dailyReviews || new Map()).values()) {
        if (row.owner_id === ownerId) list.push(structuredClone(row));
      }
      return list.sort((a, b) => b.kst_date.localeCompare(a.kst_date)).slice(0, clamped);
    },

    async upsertDailyReview({ ownerId, kstDate, data = {}, nowIso }) {
      if (!this._dailyReviews) this._dailyReviews = new Map();
      const key = `${ownerId}::${kstDate}`;
      const existing = this._dailyReviews.get(key);
      const id = existing?.id || generateId("drv");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: kstDate,
        status: ["completed", "skipped", "snoozed"].includes(data.status)
          ? data.status
          : existing?.status || "completed",
        confirmed_outcomes: Array.isArray(data.confirmed_outcomes)
          ? structuredClone(data.confirmed_outcomes)
          : existing?.confirmed_outcomes || [],
        achievements_text:
          data.achievements_text !== undefined
            ? String(data.achievements_text).slice(0, 800)
            : existing?.achievements_text || "",
        difficulties_text:
          data.difficulties_text !== undefined
            ? String(data.difficulties_text).slice(0, 800)
            : existing?.difficulties_text || "",
        helpful_methods_text:
          data.helpful_methods_text !== undefined
            ? String(data.helpful_methods_text).slice(0, 800)
            : existing?.helpful_methods_text || "",
        incomplete_reason:
          data.incomplete_reason !== undefined
            ? String(data.incomplete_reason).slice(0, 400)
            : existing?.incomplete_reason || "",
        next_day_handoff_note:
          data.next_day_handoff_note !== undefined
            ? String(data.next_day_handoff_note).slice(0, 600)
            : existing?.next_day_handoff_note || "",
        linked_memo_ids: Array.isArray(data.linked_memo_ids)
          ? [...new Set([...(existing?.linked_memo_ids || []), ...data.linked_memo_ids.map(String)])]
          : existing?.linked_memo_ids || [],
        created_candidate_ids: Array.isArray(data.created_candidate_ids)
          ? [...new Set([...(existing?.created_candidate_ids || []), ...data.created_candidate_ids.map(String)])]
          : existing?.created_candidate_ids || [],
        goodnight_mode:
          data.goodnight_mode === "cloud_ai"
            ? "cloud_ai"
            : data.goodnight_mode === "deterministic_fallback"
              ? "deterministic_fallback"
              : existing?.goodnight_mode || "deterministic_fallback",
        goodnight_message:
          data.goodnight_message !== undefined
            ? String(data.goodnight_message).slice(0, 800)
            : existing?.goodnight_message || "",
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso
      };
      this._dailyReviews.set(key, row);
      return structuredClone(row);
    },

    // --- Stage 2 S2-M4 & S2-M5 (In-Memory) ---
    async listProactiveEvents({ ownerId, kstDate = null }) {
      const list = [];
      for (const e of (this._proactiveEvents || new Map()).values()) {
        if (e.owner_id !== ownerId) continue;
        if (kstDate && e.kst_date !== kstDate) continue;
        list.push(structuredClone(e));
      }
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async saveProactiveEvent({ ownerId, event, nowIso }) {
      if (!this._proactiveEvents) this._proactiveEvents = new Map();
      const id = generateId("pev");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: String(event.kst_date || nowIso.slice(0, 10)),
        event_type: String(event.event_type || "general_nudge").slice(0, 64),
        channel: String(event.channel || "web").slice(0, 32),
        dedup_key: String(event.dedup_key || id).slice(0, 160),
        is_essential: event.is_essential ? 1 : 0,
        decision: String(event.decision || "allow").slice(0, 48),
        reason_code: String(event.reason_code || "ALLOWED").slice(0, 64),
        title: String(event.title || "").slice(0, 160),
        summary: String(event.summary || "").slice(0, 400),
        status: event.status ? String(event.status).slice(0, 32) : (event.decision === "allow" ? "active" : "suppressed"),
        snoozed_until: event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null,
        feedback: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      this._proactiveEvents.set(id, row);
      return structuredClone(row);
    },

    async upsertProactiveEventByDedup({ ownerId, event, nowIso }) {
      if (!this._proactiveEvents) this._proactiveEvents = new Map();
      const dedupKey = String(event.dedup_key || "").slice(0, 160);
      let existing = null;
      for (const e of this._proactiveEvents.values()) {
        if (e.owner_id === ownerId && e.dedup_key === dedupKey) {
          existing = e;
          break;
        }
      }
      if (existing) {
        if (event.channel !== undefined) existing.channel = String(event.channel).slice(0, 32);
        if (event.decision !== undefined) existing.decision = String(event.decision).slice(0, 48);
        if (event.reason_code !== undefined) existing.reason_code = String(event.reason_code).slice(0, 64);
        if (event.title !== undefined) existing.title = String(event.title).slice(0, 160);
        if (event.summary !== undefined) existing.summary = String(event.summary).slice(0, 400);
        if (event.status !== undefined) existing.status = String(event.status).slice(0, 32);
        if (event.snoozed_until !== undefined) {
          existing.snoozed_until = event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null;
        }
        existing.updated_at = nowIso;
        return structuredClone(existing);
      }
      return this.saveProactiveEvent({ ownerId, event, nowIso });
    },

    async updateProactiveEventAction({ eventId, ownerId, action, snoozedUntil = null, feedback = null, nowIso }) {
      const row = this._proactiveEvents?.get(eventId);
      if (!row) return { ok: false, status: 404, code: "PROACTIVE_EVENT_NOT_FOUND", event: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "PROACTIVE_EVENT_FORBIDDEN", event: null };
      if (action === "snooze") {
        row.status = "snoozed";
        row.snoozed_until = snoozedUntil ? String(snoozedUntil).slice(0, 40) : null;
      } else if (action === "dismiss") {
        row.status = "dismissed";
      } else if (action === "feedback" && feedback) {
        row.feedback = String(feedback).slice(0, 32);
      }
      row.updated_at = nowIso;
      return { ok: true, status: 200, code: "PROACTIVE_EVENT_UPDATED", event: structuredClone(row) };
    },

    async saveProactiveCandidate({ ownerId, candidate, nowIso }) {
      if (!this._proactiveCandidates) this._proactiveCandidates = new Map();
      const id = generateId("pcnd");
      const row = {
        id,
        owner_id: ownerId,
        source_kind: String(candidate.source_kind || "call_transcript").slice(0, 40),
        source_ref_id: candidate.source_ref_id ? String(candidate.source_ref_id).slice(0, 64) : null,
        candidate_type: String(candidate.candidate_type || "task_candidate").slice(0, 40),
        title: String(candidate.title || "").slice(0, 160),
        due_date_kst: candidate.due_date_kst ? String(candidate.due_date_kst).slice(0, 16) : null,
        due_time_kst: candidate.due_time_kst ? String(candidate.due_time_kst).slice(0, 16) : null,
        review_status: "pending",
        approved_approval_id: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      this._proactiveCandidates.set(id, row);
      return structuredClone(row);
    },

    async listProactiveCandidates({ ownerId, reviewStatus = null }) {
      const list = [];
      for (const c of (this._proactiveCandidates || new Map()).values()) {
        if (c.owner_id !== ownerId) continue;
        if (reviewStatus && c.review_status !== reviewStatus) continue;
        list.push(structuredClone(c));
      }
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async getProactiveCandidate({ candidateId, ownerId }) {
      const row = this._proactiveCandidates?.get(candidateId);
      if (!row || row.owner_id !== ownerId) return null;
      return structuredClone(row);
    },

    async reviewProactiveCandidate({ candidateId, ownerId, reviewStatus, approvedApprovalId = null, patch = null, nowIso }) {
      const row = this._proactiveCandidates?.get(candidateId);
      if (!row) return { ok: false, status: 404, code: "PROACTIVE_CANDIDATE_NOT_FOUND", candidate: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "PROACTIVE_CANDIDATE_FORBIDDEN", candidate: null };
      if (row.review_status !== "pending") {
        return { ok: false, status: 409, code: "PROACTIVE_CANDIDATE_ALREADY_REVIEWED", candidate: structuredClone(row) };
      }
      if (patch && typeof patch === "object") {
        if (patch.title !== undefined && String(patch.title).trim()) row.title = String(patch.title).trim().slice(0, 160);
        if (patch.due_date_kst !== undefined) row.due_date_kst = patch.due_date_kst ? String(patch.due_date_kst).slice(0, 16) : null;
        if (patch.due_time_kst !== undefined) row.due_time_kst = patch.due_time_kst ? String(patch.due_time_kst).slice(0, 16) : null;
        if (patch.candidate_type && ["schedule_candidate", "task_candidate"].includes(patch.candidate_type)) {
          row.candidate_type = patch.candidate_type;
        }
        if (patch.source_ref_id !== undefined) row.source_ref_id = patch.source_ref_id ? String(patch.source_ref_id).slice(0, 64) : null;
      }
      row.review_status = reviewStatus === "approved" ? "approved" : "rejected";
      row.approved_approval_id = approvedApprovalId || null;
      row.updated_at = nowIso;
      return { ok: true, status: 200, code: "PROACTIVE_CANDIDATE_REVIEWED", candidate: structuredClone(row) };
    },

    async recordAiRouterLog({ ownerId, kstMonth, logEntry }) {
      if (!this._aiRouterLogs) this._aiRouterLogs = [];
      const row = {
        id: generateId("arl"),
        owner_id: ownerId,
        kst_month: String(kstMonth || String(logEntry.ts || "").slice(0, 7)),
        route: String(logEntry.route || "deterministic_code").slice(0, 40),
        provider: String(logEntry.provider || "none").slice(0, 40),
        task_type: String(logEntry.task_type || "unknown").slice(0, 64),
        reason_code: String(logEntry.reason_code || "UNKNOWN").slice(0, 64),
        estimated_cost_cents: Math.max(0, Math.floor(Number(logEntry.estimated_cost_cents) || 0)),
        input_hash: String(logEntry.input_hash || "").slice(0, 12),
        created_at: String(logEntry.ts || new Date().toISOString())
      };
      this._aiRouterLogs.push(row);
      return structuredClone(row);
    },

    async getAiRouterMonthlySummary({ ownerId, kstMonth, limit = 20 }) {
      const logs = (this._aiRouterLogs || []).filter((l) => l.owner_id === ownerId && l.kst_month === kstMonth);
      let spentCents = 0;
      const byProvider = {};
      for (const l of logs) {
        if (l.route === "cloud_ai") {
          spentCents += Number(l.estimated_cost_cents || 0);
          byProvider[l.provider] = (byProvider[l.provider] || 0) + Number(l.estimated_cost_cents || 0);
        }
      }
      return {
        kst_month: kstMonth,
        spent_cents: spentCents,
        by_provider: byProvider,
        recent_logs: logs.slice(-Math.min(50, Math.max(1, limit))).reverse().map((l) => structuredClone(l))
      };
    },

    getAuditLogs() {
      return auditLogs.map((a) => ({ ...a }));
    },

    async getNowState({ ownerId }) {
      const row = nowStates.get(ownerId);
      return row ? { ...row } : null;
    },

    async saveNowState({ ownerId, expectedVersion, dataJson, nowIso }) {
      const existing = nowStates.get(ownerId);
      const currentVersion = existing ? existing.version : 0;
      if (currentVersion !== expectedVersion) {
        return {
          ok: false,
          status: 409,
          code: "VERSION_CONFLICT",
          version: currentVersion,
          data_json: existing ? existing.data_json : null
        };
      }
      const next = {
        owner_id: ownerId,
        data_json: dataJson,
        version: currentVersion + 1,
        updated_at: nowIso
      };
      nowStates.set(ownerId, next);
      return { ok: true, version: next.version, data_json: next.data_json };
    },

    // Leaves the version alone, so opening one device never conflicts with another.
    async saveNowSeen({ ownerId, seen, nowIso }) {
      const row = nowStates.get(ownerId);
      const data_json = JSON.stringify({ ...JSON.parse(row?.data_json ?? "{}"), seen });
      nowStates.set(ownerId, row ? { ...row, data_json } : { owner_id: ownerId, data_json, version: 1, updated_at: nowIso });
    },

    async getNowSnapshot({ ownerId, fromDay, toDay, todayKst }) {
      const stateRow = nowStates.get(ownerId);
      let bankRaw = 0;
      let postponedToday = 0;
      const inRange = [];
      for (const id of nowEventOrder) {
        const row = nowEvents.get(id);
        if (!row || row.owner_id !== ownerId || row.undone_at !== null) continue;
        if (row.kind === "done") bankRaw += row.minutes;
        else if (row.kind === "spend") bankRaw -= row.minutes;
        if (row.kind === "postpone" && row.day_kst === todayKst) postponedToday += 1;
        if (row.day_kst >= fromDay && row.day_kst <= toDay) inRange.push(row);
      }
      inRange.sort((a, b) =>
        a.day_kst.localeCompare(b.day_kst) ||
        a.created_at.localeCompare(b.created_at) ||
        nowEventOrder.indexOf(a.id) - nowEventOrder.indexOf(b.id)
      );
      return {
        version: stateRow ? stateRow.version : 0,
        data_json: stateRow ? stateRow.data_json : null,
        bank_minutes: Math.max(0, bankRaw),
        postponed_today: postponedToday,
        days: aggregateNowDays(inRange)
      };
    },

    async recordNowEvent({ ownerId, event, todayKst, nowIso, postponeLimit = 3 }) {
      const stats = () => {
        let bankRaw = 0;
        let postponedToday = 0;
        for (const id of nowEventOrder) {
          const row = nowEvents.get(id);
          if (!row || row.owner_id !== ownerId || row.undone_at !== null) continue;
          if (row.kind === "done") bankRaw += row.minutes;
          else if (row.kind === "spend") bankRaw -= row.minutes;
          if (row.kind === "postpone" && row.day_kst === todayKst) postponedToday += 1;
        }
        return { bank_minutes: Math.max(0, bankRaw), bankRaw, postponed_today: postponedToday };
      };
      const existing = nowEvents.get(event.id);
      if (existing) {
        if (existing.owner_id !== ownerId || !sameNowEvent(existing, event)) {
          return { ok: false, status: 409, code: "NOW_EVENT_CONFLICT" };
        }
        const s = stats();
        return {
          ok: true,
          status: 200,
          replayed: true,
          event: mapNowEventRow(existing),
          bank_minutes: s.bank_minutes,
          postponed_today: s.postponed_today
        };
      }
      const before = stats();
      if (event.kind === "postpone" && before.postponed_today >= postponeLimit) {
        return { ok: false, status: 409, code: "POSTPONE_LIMIT" };
      }
      if (event.kind === "spend" && before.bankRaw < event.minutes) {
        return { ok: false, status: 409, code: "BANK_NOT_ENOUGH" };
      }
      const row = {
        id: event.id,
        owner_id: ownerId,
        day_kst: todayKst,
        kind: event.kind,
        task_id: event.task_id ?? null,
        title: event.title,
        minutes: event.minutes,
        counts_today: event.counts_today,
        left_count: event.left_count ?? null,
        reason: event.reason,
        created_at: nowIso,
        undone_at: null
      };
      nowEvents.set(row.id, row);
      nowEventOrder.push(row.id);
      const after = stats();
      return {
        ok: true,
        status: 201,
        replayed: false,
        event: mapNowEventRow(row),
        bank_minutes: after.bank_minutes,
        postponed_today: after.postponed_today
      };
    },

    async undoNowEvent({ ownerId, eventId, todayKst, nowIso }) {
      const existing = nowEvents.get(eventId);
      if (!existing || existing.owner_id !== ownerId) {
        return { ok: false, status: 404, code: "NOW_EVENT_NOT_FOUND" };
      }
      if (existing.undone_at === null) {
        existing.undone_at = nowIso;
      }
      let bankRaw = 0;
      let postponedToday = 0;
      for (const id of nowEventOrder) {
        const row = nowEvents.get(id);
        if (!row || row.owner_id !== ownerId || row.undone_at !== null) continue;
        if (row.kind === "done") bankRaw += row.minutes;
        else if (row.kind === "spend") bankRaw -= row.minutes;
        if (row.kind === "postpone" && row.day_kst === todayKst) postponedToday += 1;
      }
      return {
        ok: true,
        status: 200,
        event: mapNowEventRow(existing),
        bank_minutes: Math.max(0, bankRaw),
        postponed_today: postponedToday
      };
    }
  };
}

export function createD1OperationalStore(db) {
  const insertMemo = (memo, key, hash) => db.prepare(
    `INSERT INTO memos (id, owner_id, kind, content, tags_json, source_channel, created_at,
      updated_at, idempotency_key, request_hash, title, board_x, board_y, color)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, idempotency_key) DO NOTHING`
  ).bind(memo.id, memo.owner_id, memo.kind, memo.content, JSON.stringify(memo.tags), memo.source_channel,
    memo.created_at, memo.updated_at, key, hash, memo.title, memo.board_x, memo.board_y, memo.color);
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
      const statements = included.map(table => {
        const filter = table === "messages"
          ? "session_id IN (SELECT id FROM sessions WHERE owner_id = ?)"
          : "owner_id = ?";
        return db.prepare(`SELECT * FROM ${table} WHERE ${filter} ORDER BY ${orderKey(table)}`).bind(ownerId);
      });
      const results = await db.batch(statements);
      if (results.length !== statements.length) throw Error("Incomplete export");
      return Object.fromEntries(included.map((table, i) => {
        const result = results[i];
        if (!result?.success || result.error || !Array.isArray(result.results)) throw Error("Export query failed");
        return [table, result.results];
      }));
    },

    async saveMemo(input) {
      const memo = makeMemo(input);
      await insertMemo(memo, null, null).run();
      return memo;
    },

    async saveMemoOnce(input, key) {
      const memo = makeMemo(input);
      const hash = await memoFingerprint(input);
      const result = await insertMemo(memo, key, hash).run();
      if (result.meta.changes === 1) return { ok: true, status: 201, code: "MEMO_SAVED", memo };
      const prior = await db.prepare("SELECT * FROM memos WHERE owner_id = ? AND idempotency_key = ?")
        .bind(input.ownerId, key).first();
      if (!prior) throw new Error("Memo replay unavailable");
      return memoReplay(memoFromRow(prior), prior.request_hash, hash);
    },

    async updateMemo({ ownerId, memoId, expectedUpdatedAt, relinkFrom, relinkTo, nowIso, ...fields }) {
      const row = await db.prepare("SELECT * FROM memos WHERE id = ?").bind(memoId).first();
      const error = memoEditError(row, ownerId, expectedUpdatedAt);
      if (error) return error;
      const updatedAt = nextTimestamp(expectedUpdatedAt, nowIso);
      const next = memoChange(row, fields);
      const result = await db.prepare(
        `UPDATE memos SET content = ?, title = ?, links_json = ?, updated_at = ?
         WHERE id = ? AND owner_id = ? AND deleted_at IS NULL AND COALESCE(updated_at, created_at) = ?`
      ).bind(next.content, next.title, next.links_json, updatedAt, memoId, ownerId, expectedUpdatedAt).run();
      if (result.meta.changes !== 1) return versionConflict();
      const name = next.title || relinkTo;
      if (relinkFrom && name) {
        const from = linkText(relinkFrom);
        await db.prepare(
          `UPDATE memos SET content = replace(content, ?, ?),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', max(julianday(?), julianday(COALESCE(updated_at, created_at)) + 0.00000002))
           WHERE owner_id = ? AND id <> ? AND deleted_at IS NULL AND instr(content, ?) > 0`
        ).bind(from, linkText(name), nowIso, ownerId, memoId, from).run();
      }
      return { ok: true, memo: memoFromRow({ ...row, ...next, updated_at: updatedAt }) };
    },

    // Where a memo sits is not part of its text, so this never touches updated_at.
    async placeMemos({ ownerId, items, onlyEmpty }) {
      await db.batch(items.map(({ id, x, y, color }) => db.prepare(
        `UPDATE memos SET board_x = ?, board_y = ?, color = COALESCE(color, ?)
         WHERE id = ? AND owner_id = ? AND deleted_at IS NULL${onlyEmpty ? " AND board_x IS NULL" : ""}`
      ).bind(x, y, color ?? null, id, ownerId)));
    },

    async paintMemo({ ownerId, memoId, color }) {
      const result = await db.prepare("UPDATE memos SET color = ? WHERE id = ? AND owner_id = ? AND deleted_at IS NULL")
        .bind(color, memoId, ownerId).run();
      return result.meta.changes === 1;
    },

    async setMemoDeleted({ ownerId, memoId, deletedAt }) {
      const result = await db.prepare("UPDATE memos SET deleted_at = ? WHERE id = ? AND owner_id = ?")
        .bind(deletedAt, memoId, ownerId).run();
      return result.meta.changes === 1;
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const pattern = `%${String(query ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
      const res = await db
        .prepare(
          `SELECT * FROM memos WHERE owner_id = ? AND deleted_at IS NULL
             AND (content LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')
           ORDER BY created_at DESC LIMIT ?`
        )
        .bind(ownerId, pattern, pattern, pattern, Math.min(Math.max(1, Number(limit) || 20), MEMO_LIMIT))
        .all();
      return (res?.results || []).map(memoFromRow);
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

    async recordApprovalExecution({ approvalId, ownerId, execution }) {
      await db
        .prepare("UPDATE approvals SET payload_json = json_set(payload_json, '$.execution', json(?)) WHERE id = ? AND owner_id = ?")
        .bind(JSON.stringify(execution), approvalId, ownerId)
        .run();
    },

    async reopenApproval({ approvalId, ownerId, status, resolvedAt, expiresAtIso }) {
      const res = await db
        .prepare(
          `UPDATE approvals SET status = 'pending', expires_at = ?, resolved_at = NULL, payload_json = json_remove(payload_json, '$.execution')
           WHERE id = ? AND owner_id = ? AND status = ? AND resolved_at IS ?`
        )
        .bind(expiresAtIso, approvalId, ownerId, status, resolvedAt)
        .run();
      return Number(res?.meta?.changes ?? 0) === 1;
    },

    async listCandidateApprovals({ ownerId }) {
      const res = await db
        .prepare(
          `SELECT a.* FROM proactive_candidates c JOIN approvals a ON a.id = c.approved_approval_id AND a.owner_id = c.owner_id
           WHERE c.owner_id = ? ORDER BY c.created_at DESC LIMIT 100`
        )
        .bind(ownerId)
        .all();
      return (res?.results || []).map(mapApprovalRow);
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

    async readAiQuota({ kstDay, kstMonth }) {
      const totals = await db.prepare(
        `SELECT (SELECT reserved_calls FROM ai_daily_quota WHERE kst_day = ?) AS used,
                (SELECT spent_micro_usd FROM ai_monthly_quota WHERE kst_month = ?) AS micros`
      ).bind(kstDay, kstMonth).first();
      return { used: Number(totals.used ?? 0), monthlySpentUsd: Number(totals.micros ?? 0) / 1_000_000 };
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

    async getProactivePrefs({ ownerId }) {
      const row = await db
        .prepare("SELECT * FROM proactive_prefs WHERE owner_id = ?")
        .bind(ownerId)
        .first();
      if (!row) {
        return {
          owner_id: ownerId,
          morning_time_kst: "06:30",
          evening_time_kst: "21:30",
          dnd_start_kst: "22:30",
          dnd_end_kst: "06:30",
          max_non_essential_per_day: 2,
          default_core_task_count: 1,
          channel_prefs: { web: true, telegram: true },
          paused_until: null,
          updated_at: null
        };
      }
      return {
        owner_id: row.owner_id,
        morning_time_kst: row.morning_time_kst,
        evening_time_kst: row.evening_time_kst,
        dnd_start_kst: row.dnd_start_kst,
        dnd_end_kst: row.dnd_end_kst,
        max_non_essential_per_day: Number(row.max_non_essential_per_day),
        default_core_task_count: Number(row.default_core_task_count),
        channel_prefs: safeParseJson(row.channel_prefs_json, { web: true, telegram: true }),
        paused_until: row.paused_until || null,
        updated_at: row.updated_at
      };
    },

    async upsertProactivePrefs({ ownerId, patch = {}, nowIso }) {
      const cur = await this.getProactivePrefs({ ownerId });
      const next = {
        ...cur,
        morning_time_kst: patch.morning_time_kst ?? cur.morning_time_kst,
        evening_time_kst: patch.evening_time_kst ?? cur.evening_time_kst,
        dnd_start_kst: patch.dnd_start_kst ?? cur.dnd_start_kst,
        dnd_end_kst: patch.dnd_end_kst ?? cur.dnd_end_kst,
        max_non_essential_per_day:
          patch.max_non_essential_per_day !== undefined
            ? Math.max(0, Math.min(10, Math.floor(Number(patch.max_non_essential_per_day))))
            : cur.max_non_essential_per_day,
        default_core_task_count:
          patch.default_core_task_count !== undefined
            ? Math.max(1, Math.min(5, Math.floor(Number(patch.default_core_task_count))))
            : cur.default_core_task_count,
        channel_prefs: patch.channel_prefs ? { ...cur.channel_prefs, ...patch.channel_prefs } : cur.channel_prefs,
        paused_until: patch.paused_until !== undefined ? patch.paused_until : cur.paused_until,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO proactive_prefs (
            owner_id, morning_time_kst, evening_time_kst, dnd_start_kst, dnd_end_kst,
            max_non_essential_per_day, default_core_task_count, channel_prefs_json, paused_until, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner_id) DO UPDATE SET
            morning_time_kst = excluded.morning_time_kst,
            evening_time_kst = excluded.evening_time_kst,
            dnd_start_kst = excluded.dnd_start_kst,
            dnd_end_kst = excluded.dnd_end_kst,
            max_non_essential_per_day = excluded.max_non_essential_per_day,
            default_core_task_count = excluded.default_core_task_count,
            channel_prefs_json = excluded.channel_prefs_json,
            paused_until = excluded.paused_until,
            updated_at = excluded.updated_at`
        )
        .bind(
          ownerId,
          next.morning_time_kst,
          next.evening_time_kst,
          next.dnd_start_kst,
          next.dnd_end_kst,
          next.max_non_essential_per_day,
          next.default_core_task_count,
          JSON.stringify(next.channel_prefs),
          next.paused_until,
          nowIso
        )
        .run();
      return next;
    },

    async getDailyCycle({ ownerId, kstDate }) {
      const row = await db
        .prepare("SELECT * FROM daily_cycles WHERE owner_id = ? AND kst_date = ?")
        .bind(ownerId, kstDate)
        .first();
      if (!row) return null;
      return {
        id: row.id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        timezone: row.timezone,
        morning_started_at: row.morning_started_at,
        is_late_start: Boolean(row.is_late_start),
        energy_mode: row.energy_mode,
        available_minutes: Number(row.available_minutes || 0),
        conflicts: safeParseJson(row.conflicts_json, []),
        data_freshness: safeParseJson(row.data_freshness_json, {}),
        morning_analysis_mode: row.morning_analysis_mode,
        morning_ai_calls: Number(row.morning_ai_calls || 0),
        morning_summary: row.morning_summary || "",
        motivation_note: row.motivation_note || "",
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at
      };
    },

    async upsertDailyCycle({ ownerId, kstDate, data = {}, nowIso }) {
      const existing = await this.getDailyCycle({ ownerId, kstDate });
      const id = existing?.id || generateId("dcy");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: kstDate,
        timezone: data.timezone || existing?.timezone || "Asia/Seoul",
        morning_started_at: data.morning_started_at ?? existing?.morning_started_at ?? null,
        is_late_start: data.is_late_start !== undefined ? Boolean(data.is_late_start) : Boolean(existing?.is_late_start),
        energy_mode: ["normal", "low", "recovery"].includes(data.energy_mode)
          ? data.energy_mode
          : existing?.energy_mode || "normal",
        available_minutes:
          data.available_minutes !== undefined ? Number(data.available_minutes) : Number(existing?.available_minutes || 0),
        conflicts: Array.isArray(data.conflicts) ? data.conflicts : existing?.conflicts || [],
        data_freshness:
          data.data_freshness && typeof data.data_freshness === "object"
            ? data.data_freshness
            : existing?.data_freshness || {},
        morning_analysis_mode:
          data.morning_analysis_mode === "cloud_ai"
            ? "cloud_ai"
            : data.morning_analysis_mode === "deterministic_fallback"
              ? "deterministic_fallback"
              : existing?.morning_analysis_mode || "deterministic_fallback",
        morning_ai_calls:
          data.morning_ai_calls !== undefined ? Number(data.morning_ai_calls) : Number(existing?.morning_ai_calls || 0),
        morning_summary:
          data.morning_summary !== undefined
            ? String(data.morning_summary).slice(0, 1200)
            : existing?.morning_summary || "",
        motivation_note:
          data.motivation_note !== undefined
            ? String(data.motivation_note).slice(0, 800)
            : existing?.motivation_note || "",
        status: ["not_started", "started", "paused", "skipped"].includes(data.status)
          ? data.status
          : existing?.status || "not_started",
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO daily_cycles (
            id, owner_id, kst_date, timezone, morning_started_at, is_late_start,
            energy_mode, available_minutes, conflicts_json, data_freshness_json,
            morning_analysis_mode, morning_ai_calls, morning_summary, motivation_note,
            status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner_id, kst_date) DO UPDATE SET
            morning_started_at = excluded.morning_started_at,
            is_late_start = excluded.is_late_start,
            energy_mode = excluded.energy_mode,
            available_minutes = excluded.available_minutes,
            conflicts_json = excluded.conflicts_json,
            data_freshness_json = excluded.data_freshness_json,
            morning_analysis_mode = excluded.morning_analysis_mode,
            morning_ai_calls = excluded.morning_ai_calls,
            morning_summary = excluded.morning_summary,
            motivation_note = excluded.motivation_note,
            status = excluded.status,
            updated_at = excluded.updated_at`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_date,
          row.timezone,
          row.morning_started_at,
          row.is_late_start ? 1 : 0,
          row.energy_mode,
          row.available_minutes,
          JSON.stringify(row.conflicts),
          JSON.stringify(row.data_freshness),
          row.morning_analysis_mode,
          row.morning_ai_calls,
          row.morning_summary,
          row.motivation_note,
          row.status,
          row.created_at,
          row.updated_at
        )
        .run();
      return row;
    },

    async claimDailyCycleMorningStart({ ownerId, kstDate, claimToken, nowIso, staleBeforeIso }) {
      const id = generateId("dcy");
      const freshJson = JSON.stringify({
        morning_claim: { token: claimToken, state: "in_progress", claimed_at: nowIso }
      });
      const ins = await db
        .prepare(
          `INSERT OR IGNORE INTO daily_cycles (
            id, owner_id, kst_date, timezone, status, data_freshness_json, created_at, updated_at
          ) VALUES (?, ?, ?, 'Asia/Seoul', 'not_started', ?, ?, ?)`
        )
        .bind(id, ownerId, kstDate, freshJson, nowIso, nowIso)
        .run();

      if (Number(ins?.meta?.changes || 0) === 1) {
        const created = await this.getDailyCycle({ ownerId, kstDate });
        return { claimed: true, state: "claimed", cycle: created };
      }

      const existing = await this.getDailyCycle({ ownerId, kstDate });
      if (!existing) {
        return { claimed: false, state: "in_progress", cycle: null };
      }
      if (existing.status === "started") {
        return { claimed: false, state: "already_started", cycle: existing };
      }
      const mc = existing.data_freshness?.morning_claim;
      if (mc?.state === "uncertain" || (mc?.state === "ai_dispatched" && String(mc.claimed_at || "") <= staleBeforeIso)) {
        return { claimed: false, state: "uncertain_fallback", cycle: existing };
      }
      if ((mc?.state === "in_progress" || mc?.state === "ai_dispatched") && String(mc.claimed_at || "") > staleBeforeIso) {
        return { claimed: false, state: "in_progress", cycle: existing };
      }

      const nextFreshJson = JSON.stringify({
        ...(existing.data_freshness || {}),
        morning_claim: { token: claimToken, state: "in_progress", claimed_at: nowIso }
      });
      const upd = await db
        .prepare(
          `UPDATE daily_cycles
           SET data_freshness_json = ?, updated_at = ?
           WHERE owner_id = ? AND kst_date = ?
             AND status = 'not_started'
             AND (
               json_extract(data_freshness_json, '$.morning_claim.state') IS NULL
               OR json_extract(data_freshness_json, '$.morning_claim.state') = 'pre_call_failed'
               OR (
                 json_extract(data_freshness_json, '$.morning_claim.state') = 'in_progress'
                 AND json_extract(data_freshness_json, '$.morning_claim.claimed_at') <= ?
               )
             )`
        )
        .bind(nextFreshJson, nowIso, ownerId, kstDate, staleBeforeIso)
        .run();

      const after = await this.getDailyCycle({ ownerId, kstDate });
      if (Number(upd?.meta?.changes || 0) === 1) {
        return { claimed: true, state: "claimed", cycle: after };
      }
      return {
        claimed: false,
        state: after?.status === "started" ? "already_started" : "in_progress",
        cycle: after
      };
    },

    async updateDailyCycleClaimState({ ownerId, kstDate, claimToken, state, nowIso }) {
      const existing = await this.getDailyCycle({ ownerId, kstDate });
      if (!existing) return false;
      const nextFresh = {
        ...(existing.data_freshness || {}),
        morning_claim: {
          token: claimToken,
          state,
          claimed_at: existing.data_freshness?.morning_claim?.claimed_at || nowIso,
          updated_at: nowIso
        }
      };
      await db
        .prepare("UPDATE daily_cycles SET data_freshness_json = ?, updated_at = ? WHERE owner_id = ? AND kst_date = ?")
        .bind(JSON.stringify(nextFresh), nowIso, ownerId, kstDate)
        .run();
      return true;
    },

    async listDailyCoreTasks({ ownerId, kstDate }) {
      const res = await db
        .prepare("SELECT * FROM daily_core_tasks WHERE owner_id = ? AND kst_date = ? ORDER BY created_at ASC")
        .bind(ownerId, kstDate)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        cycle_id: row.cycle_id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        source_kind: row.source_kind,
        source_ref_id: row.source_ref_id,
        title: row.title,
        selection_reason: row.selection_reason,
        start_time_kst: row.start_time_kst,
        estimated_minutes: Number(row.estimated_minutes || 30),
        steps: safeParseJson(row.steps_json, []),
        reduced_fallback: safeParseJson(row.reduced_fallback_json, {}),
        done_criteria: row.done_criteria,
        is_lite_mode: Boolean(row.is_lite_mode),
        approval_status: row.approval_status,
        execution_status: row.execution_status,
        created_at: row.created_at,
        updated_at: row.updated_at
      }));
    },

    async saveDailyCoreTask({ ownerId, cycleId, kstDate, task = {}, nowIso }) {
      const id = task.id || generateId("dct");
      const row = {
        id,
        cycle_id: cycleId,
        owner_id: ownerId,
        kst_date: kstDate,
        source_kind: ["google_event", "google_task", "goal", "recovery_task", "new_candidate"].includes(task.source_kind)
          ? task.source_kind
          : "new_candidate",
        source_ref_id: task.source_ref_id ? String(task.source_ref_id) : null,
        title: String(task.title || "오늘의 핵심 행동").slice(0, 200),
        selection_reason: String(task.selection_reason || "").slice(0, 400),
        start_time_kst: String(task.start_time_kst || "").slice(0, 32),
        estimated_minutes: Math.max(5, Math.min(480, Math.floor(Number(task.estimated_minutes) || 30))),
        steps: Array.isArray(task.steps) ? task.steps : [],
        reduced_fallback:
          task.reduced_fallback && typeof task.reduced_fallback === "object" ? task.reduced_fallback : {},
        done_criteria: String(task.done_criteria || "").slice(0, 300),
        is_lite_mode: Boolean(task.is_lite_mode),
        approval_status: ["candidate", "approved", "rejected", "deferred"].includes(task.approval_status)
          ? task.approval_status
          : "candidate",
        execution_status: ["pending", "in_progress", "completed", "paused", "deferred"].includes(task.execution_status)
          ? task.execution_status
          : "pending",
        created_at: nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO daily_core_tasks (
            id, cycle_id, owner_id, kst_date, source_kind, source_ref_id, title,
            selection_reason, start_time_kst, estimated_minutes, steps_json,
            reduced_fallback_json, done_criteria, is_lite_mode, approval_status,
            execution_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.cycle_id,
          row.owner_id,
          row.kst_date,
          row.source_kind,
          row.source_ref_id,
          row.title,
          row.selection_reason,
          row.start_time_kst,
          row.estimated_minutes,
          JSON.stringify(row.steps),
          JSON.stringify(row.reduced_fallback),
          row.done_criteria,
          row.is_lite_mode ? 1 : 0,
          row.approval_status,
          row.execution_status,
          row.created_at,
          row.updated_at
        )
        .run();
      return row;
    },



    async updateDailyCoreTask({ taskId, ownerId, patch = {}, nowIso, expectedUpdatedAt }) {
      const row = await db.prepare("SELECT * FROM daily_core_tasks WHERE id = ?").bind(taskId).first();
      if (!row) return { ok: false, status: 404, code: "CORE_TASK_NOT_FOUND", task: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "CORE_TASK_FORBIDDEN", task: null };
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== row.updated_at) return versionConflict();
      const next = {
        id: row.id,
        cycle_id: row.cycle_id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        source_kind: row.source_kind,
        source_ref_id: row.source_ref_id,
        title: patch.title !== undefined ? String(patch.title).slice(0, 200) : row.title,
        selection_reason: row.selection_reason,
        start_time_kst: patch.start_time_kst !== undefined ? String(patch.start_time_kst).slice(0, 32) : row.start_time_kst,
        estimated_minutes:
          patch.estimated_minutes !== undefined
            ? Math.max(5, Math.min(480, Math.floor(Number(patch.estimated_minutes) || 30)))
            : Number(row.estimated_minutes || 30),
        steps: Array.isArray(patch.steps) ? patch.steps : safeParseJson(row.steps_json, []),
        reduced_fallback: safeParseJson(row.reduced_fallback_json, {}),
        done_criteria: patch.done_criteria !== undefined ? String(patch.done_criteria).slice(0, 300) : row.done_criteria,
        is_lite_mode: patch.is_lite_mode !== undefined ? Boolean(patch.is_lite_mode) : Boolean(row.is_lite_mode),
        approval_status: ["candidate", "approved", "rejected", "deferred"].includes(patch.approval_status)
          ? patch.approval_status
          : row.approval_status,
        execution_status: ["pending", "in_progress", "completed", "paused", "deferred"].includes(patch.execution_status)
          ? patch.execution_status
          : row.execution_status,
        created_at: row.created_at,
        updated_at: nextTimestamp(row.updated_at, nowIso)
      };
      const result = await db
        .prepare(
          `UPDATE daily_core_tasks SET
            title = ?, start_time_kst = ?, estimated_minutes = ?, steps_json = ?,
            done_criteria = ?, is_lite_mode = ?, approval_status = ?, execution_status = ?, updated_at = ?
           WHERE id = ? AND owner_id = ? AND updated_at = ?`
        )
        .bind(
          next.title,
          next.start_time_kst,
          next.estimated_minutes,
          JSON.stringify(next.steps),
          next.done_criteria,
          next.is_lite_mode ? 1 : 0,
          next.approval_status,
          next.execution_status,
          next.updated_at,
          taskId,
          ownerId,
          row.updated_at
        )
        .run();
      if (result.meta.changes !== 1) return versionConflict();
      return { ok: true, status: 200, code: "CORE_TASK_UPDATED", task: next };
    },

    async listRecentDailyCycles({ ownerId, limit = 7 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 7), 30);
      const res = await db
        .prepare("SELECT * FROM daily_cycles WHERE owner_id = ? ORDER BY kst_date DESC LIMIT ?")
        .bind(ownerId, clamped)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        timezone: row.timezone,
        morning_started_at: row.morning_started_at,
        is_late_start: Boolean(row.is_late_start),
        energy_mode: row.energy_mode,
        available_minutes: Number(row.available_minutes || 0),
        conflicts: safeParseJson(row.conflicts_json, []),
        data_freshness: safeParseJson(row.data_freshness_json, {}),
        morning_analysis_mode: row.morning_analysis_mode,
        morning_ai_calls: Number(row.morning_ai_calls || 0),
        morning_summary: row.morning_summary || "",
        motivation_note: row.motivation_note || "",
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at
      }));
    },

    async getDailyReview({ ownerId, kstDate }) {
      const row = await db
        .prepare("SELECT * FROM daily_reviews WHERE owner_id = ? AND kst_date = ?")
        .bind(ownerId, kstDate)
        .first();
      if (!row) return null;
      return {
        id: row.id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        status: row.status,
        confirmed_outcomes: safeParseJson(row.confirmed_outcomes_json, []),
        achievements_text: row.achievements_text || "",
        difficulties_text: row.difficulties_text || "",
        helpful_methods_text: row.helpful_methods_text || "",
        incomplete_reason: row.incomplete_reason || "",
        next_day_handoff_note: row.next_day_handoff_note || "",
        linked_memo_ids: safeParseJson(row.linked_memo_ids_json, []),
        created_candidate_ids: safeParseJson(row.created_candidate_ids_json, []),
        goodnight_mode: row.goodnight_mode || "deterministic_fallback",
        goodnight_message: row.goodnight_message || "",
        created_at: row.created_at,
        updated_at: row.updated_at
      };
    },

    async getLatestDailyReviewBefore({ ownerId, beforeKstDate }) {
      const row = await db
        .prepare("SELECT * FROM daily_reviews WHERE owner_id = ? AND kst_date < ? ORDER BY kst_date DESC LIMIT 1")
        .bind(ownerId, beforeKstDate)
        .first();
      if (!row) return null;
      return {
        id: row.id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        status: row.status,
        confirmed_outcomes: safeParseJson(row.confirmed_outcomes_json, []),
        achievements_text: row.achievements_text || "",
        difficulties_text: row.difficulties_text || "",
        helpful_methods_text: row.helpful_methods_text || "",
        incomplete_reason: row.incomplete_reason || "",
        next_day_handoff_note: row.next_day_handoff_note || "",
        linked_memo_ids: safeParseJson(row.linked_memo_ids_json, []),
        created_candidate_ids: safeParseJson(row.created_candidate_ids_json, []),
        goodnight_mode: row.goodnight_mode || "deterministic_fallback",
        goodnight_message: row.goodnight_message || "",
        created_at: row.created_at,
        updated_at: row.updated_at
      };
    },

    async listRecentDailyReviews({ ownerId, limit = 30 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 60);
      const res = await db
        .prepare("SELECT * FROM daily_reviews WHERE owner_id = ? ORDER BY kst_date DESC LIMIT ?")
        .bind(ownerId, clamped)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        kst_date: row.kst_date,
        status: row.status,
        confirmed_outcomes: safeParseJson(row.confirmed_outcomes_json, []),
        achievements_text: row.achievements_text || "",
        difficulties_text: row.difficulties_text || "",
        helpful_methods_text: row.helpful_methods_text || "",
        incomplete_reason: row.incomplete_reason || "",
        next_day_handoff_note: row.next_day_handoff_note || "",
        linked_memo_ids: safeParseJson(row.linked_memo_ids_json, []),
        created_candidate_ids: safeParseJson(row.created_candidate_ids_json, []),
        goodnight_mode: row.goodnight_mode || "deterministic_fallback",
        goodnight_message: row.goodnight_message || "",
        created_at: row.created_at,
        updated_at: row.updated_at
      }));
    },

    async upsertDailyReview({ ownerId, kstDate, data = {}, nowIso }) {
      const existing = await this.getDailyReview({ ownerId, kstDate });
      const id = existing?.id || generateId("drv");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: kstDate,
        status: ["completed", "skipped", "snoozed"].includes(data.status)
          ? data.status
          : existing?.status || "completed",
        confirmed_outcomes: Array.isArray(data.confirmed_outcomes)
          ? data.confirmed_outcomes
          : existing?.confirmed_outcomes || [],
        achievements_text:
          data.achievements_text !== undefined
            ? String(data.achievements_text).slice(0, 800)
            : existing?.achievements_text || "",
        difficulties_text:
          data.difficulties_text !== undefined
            ? String(data.difficulties_text).slice(0, 800)
            : existing?.difficulties_text || "",
        helpful_methods_text:
          data.helpful_methods_text !== undefined
            ? String(data.helpful_methods_text).slice(0, 800)
            : existing?.helpful_methods_text || "",
        incomplete_reason:
          data.incomplete_reason !== undefined
            ? String(data.incomplete_reason).slice(0, 400)
            : existing?.incomplete_reason || "",
        next_day_handoff_note:
          data.next_day_handoff_note !== undefined
            ? String(data.next_day_handoff_note).slice(0, 600)
            : existing?.next_day_handoff_note || "",
        linked_memo_ids: Array.isArray(data.linked_memo_ids)
          ? [...new Set([...(existing?.linked_memo_ids || []), ...data.linked_memo_ids.map(String)])]
          : existing?.linked_memo_ids || [],
        created_candidate_ids: Array.isArray(data.created_candidate_ids)
          ? [...new Set([...(existing?.created_candidate_ids || []), ...data.created_candidate_ids.map(String)])]
          : existing?.created_candidate_ids || [],
        goodnight_mode:
          data.goodnight_mode === "cloud_ai"
            ? "cloud_ai"
            : data.goodnight_mode === "deterministic_fallback"
              ? "deterministic_fallback"
              : existing?.goodnight_mode || "deterministic_fallback",
        goodnight_message:
          data.goodnight_message !== undefined
            ? String(data.goodnight_message).slice(0, 800)
            : existing?.goodnight_message || "",
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO daily_reviews (
            id, owner_id, kst_date, status, confirmed_outcomes_json,
            achievements_text, difficulties_text, helpful_methods_text,
            incomplete_reason, next_day_handoff_note, linked_memo_ids_json,
            created_candidate_ids_json, goodnight_mode, goodnight_message,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner_id, kst_date) DO UPDATE SET
            status = excluded.status,
            confirmed_outcomes_json = excluded.confirmed_outcomes_json,
            achievements_text = excluded.achievements_text,
            difficulties_text = excluded.difficulties_text,
            helpful_methods_text = excluded.helpful_methods_text,
            incomplete_reason = excluded.incomplete_reason,
            next_day_handoff_note = excluded.next_day_handoff_note,
            linked_memo_ids_json = excluded.linked_memo_ids_json,
            created_candidate_ids_json = excluded.created_candidate_ids_json,
            goodnight_mode = excluded.goodnight_mode,
            goodnight_message = excluded.goodnight_message,
            updated_at = excluded.updated_at`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_date,
          row.status,
          JSON.stringify(row.confirmed_outcomes),
          row.achievements_text,
          row.difficulties_text,
          row.helpful_methods_text,
          row.incomplete_reason,
          row.next_day_handoff_note,
          JSON.stringify(row.linked_memo_ids),
          JSON.stringify(row.created_candidate_ids),
          row.goodnight_mode,
          row.goodnight_message,
          row.created_at,
          row.updated_at
        )
        .run();
      return row;
    },



    // --- Stage 2 S2-M4 & S2-M5 (D1) ---
    async listProactiveEvents({ ownerId, kstDate = null }) {
      const res = kstDate
        ? await db
            .prepare("SELECT * FROM proactive_events WHERE owner_id = ? AND kst_date = ? ORDER BY created_at DESC LIMIT 100")
            .bind(ownerId, kstDate)
            .all()
        : await db
            .prepare("SELECT * FROM proactive_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100")
            .bind(ownerId)
            .all();
      return res?.results || [];
    },

    async saveProactiveEvent({ ownerId, event, nowIso }) {
      const id = generateId("pev");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: String(event.kst_date || nowIso.slice(0, 10)),
        event_type: String(event.event_type || "general_nudge").slice(0, 64),
        channel: String(event.channel || "web").slice(0, 32),
        dedup_key: String(event.dedup_key || id).slice(0, 160),
        is_essential: event.is_essential ? 1 : 0,
        decision: String(event.decision || "allow").slice(0, 48),
        reason_code: String(event.reason_code || "ALLOWED").slice(0, 64),
        title: String(event.title || "").slice(0, 160),
        summary: String(event.summary || "").slice(0, 400),
        status: event.status ? String(event.status).slice(0, 32) : (event.decision === "allow" ? "active" : "suppressed"),
        snoozed_until: event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null,
        feedback: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT OR IGNORE INTO proactive_events (
            id, owner_id, kst_date, event_type, channel, dedup_key, is_essential,
            decision, reason_code, title, summary, status, snoozed_until, feedback, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_date,
          row.event_type,
          row.channel,
          row.dedup_key,
          row.is_essential,
          row.decision,
          row.reason_code,
          row.title,
          row.summary,
          row.status,
          row.snoozed_until,
          row.feedback,
          row.created_at,
          row.updated_at
        )
        .run();
      return row;
    },



    async upsertProactiveEventByDedup({ ownerId, event, nowIso }) {
      const id = generateId("pev");
      const dedupKey = String(event.dedup_key || id).slice(0, 160);
      const row = {
        id,
        owner_id: ownerId,
        kst_date: String(event.kst_date || nowIso.slice(0, 10)),
        event_type: String(event.event_type || "general_nudge").slice(0, 64),
        channel: String(event.channel || "web").slice(0, 32),
        dedup_key: dedupKey,
        is_essential: event.is_essential ? 1 : 0,
        decision: String(event.decision || "allow").slice(0, 48),
        reason_code: String(event.reason_code || "ALLOWED").slice(0, 64),
        title: String(event.title || "").slice(0, 160),
        summary: String(event.summary || "").slice(0, 400),
        status: event.status ? String(event.status).slice(0, 32) : (event.decision === "allow" ? "active" : "suppressed"),
        snoozed_until: event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null,
        feedback: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO proactive_events (
            id, owner_id, kst_date, event_type, channel, dedup_key, is_essential,
            decision, reason_code, title, summary, status, snoozed_until, feedback, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner_id, dedup_key) DO UPDATE SET
            channel = excluded.channel,
            decision = excluded.decision,
            reason_code = excluded.reason_code,
            title = excluded.title,
            summary = excluded.summary,
            status = excluded.status,
            snoozed_until = excluded.snoozed_until,
            updated_at = excluded.updated_at`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_date,
          row.event_type,
          row.channel,
          row.dedup_key,
          row.is_essential,
          row.decision,
          row.reason_code,
          row.title,
          row.summary,
          row.status,
          row.snoozed_until,
          row.feedback,
          row.created_at,
          row.updated_at
        )
        .run();
      const saved = await db
        .prepare("SELECT * FROM proactive_events WHERE owner_id = ? AND dedup_key = ?")
        .bind(ownerId, dedupKey)
        .first();
      return saved || row;
    },

    async updateProactiveEventAction({ eventId, ownerId, action, snoozedUntil = null, feedback = null, nowIso }) {
      const row = await db.prepare("SELECT * FROM proactive_events WHERE id = ?").bind(eventId).first();
      if (!row) return { ok: false, status: 404, code: "PROACTIVE_EVENT_NOT_FOUND", event: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "PROACTIVE_EVENT_FORBIDDEN", event: null };
      let nextStatus = row.status;
      let nextSnooze = row.snoozed_until;
      let nextFeedback = row.feedback;
      if (action === "snooze") {
        nextStatus = "snoozed";
        nextSnooze = snoozedUntil ? String(snoozedUntil).slice(0, 40) : null;
      } else if (action === "dismiss") {
        nextStatus = "dismissed";
      } else if (action === "feedback" && feedback) {
        nextFeedback = String(feedback).slice(0, 32);
      }
      await db
        .prepare("UPDATE proactive_events SET status = ?, snoozed_until = ?, feedback = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
        .bind(nextStatus, nextSnooze, nextFeedback, nowIso, eventId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "PROACTIVE_EVENT_UPDATED",
        event: { ...row, status: nextStatus, snoozed_until: nextSnooze, feedback: nextFeedback, updated_at: nowIso }
      };
    },

    async saveProactiveCandidate({ ownerId, candidate, nowIso }) {
      const id = generateId("pcnd");
      const row = {
        id,
        owner_id: ownerId,
        source_kind: String(candidate.source_kind || "call_transcript").slice(0, 40),
        source_ref_id: candidate.source_ref_id ? String(candidate.source_ref_id).slice(0, 64) : null,
        candidate_type: String(candidate.candidate_type || "task_candidate").slice(0, 40),
        title: String(candidate.title || "").slice(0, 160),
        due_date_kst: candidate.due_date_kst ? String(candidate.due_date_kst).slice(0, 16) : null,
        due_time_kst: candidate.due_time_kst ? String(candidate.due_time_kst).slice(0, 16) : null,
        review_status: "pending",
        approved_approval_id: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO proactive_candidates (
            id, owner_id, source_kind, source_ref_id, candidate_type, title,
            due_date_kst, due_time_kst, review_status, approved_approval_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.owner_id,
          row.source_kind,
          row.source_ref_id,
          row.candidate_type,
          row.title,
          row.due_date_kst,
          row.due_time_kst,
          row.review_status,
          row.approved_approval_id,
          row.created_at,
          row.updated_at
        )
        .run();
      return row;
    },



    async listProactiveCandidates({ ownerId, reviewStatus = null }) {
      const res = reviewStatus
        ? await db
            .prepare("SELECT * FROM proactive_candidates WHERE owner_id = ? AND review_status = ? ORDER BY created_at DESC LIMIT 100")
            .bind(ownerId, reviewStatus)
            .all()
        : await db
            .prepare("SELECT * FROM proactive_candidates WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100")
            .bind(ownerId)
            .all();
      return res?.results || [];
    },

    async getProactiveCandidate({ candidateId, ownerId }) {
      const row = await db
        .prepare("SELECT * FROM proactive_candidates WHERE id = ? AND owner_id = ?")
        .bind(candidateId, ownerId)
        .first();
      return row || null;
    },

    async reviewProactiveCandidate({ candidateId, ownerId, reviewStatus, approvedApprovalId = null, patch = null, nowIso }) {
      const row = await db.prepare("SELECT * FROM proactive_candidates WHERE id = ?").bind(candidateId).first();
      if (!row) return { ok: false, status: 404, code: "PROACTIVE_CANDIDATE_NOT_FOUND", candidate: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "PROACTIVE_CANDIDATE_FORBIDDEN", candidate: null };
      if (row.review_status !== "pending") {
        return { ok: false, status: 409, code: "PROACTIVE_CANDIDATE_ALREADY_REVIEWED", candidate: row };
      }
      const nextStatus = reviewStatus === "approved" ? "approved" : "rejected";
      const nextTitle =
        patch?.title !== undefined && String(patch.title).trim()
          ? String(patch.title).trim().slice(0, 160)
          : row.title;
      const nextDueDate =
        patch && patch.due_date_kst !== undefined
          ? (patch.due_date_kst ? String(patch.due_date_kst).slice(0, 16) : null)
          : row.due_date_kst;
      const nextDueTime =
        patch && patch.due_time_kst !== undefined
          ? (patch.due_time_kst ? String(patch.due_time_kst).slice(0, 16) : null)
          : row.due_time_kst;
      const nextType =
        patch?.candidate_type && ["schedule_candidate", "task_candidate"].includes(patch.candidate_type)
          ? patch.candidate_type
          : row.candidate_type;
      const nextRef =
        patch && patch.source_ref_id !== undefined
          ? (patch.source_ref_id ? String(patch.source_ref_id).slice(0, 64) : null)
          : row.source_ref_id;

      await db
        .prepare(
          "UPDATE proactive_candidates SET title = ?, due_date_kst = ?, due_time_kst = ?, candidate_type = ?, source_ref_id = ?, review_status = ?, approved_approval_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(nextTitle, nextDueDate, nextDueTime, nextType, nextRef, nextStatus, approvedApprovalId || null, nowIso, candidateId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "PROACTIVE_CANDIDATE_REVIEWED",
        candidate: {
          ...row,
          title: nextTitle,
          due_date_kst: nextDueDate,
          due_time_kst: nextDueTime,
          candidate_type: nextType,
          source_ref_id: nextRef,
          review_status: nextStatus,
          approved_approval_id: approvedApprovalId || null,
          updated_at: nowIso
        }
      };
    },

    async recordAiRouterLog({ ownerId, kstMonth, logEntry }) {
      const id = generateId("arl");
      const row = {
        id,
        owner_id: ownerId,
        kst_month: String(kstMonth || String(logEntry.ts || "").slice(0, 7)),
        route: String(logEntry.route || "deterministic_code").slice(0, 40),
        provider: String(logEntry.provider || "none").slice(0, 40),
        task_type: String(logEntry.task_type || "unknown").slice(0, 64),
        reason_code: String(logEntry.reason_code || "UNKNOWN").slice(0, 64),
        estimated_cost_cents: Math.max(0, Math.floor(Number(logEntry.estimated_cost_cents) || 0)),
        input_hash: String(logEntry.input_hash || "").slice(0, 12),
        created_at: String(logEntry.ts || new Date().toISOString())
      };
      await db
        .prepare(
          `INSERT INTO ai_router_logs (
            id, owner_id, kst_month, route, provider, task_type, reason_code, estimated_cost_cents, input_hash, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_month,
          row.route,
          row.provider,
          row.task_type,
          row.reason_code,
          row.estimated_cost_cents,
          row.input_hash,
          row.created_at
        )
        .run();
      return row;
    },



    async getAiRouterMonthlySummary({ ownerId, kstMonth, limit = 20 }) {
      const clamped = Math.min(50, Math.max(1, Number(limit) || 20));
      const allRes = await db
        .prepare("SELECT route, provider, estimated_cost_cents FROM ai_router_logs WHERE owner_id = ? AND kst_month = ?")
        .bind(ownerId, kstMonth)
        .all();
      let spentCents = 0;
      const byProvider = {};
      for (const l of allRes?.results || []) {
        if (l.route === "cloud_ai") {
          spentCents += Number(l.estimated_cost_cents || 0);
          byProvider[l.provider] = (byProvider[l.provider] || 0) + Number(l.estimated_cost_cents || 0);
        }
      }
      const recentRes = await db
        .prepare("SELECT * FROM ai_router_logs WHERE owner_id = ? AND kst_month = ? ORDER BY created_at DESC LIMIT ?")
        .bind(ownerId, kstMonth, clamped)
        .all();
      return {
        kst_month: kstMonth,
        spent_cents: spentCents,
        by_provider: byProvider,
        recent_logs: recentRes?.results || []
      };
    },

    async recordAudit({ layer, requestId, action, decision, code, queryHash = null, nowIso }) {
      await db
        .prepare(
          "INSERT INTO audit_logs (id, layer, request_id, action, decision, code, query_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(generateId("aud"), layer, requestId, action, decision, code, queryHash, nowIso)
        .run();
    },

    async getNowState({ ownerId }) {
      const row = await db
        .prepare("SELECT owner_id, data_json, version, updated_at FROM now_state WHERE owner_id = ?")
        .bind(ownerId)
        .first();
      return row ?? null;
    },

    async saveNowState({ ownerId, expectedVersion, dataJson, nowIso }) {
      let result;
      if (expectedVersion === 0) {
        result = await db
          .prepare(
            "INSERT INTO now_state (owner_id, data_json, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(owner_id) DO NOTHING"
          )
          .bind(ownerId, dataJson, nowIso)
          .run();
      } else {
        result = await db
          .prepare(
            "UPDATE now_state SET data_json = ?, version = version + 1, updated_at = ? WHERE owner_id = ? AND version = ?"
          )
          .bind(dataJson, nowIso, ownerId, expectedVersion)
          .run();
      }
      if (result?.meta?.changes === 1) {
        return { ok: true, version: expectedVersion + 1, data_json: dataJson };
      }
      const current = await db
        .prepare("SELECT version, data_json FROM now_state WHERE owner_id = ?")
        .bind(ownerId)
        .first();
      return {
        ok: false,
        status: 409,
        code: "VERSION_CONFLICT",
        version: current ? Number(current.version) : 0,
        data_json: current ? current.data_json : null
      };
    },

    // Leaves the version alone, so opening one device never conflicts with another.
    async saveNowSeen({ ownerId, seen, nowIso }) {
      await db
        .prepare(
          `INSERT INTO now_state (owner_id, data_json, version, updated_at) VALUES (?, json_object('seen', ?), 1, ?)
           ON CONFLICT(owner_id) DO UPDATE SET data_json = json_set(now_state.data_json, '$.seen', ?)`
        )
        .bind(ownerId, seen, nowIso, seen)
        .run();
    },

    async getNowSnapshot({ ownerId, fromDay, toDay, todayKst }) {
      const stateRow = await db
        .prepare("SELECT version, data_json FROM now_state WHERE owner_id = ?")
        .bind(ownerId)
        .first();
      const summary = await db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN kind = 'done' THEN minutes WHEN kind = 'spend' THEN -minutes ELSE 0 END), 0) AS bank_raw,
             COALESCE(SUM(CASE WHEN kind = 'postpone' AND day_kst = ? THEN 1 ELSE 0 END), 0) AS postponed_today
           FROM now_events
           WHERE owner_id = ? AND undone_at IS NULL`
        )
        .bind(todayKst, ownerId)
        .first();
      const dayRows = await db
        .prepare(
          `SELECT day_kst, kind, counts_today, left_count
           FROM now_events
           WHERE owner_id = ? AND undone_at IS NULL AND day_kst >= ? AND day_kst <= ?
           ORDER BY day_kst ASC, created_at ASC, rowid ASC`
        )
        .bind(ownerId, fromDay, toDay)
        .all();
      return {
        version: stateRow ? Number(stateRow.version) : 0,
        data_json: stateRow ? stateRow.data_json : null,
        bank_minutes: Math.max(0, Number(summary?.bank_raw ?? 0)),
        postponed_today: Number(summary?.postponed_today ?? 0),
        days: aggregateNowDays(dayRows?.results || [])
      };
    },

    async recordNowEvent({ ownerId, event, todayKst, nowIso, postponeLimit = 3 }) {
      const readStats = async () => {
        const row = await db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN kind = 'done' THEN minutes WHEN kind = 'spend' THEN -minutes ELSE 0 END), 0) AS bank_raw,
               COALESCE(SUM(CASE WHEN kind = 'postpone' AND day_kst = ? THEN 1 ELSE 0 END), 0) AS postponed_today
             FROM now_events
             WHERE owner_id = ? AND undone_at IS NULL`
          )
          .bind(todayKst, ownerId)
          .first();
        return {
          bank_minutes: Math.max(0, Number(row?.bank_raw ?? 0)),
          postponed_today: Number(row?.postponed_today ?? 0)
        };
      };

      let result;
      if (event.kind === "postpone") {
        result = await db
          .prepare(
            `INSERT OR IGNORE INTO now_events
               (id, owner_id, day_kst, kind, task_id, title, minutes, counts_today, left_count, reason, created_at, undone_at)
             SELECT ?, ?, ?, 'postpone', ?, ?, 0, 0, ?, '', ?, NULL
             WHERE (
               SELECT COUNT(*) FROM now_events
               WHERE owner_id = ? AND day_kst = ? AND kind = 'postpone' AND undone_at IS NULL
             ) < ?`
          )
          .bind(
            event.id, ownerId, todayKst, event.task_id, event.title, event.left_count ?? null, nowIso,
            ownerId, todayKst, postponeLimit
          )
          .run();
      } else if (event.kind === "spend") {
        result = await db
          .prepare(
            `INSERT OR IGNORE INTO now_events
               (id, owner_id, day_kst, kind, task_id, title, minutes, counts_today, left_count, reason, created_at, undone_at)
             SELECT ?, ?, ?, 'spend', NULL, ?, ?, 0, NULL, '', ?, NULL
             WHERE COALESCE((
               SELECT SUM(CASE WHEN kind = 'done' THEN minutes WHEN kind = 'spend' THEN -minutes ELSE 0 END)
               FROM now_events
               WHERE owner_id = ? AND undone_at IS NULL
             ), 0) >= ?`
          )
          .bind(event.id, ownerId, todayKst, event.title, event.minutes, nowIso, ownerId, event.minutes)
          .run();
      } else {
        result = await db
          .prepare(
            `INSERT OR IGNORE INTO now_events
               (id, owner_id, day_kst, kind, task_id, title, minutes, counts_today, left_count, reason, created_at, undone_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .bind(
            event.id, ownerId, todayKst, event.kind, event.task_id ?? null, event.title,
            event.minutes, event.counts_today, event.left_count ?? null, event.reason, nowIso
          )
          .run();
      }

      if (result?.meta?.changes === 1) {
        const created = await db.prepare("SELECT * FROM now_events WHERE id = ?").bind(event.id).first();
        const stats = await readStats();
        return {
          ok: true,
          status: 201,
          replayed: false,
          event: mapNowEventRow(created),
          bank_minutes: stats.bank_minutes,
          postponed_today: stats.postponed_today
        };
      }

      const existing = await db.prepare("SELECT * FROM now_events WHERE id = ?").bind(event.id).first();
      if (existing) {
        if (existing.owner_id !== ownerId || !sameNowEvent(existing, event)) {
          return { ok: false, status: 409, code: "NOW_EVENT_CONFLICT" };
        }
        const stats = await readStats();
        return {
          ok: true,
          status: 200,
          replayed: true,
          event: mapNowEventRow(existing),
          bank_minutes: stats.bank_minutes,
          postponed_today: stats.postponed_today
        };
      }

      if (event.kind === "postpone") return { ok: false, status: 409, code: "POSTPONE_LIMIT" };
      if (event.kind === "spend") return { ok: false, status: 409, code: "BANK_NOT_ENOUGH" };
      return { ok: false, status: 409, code: "NOW_EVENT_CONFLICT" };
    },

    async undoNowEvent({ ownerId, eventId, todayKst, nowIso }) {
      const existing = await db
        .prepare("SELECT * FROM now_events WHERE id = ? AND owner_id = ?")
        .bind(eventId, ownerId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOW_EVENT_NOT_FOUND" };
      if (existing.undone_at === null || existing.undone_at === undefined) {
        await db
          .prepare("UPDATE now_events SET undone_at = ? WHERE id = ? AND owner_id = ? AND undone_at IS NULL")
          .bind(nowIso, eventId, ownerId)
          .run();
      }
      const updated = await db
        .prepare("SELECT * FROM now_events WHERE id = ? AND owner_id = ?")
        .bind(eventId, ownerId)
        .first();
      const row = await db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN kind = 'done' THEN minutes WHEN kind = 'spend' THEN -minutes ELSE 0 END), 0) AS bank_raw,
             COALESCE(SUM(CASE WHEN kind = 'postpone' AND day_kst = ? THEN 1 ELSE 0 END), 0) AS postponed_today
           FROM now_events
           WHERE owner_id = ? AND undone_at IS NULL`
        )
        .bind(todayKst, ownerId)
        .first();
      return {
        ok: true,
        status: 200,
        event: mapNowEventRow(updated),
        bank_minutes: Math.max(0, Number(row?.bank_raw ?? 0)),
        postponed_today: Number(row?.postponed_today ?? 0)
      };
    }
  };
}
