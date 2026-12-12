import { sha256Hex } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";

// Only the authenticated backup verifier accepts a larger JSON envelope.
const MAX_BACKUP_BYTES = 4 * 1024 * 1024;

export async function handleBackupExport({ method, requestId, nowFn, store, ownerId, safeAudit }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const data =
    typeof store.exportOwnerBackup === "function"
      ? await store.exportOwnerBackup({ ownerId })
      : { goals: [], memos: [], recovery_tasks: [], timer_sessions: [], shared_profiles: [], context_packages: [] };
  const checksum = await sha256Hex(JSON.stringify(data));
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "M6_BACKUP_EXPORT",
    decision: "ALLOW",
    code: "OK"
  });
  return jsonResponse(
    {
      ok: true,
      schema_version: "sonseo-os-backup-v1",
      exported_at: nowIso,
      storage: store.backend,
      checksum_sha256: checksum,
      counts: {
        goals: data.goals.length,
        memos: data.memos.length,
        recovery_tasks: data.recovery_tasks.length,
        timer_sessions: data.timer_sessions.length,
        shared_profiles: data.shared_profiles.length,
        context_packages: data.context_packages.length
      },
      data,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}

export async function handleBackupVerify({ method, requestId, request }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request, MAX_BACKUP_BYTES);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const expected = String(parsed.data.checksum_sha256 || "").trim().toLowerCase();
  const payloadData = parsed.data.data;
  if (!expected || !payloadData || typeof payloadData !== "object" || Array.isArray(payloadData)) {
    return jsonResponse({ ok: false, code: "INVALID_BACKUP_SNAPSHOT", request_id: requestId }, { status: 400, requestId });
  }
  const computed = await sha256Hex(JSON.stringify(payloadData));
  if (computed !== expected) {
    return jsonResponse({ ok: false, code: "BACKUP_CHECKSUM_MISMATCH", request_id: requestId }, { status: 400, requestId });
  }
  return jsonResponse(
    { ok: true, code: "BACKUP_INTEGRITY_VERIFIED", checksum_sha256: computed, request_id: requestId },
    { status: 200, requestId }
  );
}
