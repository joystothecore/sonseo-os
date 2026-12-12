import { jsonResponse, readSafeJsonBody } from "../security.js";

const SAFE_GOAL_ID_REGEX = /^goal_[A-Za-z0-9_-]{3,80}$/;

export async function handleGoals({ method, url, core, ownerId, requestId, request }) {
  if (method === "GET") {
    const statusFilter = url.searchParams.get("status") || null;
    const result = await core.listGoals({ ownerId, status: statusFilter });
    return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const created = await core.createGoal({
      ownerId,
      title: parsed.data.title,
      horizon: parsed.data.horizon || "long",
      reason: parsed.data.reason,
      importance: parsed.data.importance || "high",
      doneCriteria: parsed.data.done_criteria
    });
    return jsonResponse({ ...created, request_id: requestId }, { status: created.status, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleGoalPatch({ method, requestId, goalPatchMatch, request, core, ownerId }) {
  if (method !== "PATCH") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const goalId = goalPatchMatch[1];
  if (!SAFE_GOAL_ID_REGEX.test(goalId)) {
    return jsonResponse({ ok: false, code: "INVALID_GOAL_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const updated = await core.updateGoal({ ownerId, goalId, patch: parsed.data });
  return jsonResponse({ ...updated, request_id: requestId }, { status: updated.status, requestId });
}
