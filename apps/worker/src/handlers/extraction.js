import { extractCallTranscriptCandidates, extractEmailCandidates, extractMemoCandidates, isoToKstDate } from "@sonseo/core";
import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleCallExtraction({ method, requestId, request, nowFn, safeAudit, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const kstDate = isoToKstDate(nowIso);
  const extracted = extractCallTranscriptCandidates({
    transcript: parsed.data.transcript,
    callMeta: parsed.data.call_meta || {},
    sourceAccessApproved: parsed.data.source_access_approved === true,
    kstDate
  });
  if (!extracted.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "CALL_EXTRACT_BLOCKED",
      decision: "DENY",
      code: extracted.code
    });
    const status = extracted.code === "SOURCE_ACCESS_NOT_APPROVED" ? 403 : 400;
    return jsonResponse({ ...extracted, request_id: requestId }, { status, requestId });
  }

  const savedCandidates = [];
  for (const c of extracted.candidates) {
    const saved = await store.saveProactiveCandidate({ ownerId, candidate: c, nowIso });
    savedCandidates.push(saved);
  }
  return jsonResponse(
    {
      ok: true,
      code: extracted.code,
      external_ai_sent: false,
      auto_mutated: false,
      raw_transcript_stored: false,
      candidates: savedCandidates,
      request_id: requestId
    },
    { status: 201, requestId }
  );
}

export async function handleEmailExtraction({ method, requestId, request, nowFn, store, ownerId, safeAudit }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const kstDate = isoToKstDate(nowIso);
  const prefs = await store.getProactivePrefs({ ownerId });
  const emailEnabled = Boolean(prefs?.channel_prefs?.email_extraction_enabled);

  const extracted = extractEmailCandidates({
    email: parsed.data.email || {},
    emailExtractionEnabled: emailEnabled,
    sourceAccessApproved: parsed.data.source_access_approved === true,
    kstDate
  });
  if (!extracted.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "EMAIL_EXTRACT_BLOCKED",
      decision: "DENY",
      code: extracted.code
    });
    const status = extracted.code === "SECRET_OR_SENSITIVE_EMAIL_BLOCKED" ? 400 : 403;
    return jsonResponse({ ...extracted, request_id: requestId }, { status, requestId });
  }

  const savedCandidates = [];
  for (const c of extracted.candidates) {
    const saved = await store.saveProactiveCandidate({ ownerId, candidate: c, nowIso });
    savedCandidates.push(saved);
  }
  return jsonResponse(
    {
      ok: true,
      code: extracted.code,
      external_ai_sent: false,
      auto_mutated: false,
      raw_email_stored: false,
      candidates: savedCandidates,
      request_id: requestId
    },
    { status: 201, requestId }
  );
}

// Pressing '할 일 찾기' is the owner's yes to reading this one text. Nothing is written to Google here.
export async function handleMemoExtraction({ method, requestId, request, nowFn, safeAudit, store, ownerId }) {
  const reply = (status, body) => jsonResponse({ ...body, request_id: requestId }, { status, requestId });
  if (method !== "POST") return reply(405, { ok: false, code: "METHOD_NOT_ALLOWED" });
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) return reply(parsed.status, { ok: false, code: parsed.code });
  const nowIso = new Date(nowFn()).toISOString();
  const extracted = extractMemoCandidates({
    text: parsed.data.text,
    memoId: parsed.data.memo_id,
    sourceAccessApproved: parsed.data.source_access_approved === true,
    kstDate: isoToKstDate(nowIso)
  });
  if (!extracted.ok) {
    await safeAudit(store, { layer: "WORKER_SECURITY", requestId, action: "MEMO_EXTRACT_BLOCKED", decision: "DENY", code: extracted.code });
    return reply(extracted.code === "SOURCE_ACCESS_NOT_APPROVED" ? 403 : 400, extracted);
  }
  // Looking twice at the same text shows what is already waiting instead of a second copy.
  const waiting = await store.listProactiveCandidates({ ownerId, reviewStatus: "pending" });
  const same = (a, b) => ["title", "candidate_type", "due_date_kst", "due_time_kst"].every((k) => (a[k] ?? null) === (b[k] ?? null));
  const candidates = [];
  for (const c of extracted.candidates) {
    candidates.push(waiting.find((w) => same(w, c)) ?? (await store.saveProactiveCandidate({ ownerId, candidate: c, nowIso })));
  }
  return reply(201, { ok: true, code: extracted.code, external_ai_sent: false, auto_mutated: false, candidates });
}
