import {
  buildCloudGoodnightPrompt,
  buildDeterministicGoodnightMessage,
  buildEveningComparison,
  buildSafetyFirstResponse,
  detectCrisisOrSafetyConcern,
  isoToKstDate
} from "@sonseo/core";
import { hasFormulaInjection, hasSecretContent } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handleEvening({ method, requestId, url, nowFn, store, ownerId, runtime }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawDate = url.searchParams.get("date");
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const kstDate = rawDate || isoToKstDate(new Date(nowFn()).toISOString());
  const coreTasks =
    typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
  let events = [];
  try {
    events =
      typeof runtime.calendarTasks.listEventsByDate === "function"
        ? await runtime.calendarTasks.listEventsByDate(kstDate)
        : await runtime.calendarTasks.listTodayEvents();
  } catch {
    events = [];
  }
  const comparison = buildEveningComparison({ coreTasks, events });
  const review =
    typeof store.getDailyReview === "function" ? await store.getDailyReview({ ownerId, kstDate }) : null;
  return jsonResponse(
    { ok: true, kst_date: kstDate, comparison, review, request_id: requestId },
    { status: 200, requestId }
  );
}

export async function handleEveningReview({ method, requestId, request, nowFn, store, ownerId, memoryCore, executeSharedM5CloudCall, runtime, env }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const body = parsed.ok ? parsed.data || {} : {};
  const nowIso = new Date(nowFn()).toISOString();
  const rawDate = body.date ? String(body.date).trim() : "";
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const kstDate = rawDate || isoToKstDate(nowIso);
  const status = ["completed", "skipped", "snoozed"].includes(String(body.status || "").toLowerCase())
    ? String(body.status).toLowerCase()
    : "completed";

  const achievementsText = String(body.achievements_text ?? "").trim().slice(0, 800);
  const difficultiesText = String(body.difficulties_text ?? "").trim().slice(0, 800);
  const helpfulMethodsText = String(body.helpful_methods_text ?? "").trim().slice(0, 800);
  const incompleteReason = String(body.incomplete_reason ?? "").trim().slice(0, 400);
  const nextDayHandoffNote = String(body.next_day_handoff_note ?? "").trim().slice(0, 600);
  const saveIdeaText = String(body.save_idea_text ?? "").trim().slice(0, 400);
  const memoryCandidateText = String(body.memory_candidate_text ?? "").trim().slice(0, 400);

  const allTexts = [
    achievementsText,
    difficultiesText,
    helpfulMethodsText,
    incompleteReason,
    nextDayHandoffNote,
    saveIdeaText,
    memoryCandidateText
  ].join("\n");

  if (allTexts && hasSecretContent(allTexts)) {
    return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  if ((memoryCandidateText && hasFormulaInjection(memoryCandidateText)) || (saveIdeaText && hasFormulaInjection(saveIdeaText))) {
    return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }

  // Safety-first crisis override
  if (detectCrisisOrSafetyConcern(allTexts)) {
    const safetyRes = buildSafetyFirstResponse();
    return jsonResponse(
      { ok: true, kst_date: kstDate, ...safetyRes, request_id: requestId },
      { status: 200, requestId }
    );
  }

  const prefs =
    typeof store.getProactivePrefs === "function"
      ? await store.getProactivePrefs({ ownerId })
      : { dnd_start_kst: "22:30" };
  const coreTasks =
    typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
  const userConfirmedMap =
    body.user_confirmed_map && typeof body.user_confirmed_map === "object" ? body.user_confirmed_map : {};
  const comparison = buildEveningComparison({ coreTasks, events: [], userConfirmedMap });

  const linkedMemoIds = [];
  let savedIdeaMemo = null;
  if (saveIdeaText && typeof store.saveMemo === "function") {
    savedIdeaMemo = await store.saveMemo({
      ownerId,
      kind: "idea",
      content: saveIdeaText,
      tags: ["저녁리뷰", "아이디어"],
      sourceChannel: "web",
      nowIso
    });
    if (savedIdeaMemo?.id) linkedMemoIds.push(savedIdeaMemo.id);
  }

  const createdCandidateIds = [];
  let createdCandidate = null;
  if (memoryCandidateText && typeof memoryCore.createCandidate === "function") {
    const candRes = await memoryCore.createCandidate({
      category: "profile_preference",
      subject: "owner",
      attribute: "evening_reflection",
      value: memoryCandidateText,
      sensitivity_level: "personal",
      source_label: `evening_review:${kstDate}`,
      origin_type: "user_direct_statement",
      fact_type: "user_stated_fact"
    });
    if (candRes?.ok) {
      const cid = candRes.candidate?.candidate_id || candRes.candidate?.id || candRes.candidate_id || null;
      createdCandidate = { id: cid, status: "pending" };
      if (cid) createdCandidateIds.push(cid);
    }
  }

  let goodnightMode = "deterministic_fallback";
  let goodnightMessage = buildDeterministicGoodnightMessage({
    comparison,
    dndStartKst: prefs.dnd_start_kst || "22:30",
    skipped: status === "skipped"
  });

  const useAi = body.use_ai !== false && status === "completed";
  const requestedProvider = String(body.provider ?? "openai_api").trim().toLowerCase();
  if (useAi) {
    const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
    const promptPack = buildCloudGoodnightPrompt({
      kstDate,
      comparison,
      goals,
      achievementsText,
      difficultiesText
    });
    const cloudRes = await executeSharedM5CloudCall({
      runtime,
      env,
      ownerId,
      taskType: "evening_goodnight_message",
      requestedProvider,
      prompt: promptPack.userPrompt,
      systemPrompt: promptPack.systemPrompt,
      kind: "evening_goodnight",
      estimatedCostCents: 1
    });
    if (cloudRes.ok) {
      goodnightMode = "cloud_ai";
      goodnightMessage = cloudRes.text.slice(0, 800);
    }
  }

  const savedReview = await store.upsertDailyReview({
    ownerId,
    kstDate,
    data: {
      status,
      confirmed_outcomes: comparison.items,
      achievements_text: body.achievements_text !== undefined ? achievementsText : undefined,
      difficulties_text: body.difficulties_text !== undefined ? difficultiesText : undefined,
      helpful_methods_text: body.helpful_methods_text !== undefined ? helpfulMethodsText : undefined,
      incomplete_reason: body.incomplete_reason !== undefined ? incompleteReason : undefined,
      next_day_handoff_note: body.next_day_handoff_note !== undefined ? nextDayHandoffNote : undefined,
      linked_memo_ids: linkedMemoIds,
      created_candidate_ids: createdCandidateIds,
      goodnight_mode: goodnightMode,
      goodnight_message: goodnightMessage
    },
    nowIso
  });

  return jsonResponse(
    {
      ok: true,
      kst_date: kstDate,
      review: savedReview,
      comparison,
      saved_idea_memo: savedIdeaMemo,
      candidate: createdCandidate,
      auto_rolled_over: false,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}
