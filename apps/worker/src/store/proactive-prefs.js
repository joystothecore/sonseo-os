// When and how often the app may speak first.

import { safeParseJson } from "./shared.js";

export function memoryProactivePrefs() {
  return {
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
    }
  };
}

export function d1ProactivePrefs(db) {
  return {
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
    }
  };
}
