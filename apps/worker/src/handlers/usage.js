import { jsonResponse } from "../security.js";

export async function handleUsage({ method, requestId, usageLimiter, nowFn }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  return jsonResponse(
    { ok: true, usage: usageLimiter.snapshot(nowFn()), request_id: requestId },
    { status: 200, requestId }
  );
}
