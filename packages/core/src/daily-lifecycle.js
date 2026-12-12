/**
 * SONSEO OS — Stage 2 S2-M1 Daily Life Cycle: Morning Start & Core Task Engine
 *
 * Guarantees:
 * 1. Deterministic ₩0 time budget, conflict detection, and data freshness/staleness reporting.
 * 2. Actual button-press timestamp anchor: NEVER schedules new work into elapsed time.
 * 3. Original ID reference (`source_kind` + `source_ref_id`): zero duplicate storage.
 * 4. Cloud AI minimal non-sensitive context (excludes `prohibited` and `sensitive_personal`) with fence stripping.
 * 5. Rule-based ₩0 fallback when cloud AI is disabled/unavailable/over-budget (NEVER substitutes local AI).
 */

import { isActiveApprovedMemory, isUnconfirmedInference } from "./memory-views.js";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const STALE_RECORD_HOURS = 48;

function stripFenceDelimiters(text) {
  return String(text || "").replace(/<<<OWNER_MEMORY_DATA_(?:BEGIN|END)>>>/gi, "").trim();
}

export function hhmmToMinutes(hhmm, fallbackMin = 390) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  if (!m) return fallbackMin;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMin;
  return h * 60 + min;
}

export function minutesToHhmm(totalMin) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}:${m}`;
}

export function isoToKstMinutes(isoString) {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return null;
  const kst = new Date(ms + KST_OFFSET_MS);
  return kst.getUTCHours() * 60 + kst.getUTCMinutes();
}

export function isoToKstDate(isoString) {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseEventIntervalMinutes(evt) {
  if (!evt || typeof evt !== "object") return null;
  if (evt.allDay || evt.all_day) return null;
  const startRaw = evt.start || evt.startTime || evt.start_time || "";
  const endRaw = evt.end || evt.endTime || evt.end_time || "";
  let sMin = null;
  let eMin = null;

  if (/^\d{1,2}:\d{2}$/.test(String(startRaw))) {
    sMin = hhmmToMinutes(startRaw, null);
  } else if (startRaw) {
    sMin = isoToKstMinutes(startRaw);
  }
  if (/^\d{1,2}:\d{2}$/.test(String(endRaw))) {
    eMin = hhmmToMinutes(endRaw, null);
  } else if (endRaw) {
    eMin = isoToKstMinutes(endRaw);
  }

  if (sMin === null) return null;
  if (eMin === null || eMin <= sMin) eMin = Math.min(23 * 60 + 59, sMin + 60);
  return {
    id: evt.id || null,
    title: String(evt.title || evt.summary || "확정 일정"),
    startMin: sMin,
    endMin: eMin,
    startHhmm: minutesToHhmm(sMin),
    endHhmm: minutesToHhmm(eMin)
  };
}

export function computeRemainingScheduleBudget({
  startedAtIso,
  events = [],
  morningTimeKst = "06:30",
  eveningTimeKst = "21:30",
  bufferMinutesPerEvent = 15
} = {}) {
  const morningMin = hhmmToMinutes(morningTimeKst, 6 * 60 + 30);
  const eveningMin = hhmmToMinutes(eveningTimeKst, 21 * 60 + 30);
  const actualStartMin = isoToKstMinutes(startedAtIso) ?? morningMin;
  const isLateStart = actualStartMin > morningMin + 15;
  const effectiveAnchorMin = Math.max(actualStartMin, morningMin);

  const parsedEvents = (events || [])
    .map(parseEventIntervalMinutes)
    .filter(Boolean)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  // Detect overlapping conflicts among confirmed events
  const conflicts = [];
  for (let i = 0; i < parsedEvents.length; i += 1) {
    for (let j = i + 1; j < parsedEvents.length; j += 1) {
      const a = parsedEvents[i];
      const b = parsedEvents[j];
      if (b.startMin < a.endMin) {
        conflicts.push({
          event_a_id: a.id,
          event_b_id: b.id,
          overlap_start_kst: minutesToHhmm(Math.max(a.startMin, b.startMin)),
          overlap_end_kst: minutesToHhmm(Math.min(a.endMin, b.endMin))
        });
      }
    }
  }

  // Filter events remaining after the actual start anchor (never schedule into elapsed time!)
  const remainingEvents = parsedEvents.filter((e) => e.endMin > effectiveAnchorMin && e.startMin < eveningMin);

  // Merge busy intervals (with travel/rest buffer) to find conflict-free windows
  const busy = remainingEvents
    .map((e) => ({
      start: Math.max(effectiveAnchorMin, e.startMin),
      end: Math.min(eveningMin, e.endMin + bufferMinutesPerEvent)
    }))
    .sort((a, b) => a.start - b.start);

  const mergedBusy = [];
  for (const b of busy) {
    if (mergedBusy.length === 0 || b.start > mergedBusy[mergedBusy.length - 1].end) {
      mergedBusy.push({ ...b });
    } else {
      mergedBusy[mergedBusy.length - 1].end = Math.max(mergedBusy[mergedBusy.length - 1].end, b.end);
    }
  }

  const freeWindows = [];
  let cursor = effectiveAnchorMin + 15; // 15-min gentle ramp-up after pressing start
  for (const b of mergedBusy) {
    if (b.start > cursor) {
      freeWindows.push({ startMin: cursor, endMin: b.start, durationMin: b.start - cursor });
    }
    cursor = Math.max(cursor, b.end);
  }
  if (eveningMin > cursor) {
    freeWindows.push({ startMin: cursor, endMin: eveningMin, durationMin: eveningMin - cursor });
  }

  const availableMinutes = freeWindows.reduce((acc, w) => acc + Math.max(0, w.durationMin), 0);
  const firstSlot = freeWindows.find((w) => w.durationMin >= 20) || freeWindows[0] || null;

  return {
    started_at_kst: minutesToHhmm(actualStartMin),
    morning_benchmark_kst: morningTimeKst,
    evening_benchmark_kst: eveningTimeKst,
    is_late_start: isLateStart,
    remaining_event_count: remainingEvents.length,
    available_minutes: availableMinutes,
    conflicts,
    recommended_slot_start_kst: firstSlot ? minutesToHhmm(firstSlot.startMin) : minutesToHhmm(Math.min(eveningMin, actualStartMin + 15)),
    recommended_slot_max_minutes: firstSlot ? firstSlot.durationMin : 0
  };
}

export function buildDataFreshnessReport({
  eventsDegraded = false,
  tasksDegraded = false,
  goals = [],
  memories = [],
  recoverySessions = [],
  nowMs = Date.now()
} = {}) {
  const activeMemories = (memories || []).filter((m) => isActiveApprovedMemory(m) && !isUnconfirmedInference(m));
  const healthMemories = activeMemories.filter((m) => String(m.category || "").toLowerCase() === "health_medication");
  const latestHealthTs = healthMemories
    .map((m) => Date.parse(m.recorded_at || m.updated_at || ""))
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];

  const latestEnergySession = (recoverySessions || []).find((s) => s && s.energy_mode);
  const latestEnergyTs = latestEnergySession ? Date.parse(latestEnergySession.created_at || "") : NaN;

  const healthAgeHours = Number.isFinite(latestHealthTs) ? Math.round((nowMs - latestHealthTs) / 3600_000) : null;
  const energyAgeHours = Number.isFinite(latestEnergyTs) ? Math.round((nowMs - latestEnergyTs) / 3600_000) : null;

  return {
    calendar: { source: "google_calendar", status: eventsDegraded ? "degraded" : "ok" },
    tasks: { source: "google_tasks", status: tasksDegraded ? "degraded" : "ok" },
    goals: { source: "d1_goals", count: (goals || []).filter((g) => g && g.status === "active").length },
    health_status: {
      source: "memory_core",
      missing: healthMemories.length === 0,
      age_hours: healthAgeHours,
      is_stale: healthAgeHours !== null && healthAgeHours > STALE_RECORD_HOURS,
      note:
        healthMemories.length === 0
          ? "건강 기록 없음 (현재 상태 단정 금지)"
          : healthAgeHours !== null && healthAgeHours > STALE_RECORD_HOURS
            ? `${healthAgeHours}시간 전 기록 (현재 상태로 단정하지 않음)`
            : "최근 확인 기록"
    },
    energy_report: {
      source: "d1_recovery_sessions",
      missing: !latestEnergySession,
      age_hours: energyAgeHours,
      is_stale: energyAgeHours !== null && energyAgeHours > STALE_RECORD_HOURS
    }
  };
}

export function selectDeterministicCoreTask({
  budget,
  energyMode = "normal",
  tasks = [],
  goals = [],
  recoveryTasks = []
} = {}) {
  const safeEnergy = ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal";
  const openTasks = (tasks || []).filter((t) => t && t.status !== "completed");
  const pausedRecovery = (recoveryTasks || []).filter((r) => r && r.status !== "completed");
  const activeGoals = (goals || []).filter((g) => g && g.status === "active");

  const startTimeKst = budget?.recommended_slot_start_kst || "07:00";
  const maxAvail = Number(budget?.available_minutes || 0);

  let sourceKind = "new_candidate";
  let sourceRefId = null;
  let title = "오늘 가장 중요한 한 가지 정리하기";
  let selectionReason = "등록된 마감 태스크가 없어 현재 목표를 기준으로 핵심 행동 후보를 제안했습니다.";
  let doneCriteria = "핵심 1단계 완료 후 사용자 직접 확인";

  if (openTasks.length > 0) {
    const picked = openTasks[0];
    sourceKind = "google_task";
    sourceRefId = String(picked.id || "");
    title = String(picked.title || "핵심 할 일").slice(0, 180);
    selectionReason = activeGoals[0]
      ? `활성 목표 「${activeGoals[0].title}」 흐름과 연결된 미완료 할 일입니다.`
      : "오늘 처리할 미완료 Google Task 중 우선순위가 가장 높은 항목입니다.";
    doneCriteria = "태스크 체크 완료 (사용자 직접 확인 전용)";
  } else if (pausedRecovery.length > 0) {
    const cp = pausedRecovery[0];
    sourceKind = "recovery_task";
    sourceRefId = String(cp.id || "");
    title = String(cp.title || "중단된 작업 이어가기").slice(0, 180);
    selectionReason = `이전에 멈춘 중단 지점("${cp.last_checkpoint}")에서 부담 없이 이어갈 수 있습니다.`;
    doneCriteria = cp.first_tiny_step || "첫 작은 단계 1개 완료 확인";
  } else if (activeGoals.length > 0) {
    const g = activeGoals[0];
    sourceKind = "goal";
    sourceRefId = String(g.id || "");
    title = `${g.title} — 오늘 핵심 1단계 진행`;
    selectionReason = `활성 목표의 시작 이유("${g.reason}")에 직접 연결되는 행동입니다.`;
    doneCriteria = g.done_criteria || "오늘 정한 1단계 완료 확인";
  }

  const isLite = safeEnergy === "low" || safeEnergy === "recovery" || maxAvail < 35;
  const baseMinutes = safeEnergy === "recovery" ? 10 : isLite ? 15 : Math.min(45, Math.max(20, maxAvail));

  const steps = isLite
    ? [{ text: `부담 없이 「${title.slice(0, 40)}」 열어서 첫 부분만 확인하기`, minutes: baseMinutes }]
    : [
        { text: "작업 자료·화면 열고 범위 확인하기", minutes: Math.min(10, Math.max(5, Math.round(baseMinutes * 0.25))) },
        { text: `「${title.slice(0, 40)}」 핵심 부분 집중 실행`, minutes: Math.max(10, Math.round(baseMinutes * 0.55)) },
        { text: "진행 상태 체크 및 다음 중단 지점 남기기", minutes: Math.max(5, Math.round(baseMinutes * 0.2)) }
      ];

  const reducedFallback = {
    title: `[10분 초경량] ${title.slice(0, 60)}`,
    estimated_minutes: 10,
    steps: [{ text: "10분만 열어서 첫 1단계만 가볍게 확인하기", minutes: 10 }],
    done_criteria: "10분 확인 또는 중단 지점 메모"
  };

  return {
    source_kind: sourceKind,
    source_ref_id: sourceRefId,
    title,
    selection_reason: selectionReason,
    start_time_kst: startTimeKst,
    estimated_minutes: baseMinutes,
    steps,
    reduced_fallback: reducedFallback,
    done_criteria: doneCriteria,
    is_lite_mode: isLite,
    approval_status: "candidate",
    execution_status: "pending"
  };
}

export function buildDeterministicMorningMotivation({ budget, energyMode = "normal", coreTask }) {
  const startLabel = budget?.started_at_kst || "06:30";
  if (energyMode === "recovery") {
    return `[₩0 규칙 안내] ${startLabel} 기점 충전 데이 기준입니다. 필수 일정 외에는 무리하지 않고, 원할 때만 10분 초경량 행동 또는 보류를 선택하세요.`;
  }
  if (budget?.is_late_start) {
    return `[₩0 규칙 안내] ${startLabel} 기점으로 남은 가용 시간(${budget.available_minutes}분)에 맞춰 핵심 행동 「${coreTask.title}」 1건만 배치했습니다. 지나간 시간은 비워두었습니다.`;
  }
  return `[₩0 규칙 안내] ${startLabel} 정시 출발 기준입니다. 남은 가용 시간(${budget?.available_minutes || 0}분) 안에 「${coreTask.title}」 1건부터 차분히 시작해 보세요.`;
}

export function buildCoreTaskCandidatePool({
  tasks = [],
  goals = [],
  recoveryTasks = [],
  previousHandoff = null
} = {}) {
  const pool = [];
  if (previousHandoff && previousHandoff.next_day_handoff_note) {
    const refId = `handoff:${previousHandoff.kst_date || "prev"}`;
    pool.push({
      cand_key: `new_candidate:${refId}`,
      source_kind: "new_candidate",
      source_ref_id: refId,
      title: String(previousHandoff.next_day_handoff_note).slice(0, 180),
      done_criteria: "어제 남긴 첫 행동 완료 확인",
      default_reason: `어제(${previousHandoff.kst_date}) 저녁에 직접 남긴 ‘내일 첫 행동’입니다.`
    });
  }
  for (const t of (tasks || []).filter((x) => x && x.status !== "completed").slice(0, 6)) {
    const refId = String(t.id || "");
    if (!refId) continue;
    pool.push({
      cand_key: `google_task:${refId}`,
      source_kind: "google_task",
      source_ref_id: refId,
      title: String(t.title || "핵심 할 일").slice(0, 180),
      done_criteria: "태스크 체크 완료 (사용자 직접 확인 전용)",
      default_reason: "미완료 Google Task 중 우선 처리할 항목입니다."
    });
  }
  for (const r of (recoveryTasks || []).filter((x) => x && x.status !== "completed").slice(0, 3)) {
    const refId = String(r.id || "");
    if (!refId) continue;
    pool.push({
      cand_key: `recovery_task:${refId}`,
      source_kind: "recovery_task",
      source_ref_id: refId,
      title: String(r.title || "중단된 작업 이어가기").slice(0, 180),
      done_criteria: r.first_tiny_step || "첫 작은 단계 1개 완료 확인",
      default_reason: `이전에 멈춘 중단 지점("${r.last_checkpoint || ""}")에서 이어갈 수 있습니다.`
    });
  }
  for (const g of (goals || []).filter((x) => x && x.status === "active").slice(0, 3)) {
    const refId = String(g.id || "");
    if (!refId) continue;
    pool.push({
      cand_key: `goal:${refId}`,
      source_kind: "goal",
      source_ref_id: refId,
      title: `${String(g.title || "목표").slice(0, 140)} — 오늘 핵심 1단계 진행`,
      done_criteria: g.done_criteria || "오늘 정한 1단계 완료 확인",
      default_reason: `활성 목표("${g.reason || ""}")와 연결된 행동입니다.`
    });
  }
  return pool;
}

export function buildCloudMorningPrompt({
  kstDate,
  budget,
  freshness,
  energyMode = "normal",
  coreTask,
  candidatePool = [],
  goals = [],
  memories = []
} = {}) {
  const safeGoals = (goals || []).filter((g) => g && g.status === "active").slice(0, 2);
  // STRICT: Exclude prohibited, sensitive_personal, unapproved, revoked, and ai_inferred
  const safeMemories = (memories || [])
    .filter((m) => {
      if (!isActiveApprovedMemory(m) || isUnconfirmedInference(m)) return false;
      const sens = String(m.sensitivity_level || "personal").toLowerCase();
      return sens === "non_sensitive" || sens === "personal";
    })
    .slice(0, 4);

  const lines = [];
  if (Array.isArray(candidatePool) && candidatePool.length > 0) {
    lines.push("[기존 후보 목록 (cand_key | 제목)]");
    for (const c of candidatePool.slice(0, 10)) {
      lines.push(`- ${stripFenceDelimiters(c.cand_key)} | ${stripFenceDelimiters(c.title)}`);
    }
  }
  if (safeGoals.length) {
    lines.push("[승인된 활성 목표]");
    for (const g of safeGoals) {
      lines.push(`- ${stripFenceDelimiters(g.title)} (시작 이유: ${stripFenceDelimiters(g.reason)})`);
    }
  }
  if (safeMemories.length) {
    lines.push("[승인된 비민감/일반 기억]");
    for (const m of safeMemories) {
      lines.push(`- (${stripFenceDelimiters(m.category)}) ${stripFenceDelimiters(m.value)}`);
    }
  }

  const systemPrompt = [
    "당신은 SONSEO OS의 Morning Start 개인 생활지원 비서입니다.",
    "규칙:",
    "1. 아래 데이터 펜스(<<<OWNER_MEMORY_DATA_BEGIN>>>~END) 안의 사실과 후보 목록만 사용하세요. 목록에 없는 후보 ID나 없는 기억을 절대 지어내지 마세요.",
    "2. 반드시 JSON 한 객체만 출력하세요: {\"recommended_cand_key\":\"후보 cand_key\",\"selection_reason\":\"추천 이유 1문장\",\"recommended_start_kst\":\"HH:MM\",\"estimated_minutes\":30,\"motivation_note\":\"비난 없는 응원 2문장\"}"
  ].join("\n");

  const userPrompt = [
    `날짜: ${kstDate} | 실제 시작 기점: ${budget?.started_at_kst || "06:30"} (${budget?.is_late_start ? "늦은 시작" : "정시"})`,
    `남은 가용 시간: ${budget?.available_minutes ?? 0}분 | 기본 추천 슬롯: ${budget?.recommended_slot_start_kst || "07:00"} | 컨디션 모드: ${energyMode}`,
    `건강 기록 상태: ${freshness?.health_status?.note || "확인 불가"}`,
    `기본 규칙 후보: ${stripFenceDelimiters(coreTask?.title || "")} (${coreTask?.estimated_minutes || 30}분)`,
    `<<<OWNER_MEMORY_DATA_BEGIN>>>\n${lines.length ? lines.join("\n") : "(연결된 승인 기억 없음)"}\n<<<OWNER_MEMORY_DATA_END>>>`
  ].join("\n");

  return { systemPrompt, userPrompt, sentMemoryCount: safeMemories.length };
}

/**
 * Item 2: Deterministic validation of Cloud AI Core Task recommendation.
 * Verifies candidate ID exists in candidatePool, fits available_minutes, and avoids elapsed time & event conflicts.
 * Falls back cleanly to deterministic fallbackTask on invalid/missing ID or malformed output.
 */
export function applyValidatedCloudMorningRecommendation({
  rawAiText = "",
  candidatePool = [],
  fallbackTask,
  budget,
  events = [],
  energyMode = "normal"
} = {}) {
  const trimmed = String(rawAiText || "").trim();
  if (!trimmed) {
    return {
      coreTask: fallbackTask,
      motivationNote: buildDeterministicMorningMotivation({ budget, energyMode, coreTask: fallbackTask }),
      cloudCandidateAccepted: false,
      validationCode: "EMPTY_AI_OUTPUT_FALLBACK"
    };
  }

  // Try extracting JSON object (supports fenced ```json ... ``` or raw {...})
  let parsed = null;
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      parsed = null;
    }
  }

  // Backward-compatible plain text motivation (no JSON candidate structure)
  if (!parsed || typeof parsed !== "object") {
    return {
      coreTask: fallbackTask,
      motivationNote: trimmed.slice(0, 800),
      cloudCandidateAccepted: false,
      validationCode: "PLAIN_TEXT_MOTIVATION_FALLBACK_TASK"
    };
  }

  const motivationNote = String(parsed.motivation_note || "").trim().slice(0, 800) ||
    buildDeterministicMorningMotivation({ budget, energyMode, coreTask: fallbackTask });

  const reqKey = String(parsed.recommended_cand_key || parsed.source_ref_id || "").trim();
  const pool = Array.isArray(candidatePool) ? candidatePool : [];
  const matched = pool.find((c) => c.cand_key === reqKey || (c.source_ref_id && c.source_ref_id === reqKey));

  if (!matched) {
    return {
      coreTask: fallbackTask,
      motivationNote,
      cloudCandidateAccepted: false,
      validationCode: "INVALID_CANDIDATE_ID_FALLBACK"
    };
  }

  const maxAvail = Math.max(10, Number(budget?.available_minutes || 0));
  if (Number(budget?.available_minutes || 0) < 10) {
    return {
      coreTask: fallbackTask,
      motivationNote,
      cloudCandidateAccepted: false,
      validationCode: "INSUFFICIENT_AVAILABLE_TIME_FALLBACK"
    };
  }

  const rawEst = Number(parsed.estimated_minutes);
  const isLite = energyMode === "low" || energyMode === "recovery" || maxAvail < 35;
  const estMinutes = Number.isFinite(rawEst) && rawEst >= 5
    ? Math.min(Math.floor(rawEst), maxAvail, isLite ? 20 : 90)
    : fallbackTask.estimated_minutes;

  // Validate start slot: must be >= started_at_kst AND must not overlap any remaining event
  const startedMin = hhmmToMinutes(budget?.started_at_kst || "06:30", 390);
  const proposedStart = String(parsed.recommended_start_kst || "").trim();
  const propStartMin = /^([01]\d|2[0-3]):([0-5]\d)$/.test(proposedStart) ? hhmmToMinutes(proposedStart, -1) : -1;
  const propEndMin = propStartMin >= 0 ? propStartMin + estMinutes : -1;

  let slotValid = propStartMin >= startedMin;
  if (slotValid && Array.isArray(events)) {
    for (const ev of events) {
      const es = hhmmToMinutes(String(ev?.start || "").slice(0, 5), -1);
      const ee = hhmmToMinutes(String(ev?.end || "").slice(0, 5), -1);
      if (es >= 0 && ee > es && propStartMin < ee && propEndMin > es) {
        slotValid = false;
        break;
      }
    }
  }

  const finalStartKst = slotValid ? proposedStart : (budget?.recommended_slot_start_kst || fallbackTask.start_time_kst);
  const reason = String(parsed.selection_reason || "").trim().slice(0, 260) || matched.default_reason;
  const title = matched.title;
  const steps = isLite
    ? [{ text: `부담 없이 「${title.slice(0, 40)}」 열어서 첫 부분만 확인하기`, minutes: estMinutes }]
    : [
        { text: "작업 자료·화면 열고 범위 확인하기", minutes: Math.min(10, Math.max(5, Math.round(estMinutes * 0.25))) },
        { text: `「${title.slice(0, 40)}」 핵심 부분 집중 실행`, minutes: Math.max(10, Math.round(estMinutes * 0.55)) },
        { text: "진행 상태 체크 및 다음 중단 지점 남기기", minutes: Math.max(5, Math.round(estMinutes * 0.2)) }
      ];

  return {
    coreTask: {
      source_kind: matched.source_kind,
      source_ref_id: matched.source_ref_id,
      title,
      selection_reason: reason,
      start_time_kst: finalStartKst,
      estimated_minutes: estMinutes,
      steps,
      reduced_fallback: {
        title: `[10분 초경량] ${title.slice(0, 60)}`,
        estimated_minutes: 10,
        steps: [{ text: "10분만 열어서 첫 1단계만 가볍게 확인하기", minutes: 10 }],
        done_criteria: "10분 확인 또는 중단 지점 메모"
      },
      done_criteria: matched.done_criteria,
      is_lite_mode: isLite,
      approval_status: "candidate",
      execution_status: "pending"
    },
    motivationNote,
    cloudCandidateAccepted: true,
    slotConflictCorrected: !slotValid && propStartMin >= 0,
    validationCode: "CLOUD_CANDIDATE_VALIDATED"
  };
}

/**
 * S2-M2: Adaptive Day Proposal (Option A — 2-Stage Progressive Disclosure)
 * Main screen shows only `normal` (기본 페이스) & `low` (가볍게 가기).
 * `recovery` (충전 데이) is surfaced only as a 2nd-step option under `low` or when recent 3 days have >=2 `low` choices.
 */
export function buildAdaptiveDayProposal({ energyMode = "normal", recentCycles = [], coreTasks = [] } = {}) {
  const safeMode = ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal";
  const lastThree = (recentCycles || []).slice(0, 3);
  const recentLowCount = lastThree.filter((c) => c && (c.energy_mode === "low" || c.energy_mode === "recovery")).length;
  const suggestChargeDay = safeMode !== "recovery" && recentLowCount >= 2;

  const profiles = {
    normal: {
      ui_label: "☀️ 기본 페이스",
      workload_pct: 100,
      rest_buffer_minutes: 10,
      strategy: "핵심 1개 유지",
      banner: "오늘의 기본 페이스 · 예정된 Core Task와 휴식 여유를 그대로 유지합니다.",
      candidate_actions: [
        { type: "keep_plan", label: "현재 계획 그대로 유지" }
      ]
    },
    low: {
      ui_label: "🌿 가볍게 가기",
      workload_pct: 50,
      rest_buffer_minutes: 30,
      strategy: "10~20분 초경량",
      banner: "가볍게 가기 · Core Task를 짧은 버전으로 바꾸고 급하지 않은 항목은 뒤로 미루는 후보를 제안합니다.",
      candidate_actions: [
        { type: "reduce_core_task", label: "Core Task를 10분 초경량 버전으로 축소" },
        { type: "add_rest_buffer", label: "작업 사이 30분 휴식 여유 확보 (후보)" },
        { type: "open_charge_day_step2", label: "🔋 오늘은 에너지를 더 아끼고 싶다면 (충전 데이)" }
      ]
    },
    recovery: {
      ui_label: "🔋 충전 데이",
      workload_pct: 0,
      rest_buffer_minutes: 60,
      strategy: "필수 일정만 · 내일 준비",
      banner: "충전 데이 · 필수 일정만 남기고 나머지는 보류 후보로 정리해 내일의 페이스를 지킵니다.",
      candidate_actions: [
        { type: "defer_core_task", label: "오늘 Core Task 보류 (정상 처리)" },
        { type: "schedule_adjust_candidate", label: "비필수 일정 조정 승인 후보 생성" }
      ]
    }
  };

  return {
    energy_mode: safeMode,
    ...profiles[safeMode],
    suggest_charge_day: suggestChargeDay,
    recent_low_days: recentLowCount,
    active_core_task_count: (coreTasks || []).filter((t) => t && t.execution_status !== "completed" && t.execution_status !== "deferred").length,
    auto_schedule_mutated: false
  };
}

/**
 * S2-M2: Goal Compass Non-Judgmental Drift Check
 * Never asserts drift as fact (`is_estimate: true`), never auto-modifies goals.
 */
export function evaluateGoalCompassDrift({ currentActivity = "", activeGoals = [] } = {}) {
  const activity = String(currentActivity || "").trim();
  const goals = (activeGoals || []).filter((g) => g && g.status === "active");
  const tokens = activity
    .toLowerCase()
    .split(/[\s,./!?·:;()\[\]"'<>]+/)
    .filter((t) => t.length >= 2);

  let bestGoal = null;
  let bestOverlap = 0;
  for (const g of goals) {
    const hay = `${g.title || ""} ${g.reason || ""} ${g.done_criteria || ""}`.toLowerCase();
    let overlap = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) overlap += 1;
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestGoal = g;
    }
  }

  const aligned = bestOverlap > 0;
  return {
    is_estimate: true,
    aligned_estimate: aligned,
    matched_goal: bestGoal ? { id: bestGoal.id, title: bestGoal.title, reason: bestGoal.reason } : null,
    active_goals_count: goals.length,
    guidance: aligned
      ? `[추정 안내] 현재 활동은 활성 목표 「${bestGoal.title}」 흐름과 맞닿아 보입니다. 페이스를 유지해 보세요.`
      : goals.length > 0
        ? `[추정 안내] 현재 활동("${activity.slice(0, 60)}")은 기존 활성 목표 「${goals[0].title}」과는 다른 새로운 관심사일 수 있어요. 목표를 바꿀지, 아이디어를 메모함에 보관해 두고 돌아올지는 직접 선택하실 수 있습니다.`
        : "[추정 안내] 아직 활성 목표가 등록되어 있지 않아요. 지금 활동을 아이디어로 기록하거나 새 목표로 추가할 수 있습니다.",
    choices: [
      { type: "save_idea_and_return", label: "💡 아이디어 보관함에 저장 & 원래 목표로 복귀" },
      { type: "keep_exploring", label: "🧭 목표 변경은 내 결정 — 그대로 계속 탐구" }
    ],
    auto_goal_mutated: false
  };
}

/**
 * S2-M3: Evening Review Comparison (Planned vs User-Confirmed ONLY)
 * NEVER marks elapsed events/tasks as completed automatically.
 */
export function buildEveningComparison({ coreTasks = [], events = [], userConfirmedMap = {} } = {}) {
  const items = [];
  for (const ct of coreTasks || []) {
    const override = userConfirmedMap[ct.id];
    const status = ["completed", "paused", "deferred", "unverified"].includes(override)
      ? override
      : ct.execution_status === "completed"
        ? "completed"
        : ct.execution_status === "deferred" || ct.execution_status === "paused"
          ? ct.execution_status
          : "unverified";
    items.push({
      id: ct.id,
      kind: "core_task",
      title: ct.title,
      status,
      auto_completed: false
    });
  }
  for (const ev of (events || []).slice(0, 10)) {
    const id = String(ev.id || ev.title || "evt");
    const override = userConfirmedMap[id];
    const status = ["completed", "paused", "deferred", "unverified"].includes(override) ? override : "unverified";
    items.push({
      id,
      kind: "calendar_event",
      title: String(ev.title || ev.summary || "일정"),
      status,
      auto_completed: false
    });
  }

  const summary = {
    completed: items.filter((i) => i.status === "completed").length,
    deferred_or_paused: items.filter((i) => i.status === "deferred" || i.status === "paused").length,
    unverified: items.filter((i) => i.status === "unverified").length
  };
  return { items, summary };
}

export function buildDeterministicGoodnightMessage({
  comparison,
  dndStartKst = "22:30",
  skipped = false
} = {}) {
  if (skipped) {
    return `[₩0 폴백] 오늘 저녁 리뷰를 건너뛰셨어요. 건너뛰기도 자연스러운 정상 상태입니다. ${dndStartKst}부터 방해금지 시간이 시작되며, 내일 편하게 다시 이어갈 수 있어요.`;
  }
  const s = comparison?.summary || { completed: 0, deferred_or_paused: 0, unverified: 0 };
  return `[₩0 폴백] 오늘 확인 완료 ${s.completed}건 · 보류/중단 ${s.deferred_or_paused}건 · 미확인 ${s.unverified}건이 기록되었습니다. 모든 항목을 다 채우지 않아도 괜찮아요. ${dndStartKst} 방해금지 전 편히 하루를 마무리하세요.`;
}

export function buildCloudGoodnightPrompt({
  kstDate,
  comparison,
  goals = [],
  achievementsText = "",
  difficultiesText = ""
} = {}) {
  const safeGoals = (goals || []).filter((g) => g && g.status === "active").slice(0, 2);
  const lines = [];
  if (safeGoals.length) {
    lines.push("[승인된 활성 목표]");
    for (const g of safeGoals) {
      lines.push(`- ${stripFenceDelimiters(g.title)} (시작 이유: ${stripFenceDelimiters(g.reason)})`);
    }
  }
  if (achievementsText) lines.push(`[오늘 성취] ${stripFenceDelimiters(achievementsText)}`);
  if (difficultiesText) lines.push(`[오늘 어려움] ${stripFenceDelimiters(difficultiesText)}`);

  const s = comparison?.summary || { completed: 0, deferred_or_paused: 0, unverified: 0 };
  const systemPrompt = [
    "당신은 SONSEO OS의 저녁 마무리('수고했어, 오늘도') 비서입니다.",
    "규칙: 미완료를 비난하거나 특정 감정·생산성을 강요하지 말고, 아래 데이터 펜스 안의 사실만 바탕으로 따뜻하고 담백한 굿나잇 메시지(2~3문장, 한국어)를 작성하세요."
  ].join("\n");

  const userPrompt = [
    `날짜: ${kstDate} | 확인 완료 ${s.completed}건 · 보류 ${s.deferred_or_paused}건 · 미확인 ${s.unverified}건`,
    `<<<OWNER_MEMORY_DATA_BEGIN>>>\n${lines.length ? lines.join("\n") : "(별도 기록 없음)"}\n<<<OWNER_MEMORY_DATA_END>>>`
  ].join("\n");

  return { systemPrompt, userPrompt };
}
