// Evening reviews.

import { generateId, safeParseJson } from "./shared.js";

export function memoryDailyReviews() {
  return {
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
    }
  };
}

export function d1DailyReviews(db) {
  return {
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
    }
  };
}
