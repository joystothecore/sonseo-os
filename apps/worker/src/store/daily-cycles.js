// How each day started.

import { generateId, safeParseJson } from "./shared.js";

export function memoryDailyCycles() {
  return {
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

    async listRecentDailyCycles({ ownerId, limit = 7 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 7), 30);
      const list = [];
      for (const row of (this._dailyCycles || new Map()).values()) {
        if (row.owner_id === ownerId) list.push(structuredClone(row));
      }
      return list.sort((a, b) => b.kst_date.localeCompare(a.kst_date)).slice(0, clamped);
    }
  };
}

export function d1DailyCycles(db) {
  return {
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
    }
  };
}
