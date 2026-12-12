import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleFeedback({ method, requestId, request, core, safeAudit, store }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const sourceApp = String(parsed.data.source_app || "chatgpt_app").trim().toLowerCase();
  if (sourceApp !== "chatgpt_app" && sourceApp !== "gemini_app") {
    return jsonResponse({ ok: false, code: "INVALID_SOURCE_APP", request_id: requestId }, { status: 400, requestId });
  }
  const summary = String(parsed.data.summary || "").trim();
  if (!summary) {
    return jsonResponse({ ok: false, code: "EMPTY_FEEDBACK_SUMMARY", request_id: requestId }, { status: 400, requestId });
  }
  const created = await core.submitMemoryCandidate({
    category: String(parsed.data.category || "project_dev").trim(),
    subject: "self",
    attribute: String(parsed.data.attribute || `${sourceApp}_handoff`).trim().slice(0, 40),
    value: summary,
    sensitivity_level: "non_sensitive",
    source_label: `M5:${sourceApp}`
  });
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "M5_FEEDBACK_TO_CANDIDATE",
    decision: created.ok ? "ALLOW" : "DENY",
    code: created.code || "OK"
  });
  return jsonResponse(
    { ...created, auto_sync_supported: false, request_id: requestId },
    { status: created.ok ? 201 : 400, requestId }
  );
}
