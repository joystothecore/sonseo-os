import { jsonResponse, readSafeJsonBody } from "../security.js";

const MEMO_ID = /^memo_[A-Za-z0-9_-]{3,80}$/;
const TITLE_MAX = 100;
const ALL = 1000;

const isPlace = (n) => Number.isInteger(n) && Math.abs(n) <= 1_000_000;
const isColor = (n) => Number.isInteger(n) && n >= 0 && n <= 3;
// A title sits inside [[ ]] when another memo points to it, so it keeps to one line without brackets.
const cleanTitle = (t) => String(t).replace(/[\s[\]]+/g, " ").trim().slice(0, TITLE_MAX).trim() || null;

export async function handleMemos({ method, url, core, ownerId, requestId, request }) {
  if (method === "GET") {
    const query = url.searchParams.get("q") || "";
    const result = await core.searchMemos({ ownerId, query, limit: query ? 20 : ALL });
    return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const fail = (code) => jsonResponse({ ok: false, code, request_id: requestId }, { status: 400, requestId });
    const { title, x, y, color } = parsed.data;
    const idempotencyKey = request.headers.get("Idempotency-Key") ?? parsed.data.idempotency_key;
    if (idempotencyKey !== undefined &&
        (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey))) {
      return fail("INVALID_MEMO_KEY");
    }
    if (title != null && typeof title !== "string") return fail("INVALID_MEMO_TITLE");
    if ((x != null || y != null) && !(isPlace(x) && isPlace(y))) return fail("INVALID_MEMO_PLACE");
    if (color != null && !isColor(color)) return fail("INVALID_MEMO_COLOR");
    const saved = await core.saveMemo({
      idempotencyKey,
      ownerId,
      content: parsed.data.content,
      kind: parsed.data.kind || "memo",
      tags: parsed.data.tags || [],
      sourceChannel: "web",
      title: title == null ? null : cleanTitle(title),
      x: x ?? null,
      y: y ?? null,
      color: color ?? null
    });
    if (!saved.ok) {
      return jsonResponse({ ok: false, code: saved.code, request_id: requestId }, { status: saved.status ?? 400, requestId });
    }
    return jsonResponse({ ok: true, memo: saved.memo, request_id: requestId }, { status: saved.status ?? 201, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

// PATCH changes the text, DELETE throws away, POST .../restore brings back.
export async function handleMemoEdit({ method, request, requestId, ownerId, store, nowFn, memoId, restore }) {
  const fail = (status, code) => jsonResponse({ ok: false, code, request_id: requestId }, { status, requestId });
  if (method !== (restore ? "POST" : "PATCH") && (restore || method !== "DELETE")) return fail(405, "METHOD_NOT_ALLOWED");
  const nowIso = new Date(nowFn()).toISOString();
  if (method !== "PATCH") {
    const found = await store.setMemoDeleted({ ownerId, memoId, deletedAt: restore ? null : nowIso });
    return found ? jsonResponse({ ok: true, request_id: requestId }, { status: 200, requestId }) : fail(404, "MEMO_NOT_FOUND");
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) return fail(parsed.status, parsed.code);
  const { content, title, links, relink_from: relinkFrom, relink_to: relinkTo, expected_updated_at: expectedUpdatedAt } = parsed.data;
  if (content === undefined && title === undefined && links === undefined) return fail(400, "EMPTY_MEMO_CONTENT");
  if (title !== undefined && title !== null && typeof title !== "string") return fail(400, "INVALID_MEMO_TITLE");
  const nextTitle = title ? cleanTitle(title) : null;
  if (content !== undefined && (typeof content !== "string" || (!content.trim() && !nextTitle))) return fail(400, "EMPTY_MEMO_CONTENT");
  if (links !== undefined && !(Array.isArray(links) && links.length <= 200 && links.every((id) => MEMO_ID.test(id)))) {
    return fail(400, "INVALID_MEMO_LINKS");
  }
  if (relinkFrom !== undefined && (typeof relinkFrom !== "string" || !relinkFrom)) return fail(400, "INVALID_MEMO_TITLE");
  if (relinkTo !== undefined && (typeof relinkTo !== "string" || !cleanTitle(relinkTo))) return fail(400, "INVALID_MEMO_TITLE");
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) return fail(428, "MEMO_VERSION_REQUIRED");
  const result = await store.updateMemo({
    ownerId, memoId, expectedUpdatedAt, nowIso, relinkFrom,
    // What a memo without a title of its own is called now.
    ...(relinkTo && { relinkTo: cleanTitle(relinkTo) }),
    ...(content !== undefined && { content: content.trim() }),
    ...(title !== undefined && { title: nextTitle }),
    ...(links !== undefined && { links: [...new Set(links)].filter((id) => id !== memoId) })
  });
  if (!result.ok) return fail(result.status, result.code);
  return jsonResponse({ ok: true, memo: result.memo, request_id: requestId }, { status: 200, requestId });
}

// Where memos sit on the board. `only_empty` gives old memos a first place without moving any that have one.
export async function handleMemoPlaces({ method, request, requestId, ownerId, store }) {
  const fail = (status, code) => jsonResponse({ ok: false, code, request_id: requestId }, { status, requestId });
  if (method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) return fail(parsed.status, parsed.code);
  const { items, only_empty: onlyEmpty, paint } = parsed.data;
  // A colour somebody chose. Like a place it is not part of the text, so the version stays.
  if (paint !== undefined) {
    if (!paint || !MEMO_ID.test(paint.id) || !isColor(paint.color)) return fail(400, "INVALID_MEMO_COLOR");
    if (!(await store.paintMemo({ ownerId, memoId: paint.id, color: paint.color }))) return fail(404, "MEMO_NOT_FOUND");
    return jsonResponse({ ok: true, request_id: requestId }, { status: 200, requestId });
  }
  const valid = Array.isArray(items) && items.length > 0 && items.length <= 100 &&
    items.every((i) => i && MEMO_ID.test(i.id) && isPlace(i.x) && isPlace(i.y) && (i.color == null || isColor(i.color)));
  if (!valid) return fail(400, "INVALID_MEMO_PLACE");
  await store.placeMemos({ ownerId, items, onlyEmpty: onlyEmpty === true });
  return jsonResponse({ ok: true, request_id: requestId }, { status: 200, requestId });
}
