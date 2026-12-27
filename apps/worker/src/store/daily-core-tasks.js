// The day's core tasks.

import { generateId, safeParseJson, nextTimestamp, versionConflict } from "./shared.js";

export function memoryDailyCoreTasks() {
  return {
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
    }
  };
}

export function d1DailyCoreTasks(db) {
  return {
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
    }
  };
}
