/**
 * SONSEO OS — Cloudflare D1 Operational State Store (M1-01 + M2-01..M2-04)
 *
 * Uses real Cloudflare D1 SQL queries when `env.DB` is bound (local wrangler dev / production),
 * and provides a contract-identical in-memory store for isolated unit tests.
 * All D1 queries are 100% parameterized.
 */

import { included, orderKey } from "./owner-export.js";
import { d1AiUsage, memoryAiUsage } from "./store/ai-usage.js";
import { d1Approvals, memoryApprovals } from "./store/approvals.js";
import { d1ContextSharing, memoryContextSharing } from "./store/context-sharing.js";
import { d1DailyCoreTasks, memoryDailyCoreTasks } from "./store/daily-core-tasks.js";
import { d1DailyCycles, memoryDailyCycles } from "./store/daily-cycles.js";
import { d1DailyReviews, memoryDailyReviews } from "./store/daily-reviews.js";
import { d1Goals, memoryGoals } from "./store/goals.js";
import { d1Logs, memoryLogs } from "./store/logs.js";
import { d1Memos, memoryMemos } from "./store/memos.js";
import { d1Notifications, memoryNotifications } from "./store/notifications.js";
import { d1ProactiveCandidates, memoryProactiveCandidates } from "./store/proactive-candidates.js";
import { d1ProactiveEvents, memoryProactiveEvents } from "./store/proactive-events.js";
import { d1ProactivePrefs, memoryProactivePrefs } from "./store/proactive-prefs.js";
import { d1RecoverySessions, memoryRecoverySessions } from "./store/recovery-sessions.js";
import { d1RecoveryTasks, memoryRecoveryTasks } from "./store/recovery-tasks.js";
import { d1Sessions, memorySessions } from "./store/sessions.js";
import { d1Timers, memoryTimers } from "./store/timers.js";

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
    ...memoryProactivePrefs(),
    ...memoryProactiveEvents(),
    ...memoryProactiveCandidates(),
    ...memoryAiUsage(state),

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
    ...d1ProactivePrefs(db),
    ...d1ProactiveEvents(db),
    ...d1ProactiveCandidates(db),
    ...d1AiUsage(db),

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
