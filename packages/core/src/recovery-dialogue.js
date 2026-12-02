/**
 * SONSEO OS — M3-09 & M3-10 Memory-Grounded Recovery Dialogue & Deterministic ₩0 Fallback
 *
 * Guarantees:
 * 1. Safety-first crisis override (non-diagnostic, halts productivity suggestions on distress/safety signals).
 * 2. Single-source approved memory & goal recall (zero unapproved/revoked/inferred/prohibited leakage).
 * 3. Zero fabricated memories when no relevant approved memory exists.
 * 4. Cloud AI minimal allowed context vs ₩0 deterministic fallback (NEVER substitutes local AI for core guidance).
 * 5. Non-coercive autonomous next-step choices & optional timer (skipping timer is a normal complete path).
 */

import { isActiveApprovedMemory, isUnconfirmedInference } from "./memory-views.js";

export const RECOVERY_STALL_TYPES = Object.freeze([
  { key: "lost_purpose", icon: "🧭", label: "목적 상실", prompt_hint: "왜 이 일을 해야 하는지 흐릿해요" },
  { key: "confidence_drop", icon: "🌧", label: "실패·자신감 저하", prompt_hint: "계획을 못 지켜서 자신감이 떨어졌어요" },
  { key: "overwhelmed", icon: "🌫", label: "막막함", prompt_hint: "할 게 너무 커 보여서 어디서 시작할지 모르겠어요" },
  { key: "execution_barrier", icon: "🧱", label: "실행 장벽", prompt_hint: "해야 하는 건 아는데 손이 안 가요" },
  { key: "low_energy", icon: "🪫", label: "에너지 부족", prompt_hint: "몸이나 마음이 너무 지쳐 있어요" },
  { key: "other", icon: "💬", label: "기타 · 자유 입력", prompt_hint: "지금 상태를 편하게 적어볼게요" }
]);

export const VALID_STALL_TYPES = new Set(RECOVERY_STALL_TYPES.map((s) => s.key));

export const RECOVERY_ACTION_CHOICES = Object.freeze([
  { type: "tiny_step", icon: "🌱", label: "아주 작은 첫 행동", description: "부담 없는 1~2분 행동 하나만 해보기" },
  { type: "reduce_scope", icon: "✂️", label: "범위 축소", description: "오늘 목표를 절반 이하로 줄여 현실적으로 조정" },
  { type: "rest", icon: "🛌", label: "오늘은 휴식 선택", description: "무리하지 않고 회복을 우선으로 선택" },
  { type: "reschedule_candidate", icon: "📅", label: "일정 조정 후보", description: "승인 대기 카드에만 후보 생성 (자동 변경 안 함)" },
  { type: "save_checkpoint", icon: "📌", label: "중단 지점만 저장", description: "지금 위치만 남겨두고 다음에 이어가기" }
]);

const CRISIS_SAFETY_PATTERNS = [
  /죽고\s*싶/i,
  /자살/i,
  /자해/i,
  /삶을\s*끝내/i,
  /목숨을\s*끊/i,
  /살기\s*싫/i,
  /극단적\s*선택/i,
  /suicide/i,
  /self[\s-]*harm/i,
  /kill\s*myself/i
];

export function detectCrisisOrSafetyConcern(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  return CRISIS_SAFETY_PATTERNS.some((rx) => rx.test(s));
}

export function buildSafetyFirstResponse() {
  return {
    response_mode: "safety_first",
    ai_provider: "deterministic_safety",
    safety_override: true,
    guidance_text:
      "지금 정말 많이 버겁고 힘드신 상태인 것 같아요. 지금은 할 일이나 계획을 챙길 때가 아니라, 안전과 회복이 가장 먼저입니다. " +
      "저는 의료·전문 상담을 대신할 수 없지만, 지금 바로 전문가나 가까운 사람과 연결해 도움을 받으실 수 있어요.\n" +
      "• 자살예방상담전화: 109 (24시간 무료)\n" +
      "• 정신건강상담전화: 1577-0199\n" +
      "• 응급 상황 시: 119 또는 가까운 응급실\n" +
      "지금 이 순간은 어떤 생산성 목표도 내려놓고 안전부터 챙겨주세요.",
    recalled_goals: [],
    recalled_memories: [],
    paused_checkpoints: [],
    has_relevant_memories: false,
    referenced_memory_ids: [],
    linked_goal_id: null,
    suggested_choices: [
      { type: "rest", icon: "🛌", label: "지금은 모든 계획 내려놓고 쉬기", description: "생산성 제안 중단 · 안전과 회복 우선" }
    ]
  };
}

function tokenizeKorean(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[\s,./!?·:;()\[\]"'<>]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function scoreMemoryForStall(mem, stallType, queryTokens) {
  const cat = String(mem.category || "").toLowerCase();
  const attr = String(mem.attribute || "").toLowerCase();
  const text = `${mem.subject || ""} ${mem.attribute || ""} ${mem.value || ""}`.toLowerCase();
  let score = 0;

  for (const tok of queryTokens) {
    if (text.includes(tok)) score += 4;
  }

  if (stallType === "lost_purpose") {
    if (cat === "work_study_goal" || ["value", "values", "motivation", "value_motivation", "direction"].includes(attr)) score += 6;
    if (/(가치관|동기|이유|목표|방향|원칙)/.test(text)) score += 5;
  } else if (stallType === "confidence_drop") {
    if (["achievement", "overcoming", "win", "success"].includes(attr)) score += 7;
    if (/(성취|극복|해냈|해냄|완주|성공|통과|해결|넘겼|이겨냈)/.test(text)) score += 6;
  } else if (stallType === "overwhelmed") {
    if (["pattern", "coping", "coping_pattern", "recovery_tip"].includes(attr)) score += 6;
    if (/(작게|쪼개|한\s*단계|중단|체크포인트|막막|정리)/.test(text)) score += 5;
  } else if (stallType === "execution_barrier") {
    if (["pattern", "coping", "coping_pattern", "recovery_tip"].includes(attr)) score += 7;
    if (/(대처|초안|루틴|시작|마찰|문턱|집중|습관)/.test(text)) score += 5;
  } else if (stallType === "low_energy") {
    if (["pledge", "quote", "principle", "keep_close"].includes(attr) || cat === "health_medication") score += 6;
    if (/(회복|휴식|에너지|수면|피로|다짐|무리하지)/.test(text)) score += 5;
  } else {
    if (cat === "work_study_goal" || cat === "profile_preference") score += 2;
  }

  return score;
}

export function selectRecoveryContext({
  stallType = "other",
  userInput = "",
  energyMode = "normal",
  memories = [],
  goals = [],
  recoveryTasks = []
} = {}) {
  const safeStall = VALID_STALL_TYPES.has(stallType) ? stallType : "other";
  const tokens = tokenizeKorean(userInput);

  // Strict single-source filter: ONLY approved, non-revoked, non-inferred, non-prohibited memories
  const eligibleMemories = (memories || []).filter(
    (m) => isActiveApprovedMemory(m) && !isUnconfirmedInference(m)
  );

  const scoredMemories = eligibleMemories
    .map((m) => ({ mem: m, score: scoreMemoryForStall(m, safeStall, tokens) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ mem }) => ({
      id: String(mem.memory_id || mem.id || ""),
      category: mem.category,
      attribute: mem.attribute || "",
      subject: mem.subject || "",
      value: mem.value,
      sensitivity_level: mem.sensitivity_level || "personal",
      source_label: mem.source_label || ""
    }));

  const validGoals = (goals || []).filter((g) => g && g.status !== "archived");
  let recalledGoals = [];
  if (safeStall === "confidence_drop") {
    const completed = validGoals.filter((g) => g.status === "completed");
    const active = validGoals.filter((g) => g.status === "active" || g.status === "paused");
    recalledGoals = [...completed.slice(0, 2), ...active.slice(0, 1)];
  } else {
    const active = validGoals.filter((g) => g.status === "active" || g.status === "paused");
    recalledGoals = active.slice(0, 2);
  }
  const formattedGoals = recalledGoals.map((g) => ({
    id: g.id,
    title: g.title,
    reason: g.reason,
    done_criteria: g.done_criteria,
    status: g.status,
    horizon: g.horizon
  }));

  const pausedCheckpoints = (recoveryTasks || [])
    .filter((t) => t && t.status !== "completed")
    .slice(0, 2)
    .map((t) => ({
      id: t.id,
      title: t.title,
      last_checkpoint: t.last_checkpoint,
      first_tiny_step: t.first_tiny_step,
      status: t.status
    }));

  const hasRelevantMemories =
    scoredMemories.length > 0 || formattedGoals.length > 0 || pausedCheckpoints.length > 0;

  return {
    stall_type: safeStall,
    energy_mode: ["normal", "low", "recovery"].includes(energyMode) ? energyMode : "normal",
    recalled_goals: formattedGoals,
    recalled_memories: scoredMemories,
    paused_checkpoints: pausedCheckpoints,
    has_relevant_memories: hasRelevantMemories,
    referenced_memory_ids: scoredMemories.map((m) => m.id),
    linked_goal_id: formattedGoals[0]?.id || null
  };
}

export function buildDeterministicRecoveryGuidance({ stallType = "other", energyMode = "normal", context }) {
  const ctx = context || {
    recalled_goals: [],
    recalled_memories: [],
    paused_checkpoints: [],
    has_relevant_memories: false
  };
  const topGoal = ctx.recalled_goals[0] || null;
  const topMem = ctx.recalled_memories[0] || null;
  const topCp = ctx.paused_checkpoints[0] || null;

  if (!ctx.has_relevant_memories) {
    return (
      "[₩0 결정적 안내 · AI 미사용] 아직 이 상황과 연결된 승인 기억이나 목표 기록이 없어요. " +
      "없는 기억을 지어내지 않고 지금 상태 기준으로만 도와드릴게요. " +
      (energyMode === "recovery" || energyMode === "low"
        ? "에너지가 낮다면 '오늘은 휴식 선택'이나 '범위 축소'도 충분히 좋은 결정이에요. 아래에서 가장 부담이 적은 선택지를 골라보세요."
        : "완벽하게 해낼 필요 없이 아래 5가지 선택지 중 지금 가장 편한 한 가지만 골라보세요. 타이머는 쓰지 않고 건너뛰셔도 됩니다.")
    );
  }

  switch (stallType) {
    case "lost_purpose":
      return (
        `[₩0 결정적 안내 · AI 미사용] 방향이 흐릿하게 느껴질 때는 원래 이유를 잠깐 확인하는 것만으로 충분해요. ` +
        (topGoal
          ? `승인된 목표 「${topGoal.title}」의 시작 이유는 "${topGoal.reason}"입니다. `
          : "") +
        (topMem ? `관련 승인 기억: "${topMem.value}". ` : "") +
        `지금도 이 방향을 유지하고 싶은지, 범위를 줄이거나 잠시 보류할지 스스로 편하게 선택해 보세요.`
      );
    case "confidence_drop":
      return (
        `[₩0 결정적 안내 · AI 미사용] 계획대로 풀리지 않았다고 지금까지의 노력이 사라지는 건 아니에요. ` +
        (topMem ? `과거 승인 기록에 "${topMem.value}" 경험이 남아 있어요. ` : "") +
        (topGoal && topGoal.status === "completed"
          ? `이미 완료한 목표 「${topGoal.title}」도 있습니다. `
          : "") +
        `오늘은 크게 만회하려 애쓰지 말고, 가장 부담이 적은 선택지 하나만 골라보세요.`
      );
    case "overwhelmed":
      return (
        `[₩0 결정적 안내 · AI 미사용] 전체를 한꺼번에 보면 누구나 막막해져요. ` +
        (topCp
          ? `마지막 중단 지점(「${topCp.title}」 · ${topCp.last_checkpoint})만 시야에 두고, 첫 작은 행동("${topCp.first_tiny_step}")을 해볼지 아니면 중단 지점만 보존할지 골라보세요.`
          : `전체 완료가 아니라 딱 1단계만 열어보거나 범위를 절반 이하로 줄이는 선택지를 추천합니다.`)
      );
    case "execution_barrier":
      return (
        `[₩0 결정적 안내 · AI 미사용] 시작 문턱이 높을 때는 정식으로 잘하려는 부담을 낮추는 게 핵심이에요. ` +
        (topMem ? `직접 확정해 두신 참고 기억: "${topMem.value}". ` : "") +
        (topCp ? `가벼운 첫 행동 후보: "${topCp.first_tiny_step}". ` : "") +
        `아주 작은 행동 1개만 시도하거나, 오늘은 중단 지점만 저장해 두셔도 괜찮아요.`
      );
    case "low_energy":
      return (
        `[₩0 결정적 안내 · AI 미사용] 에너지가 부족한 날에 억지로 밀어붙이면 회복이 더 늦어집니다. ` +
        (topMem ? `승인된 기억: "${topMem.value}". ` : "") +
        `'오늘은 휴식 선택', '범위 축소', 또는 승인 기반 '일정 조정 후보 만들기' 중 가장 편한 선택을 골라보세요.`
      );
    default:
      return (
        `[₩0 결정적 안내 · AI 미사용] 지금 상황과 연결된 승인 기억·목표를 위에 정리해 두었습니다. ` +
        (topGoal ? `현재 목표 「${topGoal.title}」(${topGoal.reason})를 참고해 ` : "") +
        `아래 선택지 중 지금 가장 부담 없는 다음 단계를 직접 골라보세요.`
      );
  }
}

function stripFenceDelimiters(text) {
  return String(text || "").replace(/<<<OWNER_MEMORY_DATA_(?:BEGIN|END)>>>/gi, "").trim();
}

export function buildCloudRecoveryContextBlock({ stallType, userInput, energyMode, context, includeSensitivePersonal = false }) {
  const lines = [];
  if (context.recalled_goals?.length) {
    lines.push("[승인된 목표 정본]");
    for (const g of context.recalled_goals) {
      lines.push(`- 목표: ${stripFenceDelimiters(g.title)} | 시작 이유: ${stripFenceDelimiters(g.reason)} | 상태: ${stripFenceDelimiters(g.status)}`);
    }
  }
  const safeMems = (context.recalled_memories || []).filter((m) => {
    const sens = String(m.sensitivity_level || "personal").toLowerCase();
    if (sens === "prohibited") return false;
    if (sens === "sensitive_personal" && !includeSensitivePersonal) return false;
    return true;
  });
  if (safeMems.length) {
    lines.push("[승인된 관련 기억]");
    for (const m of safeMems) {
      lines.push(`- (${stripFenceDelimiters(m.category)}) ${stripFenceDelimiters(m.value)}`);
    }
  }
  if (context.paused_checkpoints?.length) {
    lines.push("[마지막 중단 지점]");
    for (const cp of context.paused_checkpoints) {
      lines.push(`- ${stripFenceDelimiters(cp.title)}: ${stripFenceDelimiters(cp.last_checkpoint)} (작은 첫 행동: ${stripFenceDelimiters(cp.first_tiny_step)})`);
    }
  }
  const stallDef = RECOVERY_STALL_TYPES.find((s) => s.key === stallType) || RECOVERY_STALL_TYPES[5];
  const systemPrompt = [
    "당신은 SONSEO OS의 비강압적 회복·재시작 지원 비서입니다.",
    "규칙:",
    "1. 아래 데이터 펜스(<<<OWNER_MEMORY_DATA_BEGIN>>>~END) 안의 정보만 사실 근거로 사용하세요. 펜스 안에 없는 기억·목표·성취는 절대 지어내지 마세요.",
    "2. 비난·죄책감 유발·강압적 실행 요구·의료적 진단을 절대 하지 마세요.",
    "3. 타이머 실행이나 업무 완료를 강요하지 말고, 사용자가 아주 작은 행동·범위 축소·휴식·일정 조정 후보·중단 지점 저장 중 스스로 고를 수 있게 따뜻하고 간결하게(3~5문장, 한국어) 답하세요."
  ].join("\n");

  const fencedData = lines.length
    ? `<<<OWNER_MEMORY_DATA_BEGIN>>>\n${lines.join("\n")}\n<<<OWNER_MEMORY_DATA_END>>>`
    : "<<<OWNER_MEMORY_DATA_BEGIN>>>\n(연결된 승인 기억 없음 — 기억을 지어내지 말 것)\n<<<OWNER_MEMORY_DATA_END>>>";

  const safeUserInput = stripFenceDelimiters(userInput);
  const userPrompt = [
    `막힘 유형: ${stallDef.label}`,
    `사용자 보고 컨디션: ${energyMode}`,
    safeUserInput ? `사용자 메시지: ${safeUserInput}` : "사용자 메시지: (칩만 선택함)",
    fencedData
  ].join("\n");

  return { systemPrompt, userPrompt, sentMemoryCount: safeMems.length };
}
