import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleMemos({ method, url, core, ownerId, requestId, request }) {
  if (method === "GET") {
    const query = url.searchParams.get("q") || "";
    const result = await core.searchMemos({ ownerId, query });
    return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const idempotencyKey = request.headers.get("Idempotency-Key") ?? parsed.data.idempotency_key;
    if (idempotencyKey !== undefined &&
        (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey))) {
      return jsonResponse({ ok: false, code: "INVALID_MEMO_KEY", request_id: requestId }, { status: 400, requestId });
    }
    const saved = await core.saveMemo({
      idempotencyKey,
      ownerId,
      content: parsed.data.content,
      kind: parsed.data.kind || "memo",
      tags: parsed.data.tags || [],
      sourceChannel: "web"
    });
    if (!saved.ok) {
      return jsonResponse({ ok: false, code: saved.code, request_id: requestId }, { status: saved.status ?? 400, requestId });
    }
    return jsonResponse({ ok: true, memo: saved.memo, request_id: requestId }, { status: saved.status ?? 201, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleMemoEdit({ method, request, requestId, ownerId, store, nowFn, memoId }) {
  const fail = (status, code) => jsonResponse({ ok: false, code, request_id: requestId }, { status, requestId });
  if (method !== "PATCH") return fail(405, "METHOD_NOT_ALLOWED");
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) return fail(parsed.status, parsed.code);
  const { content, expected_updated_at: expectedUpdatedAt } = parsed.data;
  if (typeof content !== "string" || !content.trim()) return fail(400, "EMPTY_MEMO_CONTENT");
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) return fail(428, "MEMO_VERSION_REQUIRED");
  const result = await store.updateMemo({
    ownerId, memoId, content: content.trim(), expectedUpdatedAt, nowIso: new Date(nowFn()).toISOString()
  });
  if (!result.ok) return fail(result.status, result.code);
  return jsonResponse({ ok: true, memo: result.memo, request_id: requestId }, { status: 200, requestId });
}
