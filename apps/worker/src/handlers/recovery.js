import { RECOVERY_ACTION_CHOICES, RECOVERY_STALL_TYPES } from "@sonseo/core";
import { jsonResponse, readSafeJsonBody } from "../security.js";

const SAFE_RECOVERY_ID_REGEX = /^rec_[A-Za-z0-9_-]{3,80}$/;

export async function handleRecovery({ method, core, ownerId, requestId, request }) {
  if (method === "GET") {
    const card = await core.getRecoveryCard({ ownerId });
    return jsonResponse({ ...card, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const saved = await core.saveRecoveryCheckpoint({
      ownerId,
      title: parsed.data.title,
      lastCheckpoint: parsed.data.last_checkpoint,
      priority: parsed.data.priority || "normal",
      rewardHint: parsed.data.reward_hint || ""
    });
    return jsonResponse({ ...saved, request_id: requestId }, { status: saved.status, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleRecoveryOutcome({ method, requestId, recoveryOutcomeMatch, request, core, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const recoveryId = recoveryOutcomeMatch[1];
  if (!SAFE_RECOVERY_ID_REGEX.test(recoveryId)) {
    return jsonResponse({ ok: false, code: "INVALID_RECOVERY_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const res = await core.recordRecoveryOutcome({
    ownerId,
    recoveryId,
    outcome: String(parsed.data.outcome ?? "").trim(),
    abortReason: String(parsed.data.abort_reason ?? "").trim()
  });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
}

export async function handleRecoverySessions({ method, requestId, url, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const limit = Number(url.searchParams.get("limit") || 20);
  const items =
    typeof store.listRecoverySessions === "function"
      ? await store.listRecoverySessions({ ownerId, limit })
      : [];
  return jsonResponse(
    {
      ok: true,
      items,
      stall_types: RECOVERY_STALL_TYPES,
      action_choices: RECOVERY_ACTION_CHOICES,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}
