import { hhmmToMinutes, isoToKstDate, minutesToHhmm } from "@sonseo/core";
import { hasFormulaInjection, hasSecretContent } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { HHMM_REGEX, DATE_KST_REGEX } from "../request-helpers.js";

const SETTLE_MS = 60_000;
const TASK_REPLAY_MS = 23 * 60 * 60 * 1000;

// Whether an approved candidate really reached Google Tasks or Calendar.
// `can_retry` is true only while a second write cannot make a duplicate: nothing was
// written, or Google can still recognise the first write (tasks: 24 hours, events: always).
export function registrationOf(approval, nowMs) {
  if (!approval) return { state: "unknown", reason: null, can_retry: false };
  const { status, action_type, expires_at, resolved_at, payload } = approval;
  if (status === "pending" && Date.parse(expires_at) > nowMs) return { state: "waiting", reason: null, can_retry: false };
  if (status !== "approved") {
    return { state: "none", reason: status === "rejected" ? "cancelled" : "expired", can_retry: true };
  }
  const execution = payload?.execution;
  if (execution?.ok) return { state: "done", reason: null, can_retry: false };
  if (execution && !/UNCERTAIN|EXECUTION_FAILED/.test(execution.code)) {
    return { state: "none", reason: "failed", can_retry: true };
  }
  const age = nowMs - Date.parse(resolved_at);
  return {
    state: "unknown",
    reason: null,
    can_retry: age >= SETTLE_MS && (action_type === "calendar_create" || age < TASK_REPLAY_MS)
  };
}

export async function handleProactiveCandidates({ method, requestId, url, nowFn, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const statusFilter = url.searchParams.get("status") || null;
  const rawCandidates = await store.listProactiveCandidates({ ownerId, reviewStatus: statusFilter });
  const approvals = new Map((await store.listCandidateApprovals({ ownerId })).map((a) => [a.id, a]));
  const candidates = rawCandidates.map((c) => ({
    ...c,
    registration: c.review_status === "approved" ? registrationOf(approvals.get(c.approved_approval_id), nowFn()) : null,
    date_needs_confirmation: Boolean(String(c.source_ref_id || "").includes("#confirm_date"))
  }));
  return jsonResponse({ ok: true, candidates, request_id: requestId }, { status: 200, requestId });
}

export async function handleCandidateAction({ method, requestId, pcndReviewMatch, request, nowFn, store, ownerId, core, safeAudit }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  if (!/^pcnd_[A-Za-z0-9_-]{3,80}$/.test(pcndReviewMatch[1])) {
    return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_CANDIDATE_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const decision = String(parsed.data.decision || "").trim();
  if (!["approve", "reject", "retry"].includes(decision)) {
    return jsonResponse({ ok: false, code: "INVALID_REVIEW_DECISION", request_id: requestId }, { status: 400, requestId });
  }
  const nowMs = nowFn();
  const nowIso = new Date(nowMs).toISOString();
  const kstDate = isoToKstDate(nowIso);
  const target = await store.getProactiveCandidate({ candidateId: pcndReviewMatch[1], ownerId });
  if (!target) {
    return jsonResponse({ ok: false, code: "PROACTIVE_CANDIDATE_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
  }
  if (decision === "retry") {
    const approval = (await store.listCandidateApprovals({ ownerId })).find((a) => a.id === target.approved_approval_id);
    if (target.review_status !== "approved" || !registrationOf(approval, nowMs).can_retry) {
      return jsonResponse({ ok: false, code: "REGISTRATION_RETRY_UNAVAILABLE", request_id: requestId }, { status: 409, requestId });
    }
    const res = await core.retryCard({ ownerId, approval });
    await safeAudit(store, {
      layer: "WORKER_API",
      requestId,
      action: "APPROVAL_RETRY",
      decision: res.ok ? "ALLOW" : "DENY",
      code: res.code
    });
    return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
  }
  if (target.review_status !== "pending") {
    return jsonResponse({ ok: false, code: "PROACTIVE_CANDIDATE_ALREADY_REVIEWED", request_id: requestId }, { status: 409, requestId });
  }

  const editedTitle =
    parsed.data.title !== undefined ? String(parsed.data.title || "").trim() : String(target.title || "").trim();
  if (!editedTitle) {
    return jsonResponse({ ok: false, code: "EMPTY_CANDIDATE_TITLE", request_id: requestId }, { status: 400, requestId });
  }
  if (hasSecretContent(editedTitle)) {
    return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  if (hasFormulaInjection(editedTitle)) {
    return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }

  const rawEditedDate =
    parsed.data.due_date_kst !== undefined
      ? String(parsed.data.due_date_kst || "").trim()
      : String(target.due_date_kst || "").trim();
  if (rawEditedDate && !DATE_KST_REGEX.test(rawEditedDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const finalDate = rawEditedDate || null;

  const rawEditedTime =
    parsed.data.due_time_kst !== undefined
      ? String(parsed.data.due_time_kst || "").trim()
      : String(target.due_time_kst || "").trim();
  if (rawEditedTime && !HHMM_REGEX.test(rawEditedTime)) {
    return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const finalTime = rawEditedTime || null;

  const finalType =
    parsed.data.candidate_type && ["schedule_candidate", "task_candidate"].includes(parsed.data.candidate_type)
      ? parsed.data.candidate_type
      : target.candidate_type;
  const cleanedRefId = target.source_ref_id ? String(target.source_ref_id).replace(/#confirm_date$/i, "") : null;

  // '넣기' on the memo tab: the press is the approval, so the card is made and used in one go.
  const register = decision === "approve" && parsed.data.register === true;
  if (register && finalType === "schedule_candidate" && !(finalDate && finalTime)) {
    return jsonResponse({ ok: false, code: "SCHEDULE_TIME_REQUIRED", request_id: requestId }, { status: 400, requestId });
  }

  let approvalCard = null;
  if (decision === "approve") {
    const actionType = finalType === "schedule_candidate" ? "calendar_create" : "task_create";
    const startHhmm = finalTime || "15:00";
    const endHhmm = minutesToHhmm(Math.min(23 * 60 + 59, hhmmToMinutes(startHhmm, 900) + 60));
    const payload =
      actionType === "calendar_create"
        ? {
            summary: editedTitle,
            title: editedTitle,
            dateKst: finalDate || kstDate,
            start: startHhmm,
            end: endHhmm,
            category: "general",
            source_kind: target.source_kind,
            source_ref_id: cleanedRefId
          }
        : {
            title: editedTitle,
            dueDate: finalDate || "unscheduled",
            dueTime: finalTime,
            ...(target.source_kind !== "memo" && { notes: `상담 검토함 승인 (${target.source_kind})` }),
            source_kind: target.source_kind,
            source_ref_id: cleanedRefId
          };

    const apprRes = await core.createApprovalCard({
      ownerId,
      actionType,
      payload,
      idempotencyKey: `pcnd_appr_${target.id}`
    });
    approvalCard = apprRes?.approval || null;
  }

  const res = await store.reviewProactiveCandidate({
    candidateId: target.id,
    ownerId,
    reviewStatus: decision === "approve" ? "approved" : "rejected",
    approvedApprovalId: approvalCard?.id || null,
    patch: {
      title: editedTitle,
      due_date_kst: finalDate,
      due_time_kst: finalTime,
      candidate_type: finalType,
      source_ref_id: cleanedRefId
    },
    nowIso
  });
  if (register) {
    if (!res.ok || !approvalCard) {
      return jsonResponse({ ok: false, code: res.code || "APPROVAL_UNAVAILABLE", request_id: requestId }, { status: res.ok ? 409 : res.status, requestId });
    }
    const written = await core.approveCard({ ownerId, approvalId: approvalCard.id });
    await safeAudit(store, {
      layer: "WORKER_API",
      requestId,
      action: "APPROVAL_APPROVE",
      decision: written.ok ? "ALLOW" : "DENY",
      code: written.code
    });
    return jsonResponse({ ...written, request_id: requestId }, { status: written.status || (written.ok ? 200 : 400), requestId });
  }
  return jsonResponse(
    {
      ...res,
      approval: approvalCard,
      auto_mutated: false,
      request_id: requestId
    },
    { status: res.status, requestId }
  );
}
