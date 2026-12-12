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
    const saved = await core.saveMemo({
      ownerId,
      content: parsed.data.content,
      kind: parsed.data.kind || "memo",
      tags: parsed.data.tags || [],
      sourceChannel: "web"
    });
    if (!saved.ok) {
      return jsonResponse({ ok: false, code: saved.code, request_id: requestId }, { status: 400, requestId });
    }
    return jsonResponse({ ok: true, memo: saved.memo, request_id: requestId }, { status: 201, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}
