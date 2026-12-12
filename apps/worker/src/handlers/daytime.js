import { buildAdaptiveDayProposal, evaluateGoalCompassDrift, isoToKstDate } from "@sonseo/core";
import { hasFormulaInjection, hasSecretContent } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { HHMM_REGEX, DATE_KST_REGEX } from "../request-helpers.js";

const SAFE_CORE_TASK_ID_REGEX = /^dct_[A-Za-z0-9_-]{3,80}$/;

export async function handleCoreTaskDecision({ method, requestId, coreTaskDecisionMatch, request, nowFn, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const taskId = coreTaskDecisionMatch[1];
  if (!SAFE_CORE_TASK_ID_REGEX.test(taskId)) {
    return jsonResponse({ ok: false, code: "INVALID_CORE_TASK_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const decision = String(parsed.data.decision ?? "").trim().toLowerCase();
  if (!["approve", "reduce", "defer", "reject"].includes(decision)) {
    return jsonResponse({ ok: false, code: "INVALID_DECISION", request_id: requestId }, { status: 400, requestId });
  }
  const editedTitle = parsed.data.title !== undefined ? String(parsed.data.title).trim() : undefined;
  const editedCriteria = parsed.data.done_criteria !== undefined ? String(parsed.data.done_criteria).trim() : undefined;
  if ((editedTitle && hasSecretContent(editedTitle)) || (editedCriteria && hasSecretContent(editedCriteria))) {
    return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  if ((editedTitle && hasFormulaInjection(editedTitle)) || (editedCriteria && hasFormulaInjection(editedCriteria))) {
    return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }

  const patch = {};
  if (editedTitle) patch.title = editedTitle;
  if (editedCriteria) patch.done_criteria = editedCriteria;
  if (parsed.data.start_time_kst !== undefined) {
    const stTime = String(parsed.data.start_time_kst).trim();
    if (stTime && !HHMM_REGEX.test(stTime)) {
      return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
    }
    patch.start_time_kst = stTime;
  }
  if (decision === "approve") {
    patch.approval_status = "approved";
    patch.execution_status = "in_progress";
  } else if (decision === "reduce") {
    patch.approval_status = "approved";
    patch.execution_status = "in_progress";
    patch.is_lite_mode = true;
    patch.estimated_minutes = 10;
    patch.steps = [{ text: "10분만 열어서 첫 1단계만 가볍게 확인하기", minutes: 10 }];
  } else if (decision === "defer") {
    patch.approval_status = "deferred";
    patch.execution_status = "deferred";
  } else {
    patch.approval_status = "rejected";
    patch.execution_status = "deferred";
  }

  const nowIso = new Date(nowFn()).toISOString();
  const updated = await store.updateDailyCoreTask({ taskId, ownerId, patch, nowIso, expectedUpdatedAt: parsed.data.expected_updated_at });
  if (!updated.ok) {
    return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
  }
  return jsonResponse({ ok: true, code: updated.code, task: updated.task, request_id: requestId }, { status: 200, requestId });
}

export async function handleCoreTaskStatus({ method, requestId, coreTaskStatusMatch, request, nowFn, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const taskId = coreTaskStatusMatch[1];
  if (!SAFE_CORE_TASK_ID_REGEX.test(taskId)) {
    return jsonResponse({ ok: false, code: "INVALID_CORE_TASK_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  if (parsed.data.user_confirmed !== true) {
    return jsonResponse(
      { ok: false, code: "USER_CONFIRMATION_REQUIRED", message: "일정 경과나 추정만으로 자동 완료할 수 없습니다.", request_id: requestId },
      { status: 403, requestId }
    );
  }
  const execStatus = String(parsed.data.execution_status ?? "").trim().toLowerCase();
  if (!["pending", "in_progress", "completed", "paused", "deferred"].includes(execStatus)) {
    return jsonResponse({ ok: false, code: "INVALID_EXECUTION_STATUS", request_id: requestId }, { status: 400, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const updated = await store.updateDailyCoreTask({
    taskId,
    ownerId,
    expectedUpdatedAt: parsed.data.expected_updated_at,
    patch: { execution_status: execStatus },
    nowIso
  });
  if (!updated.ok) {
    return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
  }
  return jsonResponse({ ok: true, code: updated.code, task: updated.task, auto_completed: false, request_id: requestId }, { status: 200, requestId });
}

export async function handleDayCondition({ method, requestId, request, nowFn, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const energyMode = String(parsed.data.energy_mode ?? "").trim().toLowerCase();
  if (!["normal", "low", "recovery"].includes(energyMode)) {
    return jsonResponse({ ok: false, code: "INVALID_ENERGY_MODE", request_id: requestId }, { status: 400, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const rawDate = parsed.data.date ? String(parsed.data.date).trim() : "";
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const kstDate = rawDate || isoToKstDate(nowIso);
  const cycle = await store.upsertDailyCycle({
    ownerId,
    kstDate,
    data: { energy_mode: energyMode },
    nowIso
  });
  const recentCycles =
    typeof store.listRecentDailyCycles === "function"
      ? await store.listRecentDailyCycles({ ownerId, limit: 3 })
      : [cycle];
  const coreTasks =
    typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
  const proposal = buildAdaptiveDayProposal({ energyMode, recentCycles, coreTasks });
  return jsonResponse(
    { ok: true, kst_date: kstDate, cycle, proposal, request_id: requestId },
    { status: 200, requestId }
  );
}

export async function handleGoalCheck({ method, requestId, request, store, ownerId, nowFn }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const currentActivity = String(parsed.data.current_activity ?? "").trim().slice(0, 300);
  if (!currentActivity) {
    return jsonResponse({ ok: false, code: "EMPTY_ACTIVITY", request_id: requestId }, { status: 400, requestId });
  }
  if (hasSecretContent(currentActivity)) {
    return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  if (hasFormulaInjection(currentActivity)) {
    return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
  }
  const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
  const check = evaluateGoalCompassDrift({ currentActivity, activeGoals: goals });

  let savedIdeaMemo = null;
  if (parsed.data.save_as_idea === true && typeof store.saveMemo === "function") {
    const nowIso = new Date(nowFn()).toISOString();
    savedIdeaMemo = await store.saveMemo({
      ownerId,
      kind: "idea",
      content: currentActivity,
      tags: ["목표점검", "아이디어보관"],
      sourceChannel: "web",
      nowIso
    });
  }
  return jsonResponse(
    { ok: true, check, saved_idea_memo: savedIdeaMemo, request_id: requestId },
    { status: 200, requestId }
  );
}
