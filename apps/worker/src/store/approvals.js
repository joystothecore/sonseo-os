// Requests that wait for the owner to approve them.

import { generateId, safeParseJson } from "./shared.js";

export function memoryApprovals({ approvals, approvalByIdem }) {
  return {
    async createApproval({ ownerId, actionType, payload, idempotencyKey, expiresAtIso, nowIso }) {
      const existingId = approvalByIdem.get(idempotencyKey);
      if (existingId && approvals.has(existingId)) {
        const existing = approvals.get(existingId);
        if (existing.owner_id !== ownerId) {
          return { ok: false, code: "APPROVAL_IDEMPOTENCY_CONFLICT", approval: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", approval: structuredClone(existing) };
      }

      const approval = {
        id: generateId("appr"),
        owner_id: ownerId,
        action_type: String(actionType),
        payload: structuredClone(payload),
        idempotency_key: String(idempotencyKey),
        status: "pending",
        expires_at: expiresAtIso,
        created_at: nowIso,
        resolved_at: null
      };
      approvals.set(approval.id, approval);
      approvalByIdem.set(approval.idempotency_key, approval.id);
      return { ok: true, deduplicated: false, code: "APPROVAL_CREATED", approval: structuredClone(approval) };
    },

    async listApprovals({ ownerId, status = null, nowIso = new Date().toISOString() }) {
      const list = [];
      for (const item of approvals.values()) {
        if (item.owner_id !== ownerId) continue;
        if (item.status === "pending" && Date.parse(item.expires_at) <= Date.parse(nowIso)) {
          item.status = "expired";
          item.resolved_at = nowIso;
        }
        if (status && item.status !== status) continue;
        list.push(structuredClone(item));
      }
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return list;
    },

    async resolveApproval({ approvalId, ownerId, decision, nowIso }) {
      const item = approvals.get(approvalId);
      if (!item) return { ok: false, status: 404, code: "APPROVAL_NOT_FOUND", approval: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "APPROVAL_FORBIDDEN", approval: null };

      if (item.status === "pending" && Date.parse(item.expires_at) <= Date.parse(nowIso)) {
        item.status = "expired";
        item.resolved_at = nowIso;
        return { ok: false, status: 410, code: "APPROVAL_EXPIRED", approval: structuredClone(item) };
      }
      if (item.status !== "pending") {
        return { ok: false, status: 409, code: "APPROVAL_ALREADY_RESOLVED", approval: structuredClone(item) };
      }

      const nextStatus = decision === "approved" ? "approved" : "rejected";
      item.status = nextStatus;
      item.resolved_at = nowIso;
      return { ok: true, status: 200, code: nextStatus === "approved" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED", approval: structuredClone(item) };
    },

    async recordApprovalExecution({ approvalId, ownerId, execution }) {
      const item = approvals.get(approvalId);
      if (item?.owner_id === ownerId) item.payload.execution = structuredClone(execution);
    },

    async reopenApproval({ approvalId, ownerId, status, resolvedAt, expiresAtIso }) {
      const item = approvals.get(approvalId);
      if (item?.owner_id !== ownerId || item.status !== status || item.resolved_at !== resolvedAt) return false;
      delete item.payload.execution;
      Object.assign(item, { status: "pending", expires_at: expiresAtIso, resolved_at: null });
      return true;
    },

    async listCandidateApprovals({ ownerId }) {
      return [...(this._proactiveCandidates || new Map()).values()]
        .filter((c) => c.owner_id === ownerId && approvals.has(c.approved_approval_id))
        .map((c) => structuredClone(approvals.get(c.approved_approval_id)));
    }
  };
}

export function d1Approvals(db) {
  function mapApprovalRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      owner_id: row.owner_id,
      action_type: row.action_type,
      payload: safeParseJson(row.payload_json, {}),
      idempotency_key: row.idempotency_key,
      status: row.status,
      expires_at: row.expires_at,
      created_at: row.created_at,
      resolved_at: row.resolved_at
    };
  }

  return {
    async createApproval({ ownerId, actionType, payload, idempotencyKey, expiresAtIso, nowIso }) {
      const idem = String(idempotencyKey);
      const id = generateId("appr");
      const insertRes = await db
        .prepare(
          "INSERT OR IGNORE INTO approvals (id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, NULL)"
        )
        .bind(id, ownerId, String(actionType), JSON.stringify(payload), idem, expiresAtIso, nowIso)
        .run();

      const inserted = Number(insertRes?.meta?.changes ?? 0);
      if (inserted === 0) {
        const existing = await db
          .prepare(
            "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE idempotency_key = ?"
          )
          .bind(idem)
          .first();
        if (!existing || existing.owner_id !== ownerId) {
          return { ok: false, code: "APPROVAL_IDEMPOTENCY_CONFLICT", approval: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", approval: mapApprovalRow(existing) };
      }

      return {
        ok: true,
        deduplicated: false,
        code: "APPROVAL_CREATED",
        approval: {
          id,
          owner_id: ownerId,
          action_type: String(actionType),
          payload,
          idempotency_key: idem,
          status: "pending",
          expires_at: expiresAtIso,
          created_at: nowIso,
          resolved_at: null
        }
      };
    },

    async listApprovals({ ownerId, status = null, nowIso = new Date().toISOString() }) {
      // Expire overdue pending approvals first
      await db
        .prepare(
          "UPDATE approvals SET status = 'expired', resolved_at = ? WHERE owner_id = ? AND status = 'pending' AND expires_at <= ?"
        )
        .bind(nowIso, ownerId, nowIso)
        .run();

      const res = status
        ? await db
            .prepare(
              "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE owner_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50"
            )
            .bind(ownerId, String(status))
            .all()
        : await db
            .prepare(
              "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50"
            )
            .bind(ownerId)
            .all();
      return (res?.results || []).map(mapApprovalRow);
    },

    async resolveApproval({ approvalId, ownerId, decision, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, action_type, payload_json, idempotency_key, status, expires_at, created_at, resolved_at FROM approvals WHERE id = ?"
        )
        .bind(approvalId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "APPROVAL_NOT_FOUND", approval: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "APPROVAL_FORBIDDEN", approval: null };

      if (existing.status === "pending" && Date.parse(existing.expires_at) <= Date.parse(nowIso)) {
        await db
          .prepare("UPDATE approvals SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'pending'")
          .bind(nowIso, approvalId)
          .run();
        return {
          ok: false,
          status: 410,
          code: "APPROVAL_EXPIRED",
          approval: mapApprovalRow({ ...existing, status: "expired", resolved_at: nowIso })
        };
      }

      if (existing.status !== "pending") {
        return { ok: false, status: 409, code: "APPROVAL_ALREADY_RESOLVED", approval: mapApprovalRow(existing) };
      }

      const nextStatus = decision === "approved" ? "approved" : "rejected";
      // Conditional atomic update guards against concurrent double-approval
      const updateRes = await db
        .prepare(
          "UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ? AND owner_id = ? AND status = 'pending' AND expires_at > ?"
        )
        .bind(nextStatus, nowIso, approvalId, ownerId, nowIso)
        .run();

      const changes = Number(updateRes?.meta?.changes ?? 0);
      if (changes === 0) {
        return { ok: false, status: 409, code: "APPROVAL_ALREADY_RESOLVED", approval: mapApprovalRow(existing) };
      }

      return {
        ok: true,
        status: 200,
        code: nextStatus === "approved" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED",
        approval: mapApprovalRow({ ...existing, status: nextStatus, resolved_at: nowIso })
      };
    },

    async recordApprovalExecution({ approvalId, ownerId, execution }) {
      await db
        .prepare("UPDATE approvals SET payload_json = json_set(payload_json, '$.execution', json(?)) WHERE id = ? AND owner_id = ?")
        .bind(JSON.stringify(execution), approvalId, ownerId)
        .run();
    },

    async reopenApproval({ approvalId, ownerId, status, resolvedAt, expiresAtIso }) {
      const res = await db
        .prepare(
          `UPDATE approvals SET status = 'pending', expires_at = ?, resolved_at = NULL, payload_json = json_remove(payload_json, '$.execution')
           WHERE id = ? AND owner_id = ? AND status = ? AND resolved_at IS ?`
        )
        .bind(expiresAtIso, approvalId, ownerId, status, resolvedAt)
        .run();
      return Number(res?.meta?.changes ?? 0) === 1;
    },

    async listCandidateApprovals({ ownerId }) {
      const res = await db
        .prepare(
          `SELECT a.* FROM proactive_candidates c JOIN approvals a ON a.id = c.approved_approval_id AND a.owner_id = c.owner_id
           WHERE c.owner_id = ? ORDER BY c.created_at DESC LIMIT 100`
        )
        .bind(ownerId)
        .all();
      return (res?.results || []).map(mapApprovalRow);
    }
  };
}
