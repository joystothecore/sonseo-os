import { evaluateProactiveEvent, isoToKstDate } from "@sonseo/core";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handleProactiveEvents({ nowFn, store, ownerId, method, url, requestId, request, safeAudit }) {
  const nowIso = new Date(nowFn()).toISOString();
  const kstDate = isoToKstDate(nowIso);
  const prefs = await store.getProactivePrefs({ ownerId });
  const chPrefs = prefs?.channel_prefs && typeof prefs.channel_prefs === "object" ? prefs.channel_prefs : {};
  const mergedPrefs = {
    ...prefs,
    enabled_channels: Array.isArray(chPrefs.enabled_channels) ? chPrefs.enabled_channels : ["web"],
    muted_types: Array.isArray(chPrefs.muted_types) ? chPrefs.muted_types : [],
    paused_until_kst_date: chPrefs.paused_until_kst_date || null
  };

  if (method === "GET") {
    const rawDateFilter = url.searchParams.get("date");
    if (rawDateFilter && !DATE_KST_REGEX.test(rawDateFilter)) {
      return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
    }
    const dateFilter = rawDateFilter || kstDate;
    const events = await store.listProactiveEvents({ ownerId, kstDate: dateFilter });
    const sentNonEssential = events.filter((e) => e.decision === "allow" && !e.is_essential).length;
    return jsonResponse(
      {
        ok: true,
        kst_date: dateFilter,
        budget_used: sentNonEssential,
        budget_cap: Number(prefs?.max_non_essential_per_day ?? 2),
        events,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  }

  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    // P0 [M-02]: Always use authoritative server clock (never trust client-supplied now_iso)
    const evalNowIso = nowIso;
    const evalKstDate = kstDate;
    const todayEvents = await store.listProactiveEvents({ ownerId, kstDate: evalKstDate });
    const sentNonEssential = todayEvents.filter((e) => e.decision === "allow" && !e.is_essential).length;
    const existingDedupKeys = todayEvents.map((e) => e.dedup_key);

    const evaluation = evaluateProactiveEvent({
      event: parsed.data,
      prefs: mergedPrefs,
      sentTodayCount: sentNonEssential,
      existingDedupKeys,
      nowIso: evalNowIso
    });

    if (evaluation.decision === "blocked_secret" || evaluation.decision === "blocked_formula") {
      await safeAudit(store, {
        layer: "WORKER_SECURITY",
        requestId,
        action: "PROACTIVE_EVENT_BLOCKED",
        decision: "DENY",
        code: evaluation.reason_code
      });
      return jsonResponse({ ok: false, evaluation, request_id: requestId }, { status: 400, requestId });
    }

    if (evaluation.decision === "reject") {
      return jsonResponse({ ok: false, evaluation, request_id: requestId }, { status: 400, requestId });
    }

    let saved = null;
    if (evaluation.decision === "allow") {
      saved = await store.saveProactiveEvent({
        ownerId,
        event: {
          kst_date: evalKstDate,
          event_type: parsed.data.event_type || "general_nudge",
          channel: parsed.data.channel || "web",
          dedup_key: evaluation.dedup_key,
          is_essential: Boolean(parsed.data.is_essential),
          decision: evaluation.decision,
          reason_code: evaluation.reason_code,
          title: parsed.data.title,
          summary: parsed.data.summary || ""
        },
        nowIso: evalNowIso
      });
    }

    return jsonResponse(
      {
        ok: true,
        evaluation,
        event: saved,
        request_id: requestId
      },
      { status: evaluation.decision === "allow" ? 201 : 200, requestId }
    );
  }

  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleEventAction({ method, requestId, pevActionMatch, request, store, ownerId, nowFn }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  if (!/^pev_[A-Za-z0-9_-]{3,80}$/.test(pevActionMatch[1])) {
    return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_EVENT_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const action = String(parsed.data.action || "").trim();
  if (!["snooze", "dismiss", "feedback"].includes(action)) {
    return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_ACTION", request_id: requestId }, { status: 400, requestId });
  }
  const res = await store.updateProactiveEventAction({
    eventId: pevActionMatch[1],
    ownerId,
    action,
    snoozedUntil: parsed.data.snoozed_until || null,
    feedback: parsed.data.feedback || null,
    nowIso: new Date(nowFn()).toISOString()
  });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
}
