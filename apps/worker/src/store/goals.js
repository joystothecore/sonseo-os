// Goals.

import { generateId } from "./shared.js";

export function memoryGoals({ goals }) {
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
    }
  };
}

export function d1Goals(db) {
  return {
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
    }
  };
}
