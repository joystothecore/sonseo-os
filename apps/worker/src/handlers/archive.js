import { excluded, snapshotCounts } from "../owner-export.js";
import { sha256Hex } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";

// Only the authenticated backup verifier accepts a larger JSON envelope.
const MAX_BACKUP_BYTES = 4 * 1024 * 1024;

export async function handleBackupExport({ env, method, requestId, nowFn, store, ownerId, safeAudit }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  let snapshot;
  try {
    if (String(env?.APP_ENV).trim().toLowerCase() === "production" && store.backend !== "cloudflare_d1") {
      throw Error("D1 required");
    }
    const data = await store.exportOwnerBackup({ ownerId });
    snapshot = {
      ok: true,
      schema_version: "sonseo-os-backup-v2",
      exported_at: new Date(nowFn()).toISOString(),
      storage: store.backend,
      excluded_tables: excluded,
      counts: snapshotCounts(data),
      data,
      checksum_sha256: await sha256Hex(JSON.stringify(data)),
      request_id: requestId
    };
    snapshot.envelope_sha256 = await sha256Hex(JSON.stringify(snapshot));
  } catch {
    return jsonResponse({ ok: false, code: "EXPORT_UNAVAILABLE", request_id: requestId }, { status: 503, requestId });
  }
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "M6_BACKUP_EXPORT",
    decision: "ALLOW",
    code: "OK"
  });
  return jsonResponse(snapshot, { status: 200, requestId });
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
  const { envelope_sha256, ...snapshot } = parsed.data;
  const checkEnvelope = snapshot.schema_version === "sonseo-os-backup-v2" || envelope_sha256 !== undefined;
  if (computed !== expected || (checkEnvelope && envelope_sha256 !== await sha256Hex(JSON.stringify(snapshot)))) {
    return jsonResponse({ ok: false, code: "BACKUP_CHECKSUM_MISMATCH", request_id: requestId }, { status: 400, requestId });
  }
  return jsonResponse(
    { ok: true, code: "BACKUP_INTEGRITY_VERIFIED", checksum_sha256: computed, request_id: requestId },
    { status: 200, requestId }
  );
}
