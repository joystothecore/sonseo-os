// Schedule and task candidates found in conversations.

import { generateId } from "./shared.js";

export function memoryProactiveCandidates() {
  return {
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
    }
  };
}

export function d1ProactiveCandidates(db) {
  return {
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
    }
  };
}
