// Everything exported in the owner's backup.

import { included, orderKey } from "../owner-export.js";
import { mapNowEventRow } from "./now.js";

function memoryRows(collection, ownerId) {
  const rows = [...(collection?.values() ?? [])].filter(row => row.owner_id === ownerId);
  return rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (value && typeof value === "object") return [key + "_json", JSON.stringify(value)];
    return [key, typeof value === "boolean" ? Number(value) : value];
  })));
}

export function memoryBackup({ sessions, messages, memos, memoRequests, notifications, goals, recoveryTasks, nowStates, nowEvents }) {
  return {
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
    }
  };
}

export function d1Backup(db) {
  return {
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
    }
  };
}
