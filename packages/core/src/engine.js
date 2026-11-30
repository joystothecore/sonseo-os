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
  extractMemoryCandidatesFromText
} from "./nlu.js";

const KST_OFFSET_MS = 9 * 3600 * 1000;
const APPROVAL_TTL_MS = 10 * 60 * 1000; // 10-minute one-time approval TTL

function toKstDate(nowMs) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export { classifyDeterministicIntent, classifyNaturalIntent, extractMemoryCandidatesFromText };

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
        if (status && item.status !== status) continue;
        out.push(structuredClone(item));
      }
      return out.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    },
    async snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso }) {
      const item = byId.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.status === "sent" || item.status === "cancelled") {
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
      item.status = "cancelled";
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_CANCELLED", notification: structuredClone(item) };
    },
    async claimDueNotifications({ ownerId, nowIso }) {
      const nowMs = Date.parse(nowIso);
      const claimed = [];
      for (const item of byId.values()) {
        if (item.owner_id !== ownerId) continue;
        if (item.status !== "scheduled" && item.status !== "snoozed") continue;
        if (Date.parse(item.scheduled_at) <= nowMs) {
          item.status = "sent";
          item.sent_at = nowIso;
          item.updated_at = nowIso;
          claimed.push(structuredClone(item));
        }
      }
      return claimed;
    }
  };
}

export function createCoreEngine({
  memoStore = createInMemoryMemoStore(),
  approvalStore = null,
  notificationStore = null,
  memoryCore = null,
  calendarTasks = null,
  aiRouter = null,
  now = () => Date.now()
} = {}) {
  const approvals = approvalStore || createInMemoryApprovalStore();
  const notifications = notificationStore || createInMemoryNotificationStore();

  async function saveMemo({ ownerId, content, kind = "memo", tags = [], sourceChannel = "web" }) {
    const clean = String(content ?? "").trim();
    if (!clean) {
      return { ok: false, code: "EMPTY_MEMO_CONTENT", memo: null };
    }
    const memo = await memoStore.saveMemo({
      ownerId,
      kind: kind === "idea" ? "idea" : "memo",
      content: clean,
      tags,
      sourceChannel,
      nowIso: new Date(now()).toISOString()
    });
    return { ok: true, code: "MEMO_SAVED", memo };
  }

  async function searchMemos({ ownerId, query = "", limit = 20 }) {
    const memos = await memoStore.searchMemos({ ownerId, query, limit });
    return { ok: true, query: String(query ?? ""), count: memos.length, items: memos };
  }

  async function createApprovalCard({ ownerId, actionType, payload, idempotencyKey = null, ttlMs = APPROVAL_TTL_MS }) {
    const allowedActions = new Set(["calendar_create", "task_create"]);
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
    } else {
      return {
        ok: false,
        status: 500,
        code: "WORKSPACE_WRITE_UNAVAILABLE",
        approval: appr,
        executed: false,
        result: null
      };
    }

    return {
      ok: Boolean(execRes?.ok),
      status: execRes?.ok ? 200 : 400,
      code: execRes?.ok ? "APPROVAL_EXECUTED" : execRes?.code || "EXECUTION_FAILED",
      approval: appr,
      executed: Boolean(execRes?.ok),
      result: execRes
    };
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

  async function listNotifications({ ownerId, status = null }) {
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

  async function dispatchDueNotifications({ ownerId, senderFn = null }) {
    const nowIso = new Date(now()).toISOString();
    const claimed = await notifications.claimDueNotifications({ ownerId, nowIso });
    const deliveries = [];
    for (const notif of claimed) {
      let deliveryStatus = "synthetic_delivered";
      if (typeof senderFn === "function") {
        try {
          const sent = await senderFn(notif);
          deliveryStatus = sent?.ok ? "delivered" : sent?.code || "delivery_failed";
        } catch {
          deliveryStatus = "delivery_exception";
        }
      }
      deliveries.push({
        notification_id: notif.id,
        channel: notif.channel,
        title: notif.title,
        status: deliveryStatus,
        sent_at: notif.sent_at
      });
    }
    return { ok: true, dispatched_count: deliveries.length, deliveries };
  }

  async function buildDailyBriefing({ ownerId, dateKst = toKstDate(now()) } = {}) {
    const events = calendarTasks ? await calendarTasks.listTodayEvents() : [];
    const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
    const goals = calendarTasks ? await calendarTasks.listActiveGoals() : [];
    const recentMemos = ownerId ? await memoStore.searchMemos({ ownerId, query: "", limit: 3 }) : [];
    const pendingApprovals = ownerId ? (await listApprovalCards({ ownerId, status: "pending" })).items : [];
    const focusEvent = events.find((e) => e.isFocus) || events[0] || null;

    const headline = focusEvent
      ? `오늘 핵심 일정은 "${focusEvent.summary}" (${focusEvent.start}~${focusEvent.end})입니다. 한 번에 하나씩 차분히 시작해요.`
      : "오늘 등록된 고정 일정이 없습니다. 가장 가벼운 5분 첫 행동부터 시작해 보세요.";

    return {
      ok: true,
      mode: "deterministic_zero_cost",
      aiCalled: false,
      date_kst: dateKst,
      headline,
      focus_event: focusEvent,
      events,
      tasks,
      goals,
      recent_memos: recentMemos,
      pending_approvals_count: pendingApprovals.length
    };
  }

  async function getRecoveryCard() {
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
    maxSensitivity = "personal"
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
        const open = (await listNotifications({ ownerId, status: "scheduled" })).items;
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
        const open = (await listNotifications({ ownerId, status: "scheduled" })).items;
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
      const briefing = await buildDailyBriefing({ ownerId });
      const eventLines = briefing.events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 일정 없음";
      const taskLines = briefing.tasks.map((t) => `- ${t.title}`).join("\n") || "- 할 일 없음";
      return {
        ok: true,
        code: "BRIEFING_OK",
        intent,
        reply: `[아침 브리핑 · ${briefing.date_kst} · AI 미호출]\n${briefing.headline}\n\n[일정]\n${eventLines}\n\n[할 일]\n${taskLines}`,
        data: briefing,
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
          ? mem.verified_items.map((item, idx) => `${idx + 1}. (${item.category}) ${item.value}`).join("\n")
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
          : { category: "profile_preference", subject: "self", attribute: "chat_note", value: payload };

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
      const card = await getRecoveryCard();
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

    const personalizationRes = memoryCore
      ? await searchMemory({
          query: payload,
          maxItems: 3,
          maxSensitivity: isExternalProvider ? "non_sensitive" : maxSensitivity,
          targetSurface: isExternalProvider ? "external_ai" : "local_owner"
        })
      : { ok: true, degraded: false, verified_items: [], needs_confirmation_items: [] };

    const approvedContextItems = personalizationRes.ok ? personalizationRes.verified_items : [];
    const contextSummary =
      approvedContextItems.length > 0
        ? approvedContextItems.map((item) => `- (${item.category}) ${item.value}`).join("\n")
        : "";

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
            degraded: Boolean(personalizationRes.degraded),
            fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
            data: {
              approved_memory_used: approvedContextItems,
              extracted_candidates: extractedCandidates,
              memory_degraded: Boolean(personalizationRes.degraded)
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
    rejectCard,
    scheduleNotification,
    listNotifications,
    snoozeNotification,
    cancelNotification,
    dispatchDueNotifications,
    buildDailyBriefing,
    getRecoveryCard,
    searchMemory,
    submitMemoryCandidate,
    handleChatTurn
  };
}
