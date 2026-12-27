// Paused work to pick up again.

import { generateId, safeParseJson } from "./shared.js";

export function memoryRecoveryTasks({ recoveryTasks }) {
  return {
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
    }
  };
}

export function d1RecoveryTasks(db) {
  return {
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
    }
  };
}
