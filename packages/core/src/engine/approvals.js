// Approval cards: nothing is written to Google or to the memories before one is approved.
import { APPROVAL_TTL_MS, toKstDate } from "./shared.js";

export function makeApprovals({ approvals, calendarTasks, memoryCore, now }) {
  async function createApprovalCard({ ownerId, actionType, payload, idempotencyKey = null, ttlMs = APPROVAL_TTL_MS }) {
    const allowedActions = new Set(["calendar_create", "task_create", "memory_correct", "memory_revoke"]);
    if (!allowedActions.has(actionType)) {
      return { ok: false, status: 400, code: "UNSUPPORTED_APPROVAL_ACTION", approval: null };
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { ok: false, status: 400, code: "INVALID_APPROVAL_PAYLOAD", approval: null };
    }
    if (actionType === "calendar_create" && !String(payload.summary ?? "").trim()) {
      return { ok: false, status: 400, code: "EMPTY_EVENT_SUMMARY", approval: null };
    }
    if (actionType === "task_create" && !String(payload.title ?? "").trim()) {
      return { ok: false, status: 400, code: "EMPTY_TASK_TITLE", approval: null };
    }
    if ((actionType === "memory_correct" || actionType === "memory_revoke") && !String(payload.memory_id ?? "").trim()) {
      return { ok: false, status: 400, code: "MISSING_MEMORY_ID", approval: null };
    }
    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    const expiresAtIso = new Date(currentMs + Math.min(Math.max(1000, ttlMs), APPROVAL_TTL_MS)).toISOString();
    const idem =
      idempotencyKey && String(idempotencyKey).trim()
        ? String(idempotencyKey).trim().slice(0, 120)
        : `${actionType}_${ownerId}_${JSON.stringify(payload).slice(0, 80)}_${toKstDate(currentMs)}`;

    const res = await approvals.createApproval({
      ownerId,
      actionType,
      payload,
      idempotencyKey: idem,
      expiresAtIso,
      nowIso
    });
    return { status: res.ok ? (res.deduplicated ? 200 : 201) : 409, ...res };
  }

  async function listApprovalCards({ ownerId, status = null }) {
    const nowIso = new Date(now()).toISOString();
    const items = await approvals.listApprovals({ ownerId, status, nowIso });
    return { ok: true, count: items.length, items };
  }

  async function approveCard({ ownerId, approvalId }) {
    const nowIso = new Date(now()).toISOString();
    const resolved = await approvals.resolveApproval({
      approvalId,
      ownerId,
      decision: "approved",
      nowIso
    });
    if (!resolved.ok) {
      return { ...resolved, executed: false, result: null };
    }

    const appr = resolved.approval;
    // An approved card only means the write was allowed, so keep how the write itself ended.
    const recordExecution = async (ok, code) => {
      try {
        await approvals.recordApprovalExecution?.({ approvalId, ownerId, execution: { ok, code, at: nowIso } });
      } catch {
        // The write is already done. Without a record the result reads as unknown.
      }
    };
    let execRes = null;
    if (appr.action_type === "calendar_create" && calendarTasks?.addApprovedEvent) {
      execRes = await calendarTasks.addApprovedEvent({
        ...appr.payload,
        approvalId: appr.id,
        idempotencyKey: appr.idempotency_key
      });
    } else if (appr.action_type === "task_create" && calendarTasks?.addApprovedTask) {
      execRes = await calendarTasks.addApprovedTask({
        ...appr.payload,
        approvalId: appr.id,
        idempotencyKey: appr.idempotency_key
      });
    } else if (appr.action_type === "memory_correct" && memoryCore?.correctMemory) {
      execRes = await memoryCore.correctMemory({
        memoryId: appr.payload.memory_id,
        newValue: appr.payload.new_value,
        expectedVersion: appr.payload.expected_version ?? null,
        reason: appr.payload.reason || "approved_correction",
        approved: true,
        approvalId: appr.id
      });
    } else if (appr.action_type === "memory_revoke" && memoryCore?.revokeMemory) {
      execRes = await memoryCore.revokeMemory({
        memoryId: appr.payload.memory_id,
        reason: appr.payload.reason || "approved_revocation",
        approved: true,
        approvalId: appr.id
      });
    } else {
      await recordExecution(false, "WORKSPACE_WRITE_UNAVAILABLE");
      return {
        ok: false,
        status: 500,
        code: "WORKSPACE_WRITE_UNAVAILABLE",
        approval: appr,
        executed: false,
        result: null
      };
    }

    await recordExecution(Boolean(execRes?.ok), String(execRes?.code || "EXECUTION_FAILED"));
    return {
      ok: Boolean(execRes?.ok),
      status: execRes?.ok ? 200 : 400,
      code: execRes?.ok ? "APPROVAL_EXECUTED" : execRes?.code || "EXECUTION_FAILED",
      approval: appr,
      executed: Boolean(execRes?.ok),
      result: execRes
    };
  }

  // Writes again under the same idempotency key, so Google can recognise an earlier write.
  async function retryCard({ ownerId, approval }) {
    const currentMs = now();
    const reopened = await approvals.reopenApproval({
      approvalId: approval.id,
      ownerId,
      status: approval.status,
      resolvedAt: approval.resolved_at,
      expiresAtIso: new Date(currentMs + APPROVAL_TTL_MS).toISOString()
    });
    if (!reopened) return { ok: false, status: 409, code: "APPROVAL_CHANGED", executed: false, result: null };
    return approveCard({ ownerId, approvalId: approval.id });
  }

  async function rejectCard({ ownerId, approvalId }) {
    const nowIso = new Date(now()).toISOString();
    const resolved = await approvals.resolveApproval({
      approvalId,
      ownerId,
      decision: "rejected",
      nowIso
    });
    return { ...resolved, executed: false };
  }

  return { createApprovalCard, listApprovalCards, approveCard, retryCard, rejectCard };
}
