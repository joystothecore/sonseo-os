import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleTimer({ method, url, store, ownerId, requestId, request, nowFn }) {
  if (method === "GET") {
    const limit = Number(url.searchParams.get("limit") || 30);
    const listed =
      typeof store.listTimerSessions === "function"
        ? await store.listTimerSessions({ ownerId, limit })
        : { items: [], summary: { total_count: 0, completed_count: 0, incomplete_count: 0, completion_rate_pct: 0, top_abort_reasons: [] } };
    return jsonResponse({ ok: true, ...listed, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const outcome = String(parsed.data.outcome ?? "").trim().toLowerCase();
    if (outcome !== "completed" && outcome !== "incomplete") {
      return jsonResponse({ ok: false, code: "INVALID_TIMER_OUTCOME", request_id: requestId }, { status: 400, requestId });
    }
    const nowIso = new Date(nowFn()).toISOString();
    const saved = await store.recordTimerSession({
      ownerId,
      taskTitle: String(parsed.data.task_title ?? "5분 첫 행동").trim(),
      durationSec: Number(parsed.data.duration_sec ?? 300),
      outcome,
      abortReason: parsed.data.abort_reason ? String(parsed.data.abort_reason).trim() : null,
      energyMode: String(parsed.data.energy_mode ?? "normal").trim().toLowerCase(),
      nowIso
    });
    return jsonResponse({ ...saved, request_id: requestId }, { status: 201, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}
