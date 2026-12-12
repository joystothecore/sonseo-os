import { jsonResponse } from "../security.js";

export async function handleLatestSession({ method, requestId, url, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const channel = String(url.searchParams.get("channel") || "web").trim();
  const latest =
    typeof store.getLatestSessionWithMessages === "function"
      ? await store.getLatestSessionWithMessages({ ownerId, channel, limit: 30 })
      : null;
  return jsonResponse(
    { ok: true, session: latest?.session || null, messages: latest?.messages || [], request_id: requestId },
    { status: 200, requestId }
  );
}

export async function handleSessionById({ method, requestId, sessionMatch, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const sessionId = sessionMatch[1];
  const found = await store.getSessionWithMessages({ sessionId, ownerId });
  if (!found) {
    return jsonResponse({ ok: false, code: "SESSION_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
  }
  if (found.forbidden) {
    return jsonResponse({ ok: false, code: "SESSION_FORBIDDEN", request_id: requestId }, { status: 403, requestId });
  }
  return jsonResponse(
    { ok: true, session: found.session, messages: found.messages, request_id: requestId },
    { status: 200, requestId }
  );
}
