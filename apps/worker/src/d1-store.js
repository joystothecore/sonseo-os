/**
 * SONSEO OS — Cloudflare D1 Operational State Store (M1-01 + M2-01..M2-04)
 *
 * Uses real Cloudflare D1 SQL queries when `env.DB` is bound (local wrangler dev / production),
 * and provides a contract-identical in-memory store for isolated unit tests.
 * All D1 queries are 100% parameterized.
 */

import { included, orderKey } from "./owner-export.js";
import { d1Approvals, memoryApprovals } from "./store/approvals.js";
import { d1ContextSharing, memoryContextSharing } from "./store/context-sharing.js";
import { d1DailyCoreTasks, memoryDailyCoreTasks } from "./store/daily-core-tasks.js";
import { d1DailyCycles, memoryDailyCycles } from "./store/daily-cycles.js";
import { d1DailyReviews, memoryDailyReviews } from "./store/daily-reviews.js";
import { d1Goals, memoryGoals } from "./store/goals.js";
import { d1Logs, memoryLogs } from "./store/logs.js";
import { d1Memos, memoryMemos } from "./store/memos.js";
import { d1Notifications, memoryNotifications } from "./store/notifications.js";
import { d1RecoverySessions, memoryRecoverySessions } from "./store/recovery-sessions.js";
import { d1RecoveryTasks, memoryRecoveryTasks } from "./store/recovery-tasks.js";
import { d1Sessions, memorySessions } from "./store/sessions.js";
import { d1Timers, memoryTimers } from "./store/timers.js";
import { generateId, safeParseJson } from "./store/shared.js";

function memoryRows(collection, ownerId) {
  const rows = [...(collection?.values() ?? [])].filter(row => row.owner_id === ownerId);
  return rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (value && typeof value === "object") return [key + "_json", JSON.stringify(value)];
    return [key, typeof value === "boolean" ? Number(value) : value];
  })));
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
  const state = {
    sessions,
    messages,
    memos,
    memoRequests,
    approvals,
    approvalByIdem,
    notifications,
    notificationByIdem,
    telegramUpdates,
    goals,
    recoveryTasks,
    nowStates,
    nowEvents,
    nowEventOrder,
    auditLogs,
    usageEvents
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

    async recordUsageEvent(event) {
      usageEvents.push({ ...event });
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
