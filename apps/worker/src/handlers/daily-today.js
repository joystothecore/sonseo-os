import { buildAdaptiveDayProposal, isoToKstDate } from "@sonseo/core";
import { jsonResponse } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handleDailyToday({ method, requestId, url, nowFn, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawDate = url.searchParams.get("date");
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const kstDate = rawDate || isoToKstDate(new Date(nowFn()).toISOString());
  const prefs = typeof store.getProactivePrefs === "function" ? await store.getProactivePrefs({ ownerId }) : null;
  const cycle = typeof store.getDailyCycle === "function" ? await store.getDailyCycle({ ownerId, kstDate }) : null;
  const coreTasks =
    typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
  const recentCycles =
    typeof store.listRecentDailyCycles === "function"
      ? await store.listRecentDailyCycles({ ownerId, limit: 3 })
      : [];
  const prevReview =
    typeof store.getLatestDailyReviewBefore === "function"
      ? await store.getLatestDailyReviewBefore({ ownerId, beforeKstDate: kstDate })
      : null;
  const adaptiveProposal = buildAdaptiveDayProposal({
    energyMode: cycle?.energy_mode || "normal",
    recentCycles,
    coreTasks
  });
  const handoffRefId = prevReview ? `handoff:${prevReview.kst_date}` : null;
  const alreadyImported = Boolean(handoffRefId && coreTasks.some((t) => t.source_ref_id === handoffRefId));
  const alreadySkipped = Boolean(
    handoffRefId && cycle?.data_freshness?.handoff_skipped_ref === handoffRefId
  );
  return jsonResponse(
    {
      ok: true,
      kst_date: kstDate,
      prefs,
      cycle,
      core_tasks: coreTasks,
      adaptive_proposal: adaptiveProposal,
      previous_review_reference: prevReview
        ? {
            kst_date: prevReview.kst_date,
            status: prevReview.status,
            achievements_text: prevReview.achievements_text || "",
            next_day_handoff_note: prevReview.next_day_handoff_note,
            incomplete_reason: prevReview.incomplete_reason,
            helpful_methods_text: prevReview.helpful_methods_text,
            already_imported: alreadyImported,
            already_skipped: alreadySkipped,
            auto_rolled_over: false
          }
        : null,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}
