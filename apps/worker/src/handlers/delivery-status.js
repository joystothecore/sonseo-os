import { computeScheduledProactivePlan, isoToKstDate, mapProactiveReasonToKorean } from "@sonseo/core";
import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleDeliveryStatus({ method, requestId, store, ownerId, nowFn }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const prefs = await store.getProactivePrefs({ ownerId });
  const recentEvents = await store.listProactiveEvents({ ownerId });
  const plan = computeScheduledProactivePlan({
    prefs,
    recentEvents,
    nowMs: nowFn()
  });
  return jsonResponse(
    {
      ok: true,
      kst_date: plan.kst_date,
      now_kst_hhmm: plan.now_kst_hhmm,
      delivery_status: plan.delivery_status,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}

export async function handleScheduleSlotAction({ method, requestId, request, nowFn, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const slot = String(parsed.data.slot || "").trim().toLowerCase();
  if (slot !== "morning" && slot !== "evening") {
    return jsonResponse({ ok: false, code: "INVALID_SCHEDULE_SLOT", request_id: requestId }, { status: 400, requestId });
  }
  const action = String(parsed.data.action || "").trim().toLowerCase();
  if (action !== "snooze" && action !== "dismiss") {
    return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_ACTION", request_id: requestId }, { status: 400, requestId });
  }
  const nowMs = nowFn();
  const nowIso = new Date(nowMs).toISOString();
  const kstDate = isoToKstDate(nowIso);
  const dedupKey = `${kstDate}:scheduled_${slot}`;
  const eventType = `scheduled_${slot}`;
  const title = slot === "morning" ? "정시 아침 시작 안내" : "정시 저녁 마무리 안내";

  let snoozedUntilIso = null;
  if (action === "snooze") {
    if (parsed.data.snoozed_until && Number.isFinite(Date.parse(String(parsed.data.snoozed_until)))) {
      snoozedUntilIso = new Date(Date.parse(String(parsed.data.snoozed_until))).toISOString();
    } else {
      const mins = Math.min(360, Math.max(5, Math.floor(Number(parsed.data.snooze_minutes || 30))));
      snoozedUntilIso = new Date(nowMs + mins * 60_000).toISOString();
    }
  }

  const saved = await store.upsertProactiveEventByDedup({
    ownerId,
    event: {
      kst_date: kstDate,
      event_type: eventType,
      channel: "web",
      dedup_key: dedupKey,
      is_essential: false,
      decision: action === "snooze" ? "user_snoozed" : "user_dismissed",
      reason_code: action === "snooze" ? "USER_SNOOZED" : "USER_DISMISSED",
      title,
      summary: "",
      status: action === "snooze" ? "snoozed" : "dismissed",
      snoozed_until: snoozedUntilIso
    },
    nowIso
  });
  return jsonResponse(
    {
      ok: true,
      slot,
      action,
      event: saved,
      label_ko: mapProactiveReasonToKorean({
        decision: saved.decision,
        reasonCode: saved.reason_code,
        status: saved.status
      }),
      request_id: requestId
    },
    { status: 200, requestId }
  );
}
