import { jsonResponse, readSafeJsonBody } from "../security.js";

const SAFE_MEMORY_ID_REGEX = /^mem_[A-Za-z0-9_-]{3,80}$/;

const SAFE_CANDIDATE_ID_REGEX = /^cand_[A-Za-z0-9_-]{3,80}$/;

export async function handleMemoryCandidates({ method, memoryCore, requestId, request, core }) {
  if (method === "GET") {
    try {
      const candidates = await memoryCore.listCandidates({ status: "pending" });
      return jsonResponse(
        { ok: true, candidates: Array.isArray(candidates) ? candidates : [], degraded: false, request_id: requestId },
        { status: 200, requestId }
      );
    } catch {
      return jsonResponse(
        { ok: false, code: "MEMORY_CANDIDATE_LIST_FALLBACK", candidates: [], degraded: true, request_id: requestId },
        { status: 200, requestId }
      );
    }
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const idempotencyKey =
      request.headers.get("idempotency-key") || parsed.data.idempotency_key || null;
    const created = await core.submitMemoryCandidate(parsed.data, { idempotencyKey });
    const status = created.ok ? (created.deduplicated ? 200 : 201) : 400;
    return jsonResponse({ ...created, request_id: requestId }, { status, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleMemoryImport({ method, requestId, request, memoryCore }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const selectedItemIds = Array.isArray(parsed.data.selected_item_ids) ? parsed.data.selected_item_ids : null;
  const batch = parsed.data.batch || parsed.data;
  const res = await memoryCore.importSelectedBatch(batch, { selectedItemIds });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.ok ? 200 : 400, requestId });
}

export async function handleCandidateReview({ method, requestId, candReviewMatch, request, memoryCore }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const candidateId = candReviewMatch[1];
  if (!SAFE_CANDIDATE_ID_REGEX.test(candidateId)) {
    return jsonResponse({ ok: false, code: "INVALID_CANDIDATE_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const res = await memoryCore.reviewCandidate({
    candidateId,
    decision: String(parsed.data.decision ?? "").trim(),
    conflictResolution: String(parsed.data.conflict_resolution ?? "auto").trim(),
    reason: String(parsed.data.reason ?? "").trim(),
    editedValue: parsed.data.edited_value !== undefined ? parsed.data.edited_value : null,
    editedCategory: parsed.data.edited_category !== undefined ? parsed.data.edited_category : null
  });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.status || (res.ok ? 200 : 400), requestId });
}

export async function handleMemoryConflicts({ method, requestId, url, memoryCore }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const statusFilter = url.searchParams.get("status") || "open";
  const conflicts = await memoryCore.listConflicts({ status: statusFilter });
  return jsonResponse({ ok: true, count: conflicts.length, conflicts, request_id: requestId }, { status: 200, requestId });
}

export async function handleMemoryMutation({ method, requestId, memMutateMatch, request, memoryCore }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const memoryId = memMutateMatch[1];
  const verb = memMutateMatch[2];
  if (!SAFE_MEMORY_ID_REGEX.test(memoryId)) {
    return jsonResponse({ ok: false, code: "INVALID_MEMORY_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const res =
    verb === "correct"
      ? await memoryCore.correctMemory({
          memoryId,
          newValue: parsed.data.new_value,
          newCategory: parsed.data.new_category !== undefined ? parsed.data.new_category : null,
          expectedVersion: parsed.data.expected_version ?? null,
          reason: parsed.data.reason || "",
          approved: parsed.data.approval_confirmed === true,
          approvalId: parsed.data.approval_id || null
        })
      : await memoryCore.revokeMemory({
          memoryId,
          reason: parsed.data.reason || "",
          approved: parsed.data.approval_confirmed === true,
          approvalId: parsed.data.approval_id || null
        });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.status || (res.ok ? 200 : 400), requestId });
}
