import { jsonResponse, readSafeJsonBody } from "../security.js";

const SAFE_APPROVAL_ID_REGEX = /^appr_[A-Za-z0-9_-]{3,80}$/;

export async function handleApprovals({ method, url, core, ownerId, requestId, request }) {
  if (method === "GET") {
    const statusFilter = url.searchParams.get("status") || null;
    const result = await core.listApprovalCards({ ownerId, status: statusFilter });
    return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const idempotencyKey = request.headers.get("idempotency-key") || parsed.data.idempotency_key || null;
    const card = await core.createApprovalCard({
      ownerId,
      actionType: String(parsed.data.action_type ?? "").trim(),
      payload: parsed.data.payload || {},
      idempotencyKey
    });
    return jsonResponse({ ...card, request_id: requestId }, { status: card.status, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleApprovalAction({ method, requestId, approvalActionMatch, core, ownerId, safeAudit, store }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const approvalId = approvalActionMatch[1];
  const verb = approvalActionMatch[2];
  if (!SAFE_APPROVAL_ID_REGEX.test(approvalId)) {
    return jsonResponse({ ok: false, code: "INVALID_APPROVAL_ID", request_id: requestId }, { status: 400, requestId });
  }

  const res =
    verb === "approve"
      ? await core.approveCard({ ownerId, approvalId })
      : await core.rejectCard({ ownerId, approvalId });

  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: verb === "approve" ? "APPROVAL_APPROVE" : "APPROVAL_REJECT",
    decision: res.ok ? "ALLOW" : "DENY",
    code: res.code
  });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.status || (res.ok ? 200 : 400), requestId });
}
