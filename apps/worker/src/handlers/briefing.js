import { jsonResponse } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handleBriefing({ method, requestId, url, core, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawDate = url.searchParams.get("date");
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const briefing = await core.buildDailyBriefing({ ownerId, dateKst: rawDate || undefined });
  return jsonResponse({ ...briefing, request_id: requestId }, { status: 200, requestId });
}
