// Recovery conversations, the action chosen and the feedback.

import { generateId, safeParseJson } from "./shared.js";

export function memoryRecoverySessions() {
  return {
    async createRecoverySession({
      ownerId,
      stallType = "other",
      userInput = "",
      energyMode = "normal",
      linkedGoalId = null,
      referencedMemoryIds = [],
      responseMode = "deterministic_fallback",
      aiProvider = "deterministic",
      guidanceText = "",
      nowIso
    }) {
      if (!this._recoverySessions) this._recoverySessions = [];
      const row = {
        id: generateId("rsess"),
        owner_id: ownerId,
        stall_type: String(stallType),
        user_input: String(userInput || "").slice(0, 600),
        energy_mode: ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal",
        linked_goal_id: linkedGoalId ? String(linkedGoalId) : null,
        referenced_memory_ids: Array.isArray(referencedMemoryIds) ? referencedMemoryIds.map(String) : [],
        response_mode: ["cloud_ai", "deterministic_fallback", "safety_first"].includes(responseMode)
          ? responseMode
          : "deterministic_fallback",
        ai_provider: String(aiProvider || "deterministic"),
        guidance_text: String(guidanceText || "").slice(0, 2000),
        chosen_action_type: "none",
        chosen_action_text: "",
        used_timer: false,
        feedback: null,
        feedback_note: "",
        feedback_candidate_id: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      this._recoverySessions.unshift(row);
      return structuredClone(row);
    },

    async getRecoverySession({ sessionId, ownerId }) {
      const found = (this._recoverySessions || []).find((s) => s.id === sessionId);
      if (!found) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      return { ok: true, status: 200, code: "RECOVERY_SESSION_FOUND", session: structuredClone(found) };
    },

    async listRecoverySessions({ ownerId, limit = 20 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 20), 100);
      return structuredClone(
        (this._recoverySessions || []).filter((s) => s.owner_id === ownerId).slice(0, clamped)
      );
    },

    async updateRecoverySessionChoice({ sessionId, ownerId, actionType, actionText = "", usedTimer = false, nowIso }) {
      const found = (this._recoverySessions || []).find((s) => s.id === sessionId);
      if (!found) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      const allowed = new Set(["none", "tiny_step", "reduce_scope", "rest", "reschedule_candidate", "save_checkpoint"]);
      found.chosen_action_type = allowed.has(actionType) ? actionType : "none";
      found.chosen_action_text = String(actionText || "").slice(0, 400);
      found.used_timer = Boolean(usedTimer);
      found.updated_at = nowIso;
      return { ok: true, status: 200, code: "RECOVERY_CHOICE_SAVED", session: structuredClone(found) };
    },

    async updateRecoverySessionFeedback({ sessionId, ownerId, feedback, feedbackNote = "", feedbackCandidateId = null, nowIso }) {
      const found = (this._recoverySessions || []).find((s) => s.id === sessionId);
      if (!found) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (found.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      const allowed = new Set(["helpful", "not_helpful", "later"]);
      if (feedback !== undefined && feedback !== null) {
        found.feedback = allowed.has(feedback) ? feedback : null;
      }
      if (feedbackNote !== undefined) {
        found.feedback_note = String(feedbackNote || "").slice(0, 400);
      }
      if (feedbackCandidateId) {
        found.feedback_candidate_id = String(feedbackCandidateId);
      }
      found.updated_at = nowIso;
      return { ok: true, status: 200, code: "RECOVERY_FEEDBACK_SAVED", session: structuredClone(found) };
    }
  };
}

export function d1RecoverySessions(db) {
  return {
    async createRecoverySession({
      ownerId,
      stallType = "other",
      userInput = "",
      energyMode = "normal",
      linkedGoalId = null,
      referencedMemoryIds = [],
      responseMode = "deterministic_fallback",
      aiProvider = "deterministic",
      guidanceText = "",
      nowIso
    }) {
      const id = generateId("rsess");
      const safeEnergy = ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal";
      const safeMode = ["cloud_ai", "deterministic_fallback", "safety_first"].includes(responseMode)
        ? responseMode
        : "deterministic_fallback";
      const refIds = Array.isArray(referencedMemoryIds) ? referencedMemoryIds.map(String) : [];
      const cleanInput = String(userInput || "").slice(0, 600);
      const cleanGuidance = String(guidanceText || "").slice(0, 2000);
      await db
        .prepare(
          `INSERT INTO recovery_sessions (
            id, owner_id, stall_type, user_input, energy_mode, linked_goal_id,
            referenced_memory_ids_json, response_mode, ai_provider, guidance_text,
            chosen_action_type, chosen_action_text, used_timer, feedback, feedback_note,
            feedback_candidate_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', '', 0, NULL, '', NULL, ?, ?)`
        )
        .bind(
          id,
          ownerId,
          String(stallType),
          cleanInput,
          safeEnergy,
          linkedGoalId ? String(linkedGoalId) : null,
          JSON.stringify(refIds),
          safeMode,
          String(aiProvider || "deterministic"),
          cleanGuidance,
          nowIso,
          nowIso
        )
        .run();
      return {
        id,
        owner_id: ownerId,
        stall_type: String(stallType),
        user_input: cleanInput,
        energy_mode: safeEnergy,
        linked_goal_id: linkedGoalId ? String(linkedGoalId) : null,
        referenced_memory_ids: refIds,
        response_mode: safeMode,
        ai_provider: String(aiProvider || "deterministic"),
        guidance_text: cleanGuidance,
        chosen_action_type: "none",
        chosen_action_text: "",
        used_timer: false,
        feedback: null,
        feedback_note: "",
        feedback_candidate_id: null,
        created_at: nowIso,
        updated_at: nowIso
      };
    },

    async getRecoverySession({ sessionId, ownerId }) {
      const row = await db
        .prepare("SELECT * FROM recovery_sessions WHERE id = ?")
        .bind(sessionId)
        .first();
      if (!row) return { ok: false, status: 404, code: "RECOVERY_SESSION_NOT_FOUND", session: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "RECOVERY_SESSION_FORBIDDEN", session: null };
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_SESSION_FOUND",
        session: {
          id: row.id,
          owner_id: row.owner_id,
          stall_type: row.stall_type,
          user_input: row.user_input,
          energy_mode: row.energy_mode,
          linked_goal_id: row.linked_goal_id,
          referenced_memory_ids: safeParseJson(row.referenced_memory_ids_json, []),
          response_mode: row.response_mode,
          ai_provider: row.ai_provider,
          guidance_text: row.guidance_text,
          chosen_action_type: row.chosen_action_type,
          chosen_action_text: row.chosen_action_text,
          used_timer: Boolean(row.used_timer),
          feedback: row.feedback,
          feedback_note: row.feedback_note || "",
          feedback_candidate_id: row.feedback_candidate_id,
          created_at: row.created_at,
          updated_at: row.updated_at
        }
      };
    },

    async listRecoverySessions({ ownerId, limit = 20 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 20), 100);
      const res = await db
        .prepare("SELECT * FROM recovery_sessions WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(ownerId, clamped)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        stall_type: row.stall_type,
        user_input: row.user_input,
        energy_mode: row.energy_mode,
        linked_goal_id: row.linked_goal_id,
        referenced_memory_ids: safeParseJson(row.referenced_memory_ids_json, []),
        response_mode: row.response_mode,
        ai_provider: row.ai_provider,
        guidance_text: row.guidance_text,
        chosen_action_type: row.chosen_action_type,
        chosen_action_text: row.chosen_action_text,
        used_timer: Boolean(row.used_timer),
        feedback: row.feedback,
        feedback_note: row.feedback_note || "",
        feedback_candidate_id: row.feedback_candidate_id,
        created_at: row.created_at,
        updated_at: row.updated_at
      }));
    },

    async updateRecoverySessionChoice({ sessionId, ownerId, actionType, actionText = "", usedTimer = false, nowIso }) {
      const existing = await this.getRecoverySession({ sessionId, ownerId });
      if (!existing.ok) return existing;
      const allowed = new Set(["none", "tiny_step", "reduce_scope", "rest", "reschedule_candidate", "save_checkpoint"]);
      const safeType = allowed.has(actionType) ? actionType : "none";
      const safeText = String(actionText || "").slice(0, 400);
      const timerInt = usedTimer ? 1 : 0;
      await db
        .prepare(
          "UPDATE recovery_sessions SET chosen_action_type = ?, chosen_action_text = ?, used_timer = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(safeType, safeText, timerInt, nowIso, sessionId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_CHOICE_SAVED",
        session: {
          ...existing.session,
          chosen_action_type: safeType,
          chosen_action_text: safeText,
          used_timer: Boolean(timerInt),
          updated_at: nowIso
        }
      };
    },

    async updateRecoverySessionFeedback({ sessionId, ownerId, feedback, feedbackNote = "", feedbackCandidateId = null, nowIso }) {
      const existing = await this.getRecoverySession({ sessionId, ownerId });
      if (!existing.ok) return existing;
      const allowed = new Set(["helpful", "not_helpful", "later"]);
      const safeFeedback =
        feedback !== undefined && feedback !== null
          ? allowed.has(feedback)
            ? feedback
            : existing.session.feedback
          : existing.session.feedback;
      const safeNote =
        feedbackNote !== undefined ? String(feedbackNote || "").slice(0, 400) : existing.session.feedback_note;
      const safeCandId = feedbackCandidateId ? String(feedbackCandidateId) : existing.session.feedback_candidate_id;
      await db
        .prepare(
          "UPDATE recovery_sessions SET feedback = ?, feedback_note = ?, feedback_candidate_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
        )
        .bind(safeFeedback, safeNote, safeCandId, nowIso, sessionId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "RECOVERY_FEEDBACK_SAVED",
        session: {
          ...existing.session,
          feedback: safeFeedback,
          feedback_note: safeNote,
          feedback_candidate_id: safeCandId,
          updated_at: nowIso
        }
      };
    }
  };
}
