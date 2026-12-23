import { neutralizeUntrustedText } from "@sonseo/google-bridge";
import {
  applyValidatedCloudMorningRecommendation,
  buildCloudMorningPrompt,
  buildCoreTaskCandidatePool,
  buildDataFreshnessReport,
  buildDeterministicMorningMotivation,
  computeRemainingScheduleBudget,
  isoToKstDate,
  selectDeterministicCoreTask
} from "@sonseo/core";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX, safeFilterShareableMemories } from "../request-helpers.js";

export async function handleMorning({ method, requestId, request, nowFn, store, ownerId, runtime, memoryCore, executeSharedM5CloudCall, env }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const body = parsed.ok ? parsed.data || {} : {};
  const nowIso = new Date(nowFn()).toISOString();
  const startedAtIso =
    body.started_at && Number.isFinite(Date.parse(String(body.started_at)))
      ? new Date(Date.parse(String(body.started_at))).toISOString()
      : nowIso;
  const rawDate = body.date ? String(body.date).trim() : "";
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const kstDate = rawDate || isoToKstDate(startedAtIso) || isoToKstDate(nowIso);
  const energyMode = ["normal", "low", "recovery"].includes(String(body.energy_mode || "").toLowerCase())
    ? String(body.energy_mode).toLowerCase()
    : "normal";
  const forceReplan = Boolean(body.force_replan);
  const useAi = body.use_ai !== false;
  const requestedProvider = String(body.provider ?? "openai_api").trim().toLowerCase();

  // Shared D1 atomic morning-start claim (works across separate Worker instances, zero duplicate AI calls)
  const claimToken = `mcl_${requestId}`;
  const staleBeforeIso = new Date(nowFn() - 90_000).toISOString();
  let existingCycle =
    typeof store.getDailyCycle === "function" ? await store.getDailyCycle({ ownerId, kstDate }) : null;
  let allowCloudForThisStart = useAi;

  if (!forceReplan) {
    if (typeof store.claimDailyCycleMorningStart === "function") {
      const claim = await store.claimDailyCycleMorningStart({
        ownerId,
        kstDate,
        claimToken,
        nowIso,
        staleBeforeIso
      });
      existingCycle = claim.cycle || existingCycle;

      if (claim.state === "already_started") {
        const existingTasks =
          typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
        return jsonResponse(
          {
            ok: true,
            reused: true,
            kst_date: kstDate,
            cycle: existingCycle,
            core_tasks: existingTasks,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      if (claim.state === "in_progress") {
        // Another Worker instance holds the atomic D1 claim -> wait briefly for completion (zero duplicate AI call)
        let latestCycle = existingCycle;
        for (let attempt = 0; attempt < 25; attempt += 1) {
          await new Promise((r) => setTimeout(r, 20));
          latestCycle = await store.getDailyCycle({ ownerId, kstDate });
          if (latestCycle && latestCycle.status === "started") break;
        }
        const latestTasks =
          typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
        return jsonResponse(
          {
            ok: true,
            reused: true,
            in_progress: latestCycle?.status !== "started",
            kst_date: kstDate,
            cycle: latestCycle,
            core_tasks: latestTasks,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      if (claim.state === "uncertain_fallback") {
        // Previous paid AI call had uncertain outcome -> NEVER retry paid AI; complete with ₩0 deterministic plan
        allowCloudForThisStart = false;
      }
    } else if (existingCycle && existingCycle.status === "started") {
      const existingTasks =
        typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
      return jsonResponse(
        {
          ok: true,
          reused: true,
          kst_date: kstDate,
          cycle: existingCycle,
          core_tasks: existingTasks,
          request_id: requestId
        },
        { status: 200, requestId }
      );
    }
  }

  let aiDispatchedFlag = false;
  try {
    const prefs =
      typeof store.getProactivePrefs === "function"
        ? await store.getProactivePrefs({ ownerId })
        : { morning_time_kst: "06:30", evening_time_kst: "21:30" };

    let events = [];
    let eventsDegraded = false;
    try {
      events =
        typeof runtime.calendarTasks.listEventsByDate === "function"
          ? await runtime.calendarTasks.listEventsByDate(kstDate)
          : await runtime.calendarTasks.listTodayEvents();
    } catch {
      eventsDegraded = true;
    }

    let tasks = [];
    let tasksDegraded = false;
    try {
      tasks = await runtime.calendarTasks.listOpenTasks();
    } catch {
      tasksDegraded = true;
    }

    let memories = [];
    try {
      if (typeof memoryCore.listMemories === "function") {
        const listed = await memoryCore.listMemories({ limit: 300 });
        memories = safeFilterShareableMemories(listed?.items || []);
      }
    } catch {
      memories = [];
    }

    const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
    const recoveryTasks =
      typeof store.listRecoveryTasks === "function" ? await store.listRecoveryTasks({ ownerId }) : [];
    const recoverySessions =
      typeof store.listRecoverySessions === "function" ? await store.listRecoverySessions({ ownerId, limit: 10 }) : [];
    const prevReview =
      typeof store.getLatestDailyReviewBefore === "function"
        ? await store.getLatestDailyReviewBefore({ ownerId, beforeKstDate: kstDate })
        : null;

    const budget = computeRemainingScheduleBudget({
      startedAtIso,
      events,
      morningTimeKst: prefs.morning_time_kst || "06:30",
      eveningTimeKst: prefs.evening_time_kst || "21:30"
    });
    const freshness = buildDataFreshnessReport({
      eventsDegraded,
      tasksDegraded,
      goals,
      memories,
      recoverySessions,
      nowMs: nowFn()
    });
    if (existingCycle?.data_freshness?.handoff_skipped_ref) {
      freshness.handoff_skipped_ref = existingCycle.data_freshness.handoff_skipped_ref;
    }

    const fallbackTask = selectDeterministicCoreTask({
      budget,
      energyMode,
      tasks,
      goals,
      recoveryTasks
    });
    const candidatePool = buildCoreTaskCandidatePool({
      tasks,
      goals,
      recoveryTasks,
      previousHandoff:
        prevReview && freshness.handoff_skipped_ref !== `handoff:${prevReview.kst_date}` ? prevReview : null
    });

    let candidateTask = fallbackTask;
    let analysisMode = "deterministic_fallback";
    let motivationNote = buildDeterministicMorningMotivation({ budget, energyMode, coreTask: fallbackTask });
    let aiCallsDelta = 0;
    let cloudValidationCode = "DETERMINISTIC_DEFAULT";
    let finalClaimState = "completed";

    if (allowCloudForThisStart) {
      const forPrompt = task => task?.source_kind === "google_task"
        ? { ...task, title: neutralizeUntrustedText(task.title).text }
        : task;
      const promptPack = buildCloudMorningPrompt({
        kstDate,
        budget,
        freshness,
        energyMode,
        coreTask: forPrompt(fallbackTask),
        candidatePool: candidatePool.map(forPrompt),
        goals,
        memories
      });
      aiDispatchedFlag = true;
      if (!forceReplan && typeof store.updateDailyCycleClaimState === "function") {
        await store.updateDailyCycleClaimState({
          ownerId,
          kstDate,
          claimToken,
          state: "ai_dispatched",
          nowIso
        });
      }
      const cloudRes = await executeSharedM5CloudCall({
        runtime,
        env,
        ownerId,
        taskType: "core_task_selection",
        requestedProvider,
        prompt: promptPack.userPrompt,
        systemPrompt: promptPack.systemPrompt,
        kind: "morning_start",
        estimatedCostCents: 1
      });
      if (cloudRes.ok) {
        const validated = applyValidatedCloudMorningRecommendation({
          rawAiText: cloudRes.text,
          candidatePool,
          fallbackTask,
          budget,
          events,
          energyMode
        });
        candidateTask = validated.coreTask;
        motivationNote = validated.motivationNote;
        analysisMode = "cloud_ai";
        aiCallsDelta = 1;
        cloudValidationCode = validated.validationCode;
      } else if (cloudRes.uncertain) {
        finalClaimState = "uncertain";
        cloudValidationCode = "CLOUD_UNCERTAIN_FALLBACK";
      }
    } else if (!useAi) {
      finalClaimState = "completed";
    } else {
      finalClaimState = "uncertain";
      cloudValidationCode = "CLOUD_UNCERTAIN_FALLBACK";
    }

    freshness.morning_claim = {
      token: claimToken,
      state: finalClaimState,
      claimed_at: nowIso,
      updated_at: nowIso
    };

    const savedCycle = await store.upsertDailyCycle({
      ownerId,
      kstDate,
      data: {
        morning_started_at: startedAtIso,
        is_late_start: budget.is_late_start,
        energy_mode: energyMode,
        available_minutes: budget.available_minutes,
        conflicts: budget.conflicts,
        data_freshness: freshness,
        morning_analysis_mode: analysisMode,
        morning_ai_calls: Number(existingCycle?.morning_ai_calls || 0) + aiCallsDelta,
        morning_summary: `${budget.started_at_kst} 기점 · 남은 가용 ${budget.available_minutes}분 · 충돌 ${budget.conflicts.length}건`,
        motivation_note: motivationNote,
        status: "started"
      },
      nowIso
    });

    const existingTasks =
      typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
    let coreTasks = existingTasks;
    if (existingTasks.length === 0 || forceReplan) {
      const savedTask = await store.saveDailyCoreTask({
        ownerId,
        cycleId: savedCycle.id,
        kstDate,
        task: candidateTask,
        nowIso
      });
      coreTasks = [...existingTasks, savedTask];
    }

    return jsonResponse(
      {
        ok: true,
        reused: false,
        kst_date: kstDate,
        cycle: savedCycle,
        core_tasks: coreTasks,
        budget,
        freshness,
        cloud_validation_code: cloudValidationCode,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  } catch (err) {
    if (!forceReplan && typeof store.updateDailyCycleClaimState === "function") {
      await store.updateDailyCycleClaimState({
        ownerId,
        kstDate,
        claimToken,
        state: aiDispatchedFlag ? "uncertain" : "pre_call_failed",
        nowIso: new Date(nowFn()).toISOString()
      });
    }
    throw err;
  }
}
