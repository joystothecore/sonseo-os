import {
  buildCloudRecoveryContextBlock,
  buildDeterministicRecoveryGuidance,
  buildSafetyFirstResponse,
  detectCrisisOrSafetyConcern,
  RECOVERY_ACTION_CHOICES,
  selectRecoveryContext,
  VALID_STALL_TYPES
} from "@sonseo/core";
import { hasFormulaInjection, hasSecretContent, neutralizeUntrustedText } from "@sonseo/google-bridge";
import { evaluateExternalSendPolicy, jsonResponse, readSafeJsonBody } from "../security.js";
import { safeFilterShareableMemories } from "../request-helpers.js";

const SAFE_RECOVERY_SESSION_ID_REGEX = /^rsess_[A-Za-z0-9_-]{3,80}$/;

export async function handleRecoveryDialogue({ method, requestId, request, nowFn, safeAudit, store, ownerId, memoryCore, env, aiRouter, persistLatestUsageEvent, usageLimiter }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const rawStall = String(parsed.data.stall_type ?? "other").trim().toLowerCase();
  const stallType = VALID_STALL_TYPES.has(rawStall) ? rawStall : "other";
  const userInput = String(parsed.data.user_input ?? "").trim().slice(0, 600);
  const rawEnergy = String(parsed.data.energy_mode ?? "normal").trim().toLowerCase();
  const energyMode = ["normal", "low", "recovery"].includes(rawEnergy) ? rawEnergy : "normal";
  const useAi = parsed.data.use_ai !== false;
  const requestedProvider = String(parsed.data.provider ?? "openai_api").trim().toLowerCase();
  const nowIso = new Date(nowFn()).toISOString();

  if (userInput && hasSecretContent(userInput)) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "RECOVERY_DIALOGUE_SECRET_BLOCKED",
      decision: "DENY",
      code: "SECRET_CONTENT_BLOCKED"
    });
    return jsonResponse(
      { ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId },
      { status: 400, requestId }
    );
  }

  // 1. Safety-first crisis override (deterministic, non-diagnostic)
  if (detectCrisisOrSafetyConcern(userInput)) {
    const safetyRes = buildSafetyFirstResponse();
    const savedSession =
      typeof store.createRecoverySession === "function"
        ? await store.createRecoverySession({
            ownerId,
            stallType,
            userInput: "[safety_override_redacted]",
            energyMode,
            linkedGoalId: null,
            referencedMemoryIds: [],
            responseMode: "safety_first",
            aiProvider: "deterministic_safety",
            guidanceText: safetyRes.guidance_text,
            nowIso
          })
        : null;
    return jsonResponse(
      {
        ok: true,
        session: savedSession,
        ...safetyRes,
        action_choices: safetyRes.suggested_choices,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  }

  // 2. Single-source approved memory, goal & paused checkpoint recall
  let rawMemories = [];
  try {
    if (typeof memoryCore.listMemories === "function") {
      const listed = await memoryCore.listMemories({ limit: 300 });
      rawMemories = safeFilterShareableMemories(listed?.items || []);
    }
  } catch {
    rawMemories = [];
  }
  const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
  const recoveryTasks =
    typeof store.listRecoveryTasks === "function" ? await store.listRecoveryTasks({ ownerId }) : [];

  const context = selectRecoveryContext({
    stallType,
    userInput,
    energyMode,
    memories: rawMemories,
    goals,
    recoveryTasks
  });

  // 3. Cloud AI (only approved cloud providers — NEVER local AI for core guidance) or ₩0 Deterministic Fallback
  let responseMode = "deterministic_fallback";
  let aiProviderUsed = "deterministic";
  let guidanceText = buildDeterministicRecoveryGuidance({ stallType, energyMode, context });
  let fallbackReason = useAi ? "AI_UNAVAILABLE" : "USER_DISABLED_AI";

  const isAllowedCloudProvider = requestedProvider === "openai_api" || requestedProvider === "gemini_paid_api";
  if (useAi && isAllowedCloudProvider) {
    const policy = evaluateExternalSendPolicy(env, { provider: requestedProvider });
    if (policy.allowed) {
      const promptPack = buildCloudRecoveryContextBlock({
        stallType,
        userInput: neutralizeUntrustedText(userInput).text,
        energyMode,
        context,
        includeSensitivePersonal: false
      });
      try {
        const aiRes = await aiRouter.generate({
          provider: requestedProvider,
          prompt: promptPack.userPrompt,
          systemPrompt: promptPack.systemPrompt,
          kind: "recovery_dialogue"
        });
        await persistLatestUsageEvent(store, usageLimiter);
        if (aiRes?.ok && String(aiRes.text || "").trim()) {
          responseMode = "cloud_ai";
          aiProviderUsed = aiRes.provider || requestedProvider;
          guidanceText = String(aiRes.text).trim();
          fallbackReason = null;
        } else {
          fallbackReason = aiRes?.code || "CLOUD_AI_FAILED";
        }
      } catch {
        fallbackReason = "CLOUD_AI_ERROR";
      }
    } else {
      fallbackReason = policy.code || "EXTERNAL_SEND_BLOCKED";
    }
  }

  const savedSession =
    typeof store.createRecoverySession === "function"
      ? await store.createRecoverySession({
          ownerId,
          stallType,
          userInput,
          energyMode,
          linkedGoalId: context.linked_goal_id,
          referencedMemoryIds: context.referenced_memory_ids,
          responseMode,
          aiProvider: aiProviderUsed,
          guidanceText,
          nowIso
        })
      : null;

  return jsonResponse(
    {
      ok: true,
      session: savedSession,
      response_mode: responseMode,
      ai_provider: aiProviderUsed,
      fallback_reason: fallbackReason,
      guidance_text: guidanceText,
      context,
      action_choices: RECOVERY_ACTION_CHOICES,
      timer_optional: true,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}

export async function handleRecoveryChoice({ method, requestId, recoverySessionChooseMatch, request, nowFn, store, ownerId, core }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const sessionId = recoverySessionChooseMatch[1];
  if (!SAFE_RECOVERY_SESSION_ID_REGEX.test(sessionId)) {
    return jsonResponse({ ok: false, code: "INVALID_RECOVERY_SESSION_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const actionType = String(parsed.data.action_type ?? "none").trim().toLowerCase();
  const actionText = String(parsed.data.action_text ?? "").trim().slice(0, 400);
  const usedTimer = Boolean(parsed.data.used_timer);
  if (actionText && hasSecretContent(actionText)) {
    return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const updated = await store.updateRecoverySessionChoice({
    sessionId,
    ownerId,
    actionType,
    actionText,
    usedTimer,
    nowIso
  });
  if (!updated.ok) {
    return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
  }

  let createdCheckpoint = null;
  let createdApprovalCandidate = null;
  if (actionType === "save_checkpoint" && actionText) {
    const cpRes = await core.saveRecoveryCheckpoint({
      ownerId,
      title: String(parsed.data.checkpoint_title || actionText).slice(0, 120),
      lastCheckpoint: actionText,
      priority: "normal"
    });
    if (cpRes?.ok) createdCheckpoint = cpRes.task || cpRes.recovery || null;
  } else if (actionType === "reschedule_candidate" && typeof store.createApproval === "function") {
    const expiresAtIso = new Date(nowFn() + 10 * 60 * 1000).toISOString();
    const apprRes = await store.createApproval({
      ownerId,
      actionType: "schedule_adjust_candidate",
      payload: {
        recovery_session_id: sessionId,
        summary: actionText || "재시작 탭에서 요청한 일정 조정 후보 (승인 전 자동 변경 금지)"
      },
      idempotencyKey: `rec_resched_${sessionId}_${Date.now()}`,
      expiresAtIso,
      nowIso
    });
    createdApprovalCandidate = apprRes?.approval || null;
  }

  return jsonResponse(
    {
      ok: true,
      code: updated.code,
      session: updated.session,
      checkpoint: createdCheckpoint,
      approval_candidate: createdApprovalCandidate,
      timer_skipped: !usedTimer,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}

export async function handleRecoveryFeedback({ method, requestId, recoverySessionFeedbackMatch, request, nowFn, store, ownerId, memoryCore }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const sessionId = recoverySessionFeedbackMatch[1];
  if (!SAFE_RECOVERY_SESSION_ID_REGEX.test(sessionId)) {
    return jsonResponse({ ok: false, code: "INVALID_RECOVERY_SESSION_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const feedback = parsed.data.feedback ? String(parsed.data.feedback).trim().toLowerCase() : null;
  const feedbackNote = String(parsed.data.feedback_note ?? "").trim().slice(0, 400);
  const saveAsCandidate = Boolean(parsed.data.save_as_memory_candidate);
  const candidateValue = String(parsed.data.candidate_value ?? feedbackNote ?? "").trim().slice(0, 400);

  if ((feedbackNote && hasSecretContent(feedbackNote)) || (candidateValue && hasSecretContent(candidateValue))) {
    return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  if ((feedbackNote && hasFormulaInjection(feedbackNote)) || (candidateValue && hasFormulaInjection(candidateValue))) {
    return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }

  const nowIso = new Date(nowFn()).toISOString();
  if (typeof store.getRecoverySession === "function") {
    const existingSession = await store.getRecoverySession({ sessionId, ownerId });
    if (!existingSession.ok) {
      return jsonResponse(
        { ok: false, code: existingSession.code, request_id: requestId },
        { status: existingSession.status, requestId }
      );
    }
  }
  let createdCandidate = null;
  if (saveAsCandidate && candidateValue && typeof memoryCore.createCandidate === "function") {
    const candRes = await memoryCore.createCandidate({
      category: "profile_preference",
      subject: "owner",
      attribute: "coping_pattern",
      value: candidateValue,
      sensitivity_level: "personal",
      source_label: `recovery_feedback:${sessionId}`,
      origin_type: "user_direct_statement",
      fact_type: "user_stated_fact"
    });
    if (candRes?.ok) {
      createdCandidate = candRes.candidate
        ? { ...candRes.candidate, id: candRes.candidate.candidate_id || candRes.candidate.id }
        : { id: candRes.candidate_id || null, status: "pending" };
    }
  }

  const updated = await store.updateRecoverySessionFeedback({
    sessionId,
    ownerId,
    feedback,
    feedbackNote,
    feedbackCandidateId: createdCandidate?.id || null,
    nowIso
  });
  if (!updated.ok) {
    return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
  }

  return jsonResponse(
    {
      ok: true,
      code: updated.code,
      session: updated.session,
      candidate: createdCandidate,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}
