/**
 * SONSEO OS — Stage 2 Optional Features:
 * - S2-OPT-01: Approved-Data Weekly/Monthly Life & Goal Pattern Summary (read-only, non-diagnostic, zero auto-goal mutation)
 * - S2-OPT-02: Optional PC Local AI Batch Assistant (loopback-only, non-24h PC, simple helper tasks only, ₩0 fallback)
 */

import { isoToKstDate } from "./daily-lifecycle.js";
import { hasProactiveSecret, sanitizeCandidateTitle } from "./proactive-engine.js";
import { LOCAL_HELPER_ELIGIBLE_TASKS, validateLocalHelperOutput, validateLocalNodeConfig } from "./ai-router.js";

const MAX_BATCH_JOBS = 20;

/**
 * S2-OPT-01: Deterministic ₩0 weekly (7d) or monthly (30d) pattern summary
 * using ONLY approved non-sensitive data. Never auto-mutates goals or schedules.
 */
export function buildLongTermPatternSummary({
  period = "weekly",
  cycles = [],
  reviews = [],
  goals = [],
  approvedMemories = [],
  nowIso = new Date().toISOString()
} = {}) {
  const normPeriod = String(period || "weekly").trim().toLowerCase() === "monthly" ? "monthly" : "weekly";
  const windowDays = normPeriod === "monthly" ? 30 : 7;
  const endKstDate = isoToKstDate(nowIso);
  const endMs = Date.parse(`${endKstDate}T00:00:00Z`);
  const startKstDate = Number.isFinite(endMs)
    ? new Date(endMs - (windowDays - 1) * 86400 * 1000).toISOString().slice(0, 10)
    : endKstDate;

  const inWindow = (d) => typeof d === "string" && d >= startKstDate && d <= endKstDate;
  const winCycles = (Array.isArray(cycles) ? cycles : []).filter((c) => inWindow(c?.kst_date));
  const winReviews = (Array.isArray(reviews) ? reviews : []).filter((r) => inWindow(r?.kst_date));

  const energyDistribution = { normal: 0, low: 0, recovery: 0 };
  let morningStartedDays = 0;
  let lateStartDays = 0;

  for (const c of winCycles) {
    if (c.status === "started" || c.morning_started_at) morningStartedDays += 1;
    if (c.is_late_start) lateStartDays += 1;
    const mode = ["normal", "low", "recovery"].includes(c.energy_mode) ? c.energy_mode : "normal";
    energyDistribution[mode] += 1;
  }

  let eveningCompletedDays = 0;
  let eveningSkippedDays = 0;
  const helpfulSnippets = [];
  const seenHelpful = new Set();

  for (const r of winReviews) {
    if (r.status === "skipped") eveningSkippedDays += 1;
    else if (r.status === "completed") eveningCompletedDays += 1;

    const rawHelpful = String(r.helpful_methods_text || r.achievements_text || "").trim();
    if (rawHelpful && !hasProactiveSecret(rawHelpful)) {
      const clean = sanitizeCandidateTitle(rawHelpful, 80);
      if (clean && !seenHelpful.has(clean)) {
        seenHelpful.add(clean);
        helpfulSnippets.push({ kst_date: r.kst_date, note: clean });
      }
    }
  }

  // Strictly filter approved non-sensitive, non-inferred memories only
  const safeApprovedMemories = (Array.isArray(approvedMemories) ? approvedMemories : []).filter((m) => {
    if (!m || typeof m !== "object") return false;
    const status = String(m.status || "approved").toLowerCase();
    const sens = String(m.sensitivity || "non_sensitive").toLowerCase();
    const origin = String(m.origin_type || "").toLowerCase();
    if (status === "revoked" || status === "pending" || status === "rejected") return false;
    if (sens === "prohibited" || sens === "sensitive_personal") return false;
    if (origin === "ai_inferred" || origin === "inferred") return false;
    if (hasProactiveSecret(String(m.value || ""))) return false;
    return true;
  });

  const activeGoals = (Array.isArray(goals) ? goals : [])
    .filter((g) => g && g.status === "active")
    .slice(0, 5)
    .map((g) => ({
      id: g.id,
      title: sanitizeCandidateTitle(g.title, 80),
      importance: g.importance || "high"
    }));

  const recordedDays = new Set([...winCycles.map((c) => c.kst_date), ...winReviews.map((r) => r.kst_date)]).size;
  const unrecordedDays = Math.max(0, windowDays - recordedDays);

  let gentleInsight = "기록된 날짜를 기준으로 나만의 속도를 이어가고 있어요.";
  if (recordedDays === 0) {
    gentleInsight = `최근 ${windowDays}일 기록이 비어 있어요. 쉬어가거나 미사용한 날도 모두 정상 상태입니다.`;
  } else if (energyDistribution.low + energyDistribution.recovery >= Math.ceil(recordedDays / 2)) {
    gentleInsight = "최근 에너지가 낮거나 충전이 필요한 날이 많았어요. 핵심 1개·가벼운 페이스를 유지하는 전략이 잘 맞습니다.";
  } else if (lateStartDays > 0) {
    gentleInsight = `늦은 시작(${lateStartDays}일)에도 클릭 시점 기준으로 하루를 이어갔어요. 정시보다 ‘다시 시작’이 훨씬 중요합니다.`;
  }

  return {
    period: normPeriod,
    window_days: windowDays,
    start_kst_date: startKstDate,
    end_kst_date: endKstDate,
    metrics: {
      recorded_days: recordedDays,
      unrecorded_days: unrecordedDays,
      morning_started_days: morningStartedDays,
      late_start_days: lateStartDays,
      evening_completed_days: eveningCompletedDays,
      evening_skipped_days: eveningSkippedDays,
      energy_distribution: energyDistribution,
      approved_memory_refs_count: safeApprovedMemories.length
    },
    active_goals: activeGoals,
    helpful_highlights: helpfulSnippets.slice(0, 5),
    gentle_insight: gentleInsight,
    data_coverage_note: `최근 ${windowDays}일 중 ${recordedDays}일 기록 반영 (미기록 ${unrecordedDays}일은 정상 휴식·미사용 처리)`,
    non_diagnostic_notice: "참고용 생활·목표 패턴 요약이며 의학적·심리적 진단이 아닙니다.",
    auto_goal_mutated: false,
    auto_schedule_mutated: false,
    external_ai_sent: false
  };
}

function deterministicBatchFallback(taskType, text) {
  const clean = sanitizeCandidateTitle(text, 120);
  if (taskType === "simple_classification") {
    let label = "일반 메모";
    if (/회의|미팅|약속|일정|예약/.test(clean)) label = "일정 후보";
    else if (/마감|제출|보내기|확인|검토|할 일/.test(clean)) label = "할 일 후보";
    else if (/아이디어|기획|생각/.test(clean)) label = "아이디어";
    else if (/산책|수면|운동|컨디션/.test(clean)) label = "생활 기록";
    return { label, summary: clean, items: [], read_only_candidate: true, auto_mutated: false };
  }
  if (taskType === "simple_summary" || taskType === "daily_log_cleanup") {
    return {
      label: "₩0 규칙 정리",
      summary: clean.slice(0, 80),
      items: clean ? [clean.slice(0, 80)] : [],
      read_only_candidate: true,
      auto_mutated: false
    };
  }
  return {
    label: "₩0 규칙 추출",
    summary: clean.slice(0, 90),
    items: clean ? [clean.slice(0, 90)] : [],
    read_only_candidate: true,
    auto_mutated: false
  };
}

/**
 * S2-OPT-02: Optional PC Local AI Batch Assistant.
 * - Non-24h PC: gracefully falls back to ₩0 deterministic code when local PC is offline/sleeping
 * - Loopback-only, zero external egress, zero direct mutation
 * - Strictly blocks core reasoning / Core Task / recovery dialogue substitution (0%)
 */
export async function runLocalAiBatchAssistant({
  jobs = [],
  localNode = { enabled: false, online: false },
  localExecutor = null,
  nowIso = new Date().toISOString()
} = {}) {
  const inputJobs = Array.isArray(jobs) ? jobs : [];
  if (inputJobs.length > MAX_BATCH_JOBS) {
    return {
      ok: false,
      code: "BATCH_LIMIT_EXCEEDED",
      max_jobs: MAX_BATCH_JOBS,
      results: [],
      local_ai_substituted_core: false,
      external_egress: false,
      auto_mutated: false
    };
  }

  const nodeCheck = validateLocalNodeConfig(localNode);
  const canUseLocal = nodeCheck.valid && typeof localExecutor === "function";

  const results = [];
  let localExecutedCount = 0;
  let fallbackCount = 0;
  let blockedCount = 0;

  for (let i = 0; i < inputJobs.length; i += 1) {
    const job = inputJobs[i] || {};
    const jobId = String(job.job_id || `job_${i + 1}`).slice(0, 64);
    const taskType = String(job.task_type || "").trim();
    const text = String(job.text || "").trim();

    if (!LOCAL_HELPER_ELIGIBLE_TASKS.has(taskType)) {
      blockedCount += 1;
      results.push({
        job_id: jobId,
        task_type: taskType,
        status: "blocked_core_task",
        reason_code: "LOCAL_CORE_SUBSTITUTION_FORBIDDEN",
        execution_mode: "blocked",
        read_only_candidate: true,
        auto_mutated: false
      });
      continue;
    }

    if (hasProactiveSecret(text)) {
      blockedCount += 1;
      results.push({
        job_id: jobId,
        task_type: taskType,
        status: "blocked_secret",
        reason_code: "SECRET_CONTENT_BLOCKED",
        execution_mode: "blocked",
        read_only_candidate: true,
        auto_mutated: false
      });
      continue;
    }

    let usedLocal = false;
    let output = null;
    let reasonCode = nodeCheck.valid ? "LOCAL_EXECUTOR_NOT_ATTACHED_FALLBACK" : `LOCAL_FALLBACK_${nodeCheck.reason_code}`;

    if (canUseLocal) {
      try {
        const raw = await localExecutor({ jobId, taskType, text, endpointUrl: localNode.endpoint_url });
        const validated = validateLocalHelperOutput({ taskType, rawOutput: raw });
        if (validated.ok) {
          usedLocal = true;
          output = validated.result;
          reasonCode = "LOCAL_AI_HELPER_OK";
          localExecutedCount += 1;
        } else {
          reasonCode = validated.code;
        }
      } catch {
        reasonCode = "LOCAL_NODE_ERROR_FALLBACK";
      }
    }

    if (!usedLocal) {
      output = deterministicBatchFallback(taskType, text);
      fallbackCount += 1;
    }

    results.push({
      job_id: jobId,
      task_type: taskType,
      status: "ok",
      execution_mode: usedLocal ? "local_ai_helper" : "deterministic_fallback",
      reason_code: reasonCode,
      output,
      read_only_candidate: true,
      auto_mutated: false
    });
  }

  return {
    ok: true,
    processed_at: nowIso,
    local_node_status: nodeCheck.reason_code,
    requires_24h_pc: false,
    summary: {
      total: inputJobs.length,
      local_executed: localExecutedCount,
      deterministic_fallback: fallbackCount,
      blocked: blockedCount
    },
    local_ai_substituted_core: false,
    external_egress: false,
    auto_mutated: false,
    results
  };
}
