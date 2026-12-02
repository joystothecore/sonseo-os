/**
 * SONSEO OS — M3-08 Purpose-Based Memory Cross-Views (Single Source of Truth)
 * Pure read-time projections over MEMORIES, D1 goals, memos, recovery_tasks/sessions, and conflicts.
 * Zero duplicate memory storage; immediate reflection of approve/correct/revoke; unconfirmed inferences isolated.
 */

export const MEMORY_PURPOSE_VIEWS = Object.freeze([
  {
    key: "direction",
    icon: "🧭",
    title: "나의 방향 · 목표와 동기",
    subtitle: "목표·시작 이유·가치",
    source_label: "D1 goals + MEMORIES",
    description: "Goal Compass 정본의 활성·일시중지 목표와 시작 이유, 가치관 승인 기억을 중복 저장 없이 함께 봅니다."
  },
  {
    key: "self_understanding",
    icon: "🪞",
    title: "나에 대한 이해",
    subtitle: "성향·취향·관계",
    source_label: "MEMORIES (확정)",
    description: "성향·취향·인간관계 중 승인된 확정 기억을 모아 봅니다."
  },
  {
    key: "achievements",
    icon: "🏆",
    title: "성취와 극복",
    subtitle: "넘겼던 경험·완료 목표",
    source_label: "MEMORIES + 완료 goals",
    description: "자신감이 떨어질 때 재시작 탭에서 함께 회상되는 사실 기반 성취·극복 기록입니다."
  },
  {
    key: "patterns",
    icon: "🔍",
    title: "나의 패턴",
    subtitle: "확정 대처법만 사용",
    source_label: "MEMORIES + 확정 대처법",
    description: "사용자가 직접 확인한 어려움·대처법만 개인화에 사용하며, 미확정 추정은 별도 분리합니다."
  },
  {
    key: "keep_close",
    icon: "🔖",
    title: "잊고 싶지 않은 것",
    subtitle: "다짐·의미 있는 말",
    source_label: "MEMORIES (다짐)",
    description: "흔들릴 때 다시 보고 싶은 나만의 다짐과 기준을 모아 봅니다."
  },
  {
    key: "health_status",
    icon: "🩺",
    title: "신체·정신건강 현황",
    subtitle: "건강·컨디션·복용약",
    source_label: "MEMORIES (health_medication)",
    description: "승인된 신체·정신건강·복용약 기록과 최근 보고 컨디션을 모아 봅니다. (sensitive_personal 보호 · 의료 진단 대체 금지)"
  },
  {
    key: "finance_status",
    icon: "💰",
    title: "재정 현황",
    subtitle: "예산·지출·재정 목표",
    source_label: "MEMORIES (finance)",
    description: "월 예산·지출·저축 목표 등 일반 재정 확정 기억만 모아 봅니다. (계좌번호·카드번호·비밀번호 영구 차단)"
  },
  {
    key: "recovery_log",
    icon: "🔄",
    title: "재시작 기록",
    subtitle: "중단·선택·피드백",
    source_label: "D1 recovery + timer",
    description: "막힘 상황, 선택한 다음 행동, 피드백 및 선택형 타이머 이력을 함께 확인합니다."
  },
  {
    key: "ideas_archive",
    icon: "💡",
    title: "관심사와 아이디어",
    subtitle: "기존 메모함 연동",
    source_label: "D1 memos 정본",
    description: "기존 📝 메모함의 아이디어·메모를 복제 없이 그대로 참조합니다."
  },
  {
    key: "all_management",
    icon: "🗂️",
    title: "전체 기억 관리",
    subtitle: "기존 6범주·승인·M5",
    source_label: "MEMORIES + CANDIDATES + CONFLICTS",
    description: "기존 6개 생활 범주, 검색, 직접 추가, 후보 편집 승인, 충돌 해결, 정정·철회 및 M5 공유를 그대로 유지합니다."
  }
]);

export const VALID_PURPOSE_VIEW_KEYS = new Set(MEMORY_PURPOSE_VIEWS.map((v) => v.key));

const INFERRED_FACT_TYPES = new Set(["ai_inferred", "ai_speculation", "uncertain"]);

const DIRECTION_ATTR_SET = new Set(["value", "values", "motivation", "value_motivation", "goal_reason", "direction", "vision"]);
const ACHIEVEMENT_ATTR_SET = new Set(["achievement", "overcoming", "win", "milestone", "success"]);
const PATTERN_ATTR_SET = new Set(["pattern", "coping", "coping_pattern", "trigger", "difficulty", "recovery_tip"]);
const KEEP_CLOSE_ATTR_SET = new Set(["pledge", "quote", "principle", "keep_close", "reminder", "motto"]);

const DIRECTION_RX = /(가치관|동기|이유|방향|목표|지향|중요하게|원칙|비전)/i;
const ACHIEVEMENT_RX = /(성취|극복|해냈|해냄|완주|성공|통과|해결했|넘겼|이겨냈|달성|pass)/i;
const PATTERN_RX = /(패턴|대처|막힐\s*때|막히면|지칠\s*때|도움이\s*됨|효과적|트리거|루틴|습관|집중\s*시간|집중도)/i;
const KEEP_CLOSE_RX = /(다짐|잊지\s*말|잊고\s*싶지|기억하자|좌우명|명언|기준|약속)/i;

export function isUnconfirmedInference(mem) {
  if (!mem || typeof mem !== "object") return false;
  const ft = String(mem.fact_type || "").trim().toLowerCase();
  const ot = String(mem.origin_type || "").trim().toLowerCase();
  return INFERRED_FACT_TYPES.has(ft) || ot === "ai_inferred";
}

export function isActiveApprovedMemory(mem) {
  if (!mem || typeof mem !== "object") return false;
  if (mem.is_revoked === true || String(mem.is_revoked).toLowerCase() === "true") return false;
  const cat = String(mem.category || "").trim().toLowerCase();
  if (cat === "credentials") return false;
  const sens = String(mem.sensitivity_level || "").trim().toLowerCase();
  if (sens === "prohibited") return false;
  if (mem.confirmation_status !== undefined && mem.confirmation_status !== "") {
    const cs = String(mem.confirmation_status).trim().toLowerCase();
    if (cs !== "confirmed" && cs !== "approved" && cs !== "user_confirmed") return false;
  }
  return true;
}

function buildConflictIndex(conflicts = []) {
  const byId = new Map();
  const byKey = new Map();
  for (const c of conflicts || []) {
    if (!c) continue;
    const status = String(c.status || "open").toLowerCase();
    if (status === "resolved" || status === "closed") continue;
    if (c.memory_id) byId.set(String(c.memory_id), c);
    if (c.existing_memory_id) byId.set(String(c.existing_memory_id), c);
    if (c.key) byKey.set(String(c.key).toLowerCase(), c);
  }
  return { byId, byKey };
}

function decorateMemory(mem, conflictIdx) {
  const memId = String(mem.memory_id || mem.id || "");
  const conflict =
    conflictIdx.byId.get(memId) ||
    conflictIdx.byKey.get(String(mem.key || "").toLowerCase()) ||
    null;
  return {
    source_type: "memory",
    ref_id: memId,
    id: memId,
    category: mem.category || "work_study_goal",
    subject: mem.subject || "",
    attribute: mem.attribute || "",
    key: mem.key || "",
    value: mem.value || "",
    sensitivity_level: mem.sensitivity_level || "personal",
    fact_type: mem.fact_type || "user_stated_fact",
    origin_type: mem.origin_type || "user_direct_statement",
    source_label: mem.source_label || "",
    version: mem.version || 1,
    recorded_at: mem.recorded_at || mem.updated_at || "",
    has_conflict: Boolean(conflict),
    conflict_id: conflict ? conflict.id || null : null,
    is_inferred: isUnconfirmedInference(mem)
  };
}

function matchesQuery(text, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  return String(text || "").toLowerCase().includes(q);
}

function classifyMemoryForView(mem, viewKey) {
  const cat = String(mem.category || "").toLowerCase();
  const attr = String(mem.attribute || "").toLowerCase();
  const text = `${mem.subject || ""} ${mem.attribute || ""} ${mem.key || ""} ${mem.value || ""}`;

  switch (viewKey) {
    case "direction":
      return cat === "work_study_goal" || DIRECTION_ATTR_SET.has(attr) || DIRECTION_RX.test(text);
    case "self_understanding":
      return cat === "profile_preference" || cat === "family_relationship";
    case "achievements":
      return ACHIEVEMENT_ATTR_SET.has(attr) || ACHIEVEMENT_RX.test(text);
    case "patterns":
      return PATTERN_ATTR_SET.has(attr) || PATTERN_RX.test(text);
    case "keep_close":
      return KEEP_CLOSE_ATTR_SET.has(attr) || KEEP_CLOSE_RX.test(text);
    case "health_status":
      return cat === "health_medication";
    case "finance_status":
      return cat === "finance";
    case "all_management":
      return true;
    default:
      return false;
  }
}

export function buildPurposeMemoryView({
  view = "direction",
  query = "",
  memories = [],
  goals = [],
  memos = [],
  recoveryTasks = [],
  recoverySessions = [],
  timerSessions = [],
  conflicts = []
} = {}) {
  const safeView = VALID_PURPOSE_VIEW_KEYS.has(view) ? view : "direction";
  const conflictIdx = buildConflictIndex(conflicts);

  const activeMemories = (memories || []).filter(isActiveApprovedMemory).map((m) => decorateMemory(m, conflictIdx));
  const confirmedMemories = activeMemories.filter((m) => !m.is_inferred);
  const inferredMemories = activeMemories.filter((m) => m.is_inferred);

  const activeGoals = (goals || []).filter((g) => g && g.status !== "archived");
  const openConflicts = (conflicts || []).filter((c) => {
    const s = String(c?.status || "open").toLowerCase();
    return s !== "resolved" && s !== "closed";
  });

  function projectView(targetView, qStr) {
    const items = [];
    const inferred = [];

    if (targetView === "direction") {
      for (const g of activeGoals) {
        if (g.status === "completed") continue;
        const hay = `${g.title} ${g.reason} ${g.done_criteria} ${g.progress_note || ""}`;
        if (!matchesQuery(hay, qStr)) continue;
        items.push({
          source_type: "goal",
          ref_id: g.id,
          id: g.id,
          title: g.title,
          reason: g.reason,
          done_criteria: g.done_criteria,
          horizon: g.horizon || "long",
          importance: g.importance || "high",
          status: g.status || "active",
          updated_at: g.updated_at || g.created_at || ""
        });
      }
      for (const m of confirmedMemories) {
        if (!classifyMemoryForView(m, "direction")) continue;
        if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
        items.push(m);
      }
    } else if (targetView === "achievements") {
      for (const g of activeGoals) {
        if (g.status !== "completed") continue;
        const hay = `${g.title} ${g.reason} ${g.done_criteria}`;
        if (!matchesQuery(hay, qStr)) continue;
        items.push({
          source_type: "goal",
          ref_id: g.id,
          id: g.id,
          title: g.title,
          reason: g.reason,
          done_criteria: g.done_criteria,
          status: "completed",
          updated_at: g.updated_at || g.created_at || ""
        });
      }
      for (const m of confirmedMemories) {
        if (!classifyMemoryForView(m, "achievements")) continue;
        if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
        items.push(m);
      }
    } else if (targetView === "patterns") {
      for (const m of confirmedMemories) {
        if (!classifyMemoryForView(m, "patterns")) continue;
        if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
        items.push(m);
      }
      for (const s of recoverySessions || []) {
        if (s.feedback !== "helpful" || !s.chosen_action_text) continue;
        const hay = `${s.stall_type} ${s.chosen_action_text} ${s.feedback_note || ""}`;
        if (!matchesQuery(hay, qStr)) continue;
        items.push({
          source_type: "recovery_pattern",
          ref_id: s.id,
          id: s.id,
          stall_type: s.stall_type,
          title: s.chosen_action_text,
          value: s.feedback_note || `도움이 됨 피드백 (${s.stall_type})`,
          created_at: s.created_at || ""
        });
      }
      for (const m of inferredMemories) {
        if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
        inferred.push(m);
      }
    } else if (targetView === "health_status") {
      for (const m of confirmedMemories) {
        if (!classifyMemoryForView(m, "health_status")) continue;
        if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
        items.push(m);
      }
      const latestEnergy = (recoverySessions || []).find((s) => s && s.energy_mode);
      if (latestEnergy && matchesQuery(`${latestEnergy.energy_mode} 컨디션 에너지`, qStr)) {
        items.push({
          source_type: "energy_report",
          ref_id: latestEnergy.id,
          id: latestEnergy.id,
          energy_mode: latestEnergy.energy_mode,
          title: `최근 사용자 보고 컨디션: ${latestEnergy.energy_mode}`,
          value: latestEnergy.user_input || "사용자가 재시작 탭에서 직접 보고한 컨디션",
          created_at: latestEnergy.created_at || ""
        });
      }
    } else if (targetView === "recovery_log") {
      for (const s of recoverySessions || []) {
        const hay = `${s.stall_type} ${s.user_input} ${s.chosen_action_text} ${s.feedback || ""}`;
        if (!matchesQuery(hay, qStr)) continue;
        items.push({
          source_type: "recovery_session",
          ref_id: s.id,
          id: s.id,
          stall_type: s.stall_type,
          energy_mode: s.energy_mode,
          user_input: s.user_input,
          response_mode: s.response_mode,
          chosen_action_type: s.chosen_action_type,
          chosen_action_text: s.chosen_action_text,
          used_timer: Boolean(s.used_timer),
          feedback: s.feedback || null,
          created_at: s.created_at || ""
        });
      }
      for (const rt of recoveryTasks || []) {
        const hay = `${rt.title} ${rt.last_checkpoint} ${rt.first_tiny_step}`;
        if (!matchesQuery(hay, qStr)) continue;
        items.push({
          source_type: "recovery_task",
          ref_id: rt.id,
          id: rt.id,
          title: rt.title,
          last_checkpoint: rt.last_checkpoint,
          first_tiny_step: rt.first_tiny_step,
          status: rt.status,
          updated_at: rt.updated_at || rt.created_at || ""
        });
      }
      for (const ts of (timerSessions || []).slice(0, 10)) {
        if (!matchesQuery(`${ts.task_title} ${ts.abort_reason || ""}`, qStr)) continue;
        items.push({
          source_type: "timer_session",
          ref_id: ts.id,
          id: ts.id,
          title: ts.task_title,
          outcome: ts.outcome,
          duration_sec: ts.duration_sec,
          abort_reason: ts.abort_reason || null,
          finished_at: ts.finished_at || ""
        });
      }
    } else if (targetView === "ideas_archive") {
      for (const memo of memos || []) {
        const tags = Array.isArray(memo.tags) ? memo.tags.join(" ") : "";
        if (!matchesQuery(`${memo.content} ${tags} ${memo.kind || ""}`, qStr)) continue;
        items.push({
          source_type: "memo",
          ref_id: memo.id,
          id: memo.id,
          kind: memo.kind || "memo",
          content: memo.content,
          tags: Array.isArray(memo.tags) ? memo.tags : [],
          created_at: memo.created_at || ""
        });
      }
    } else {
      for (const m of confirmedMemories) {
        if (!classifyMemoryForView(m, targetView)) continue;
        if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
        items.push(m);
      }
      if (targetView === "all_management") {
        for (const m of inferredMemories) {
          if (!matchesQuery(`${m.subject} ${m.attribute} ${m.value}`, qStr)) continue;
          inferred.push(m);
        }
      }
    }

    return { items, inferred };
  }

  const viewCounts = {};
  for (const def of MEMORY_PURPOSE_VIEWS) {
    const projected = projectView(def.key, "");
    viewCounts[def.key] = projected.items.length;
  }

  const currentMeta = MEMORY_PURPOSE_VIEWS.find((v) => v.key === safeView);
  const { items, inferred } = projectView(safeView, query);

  return {
    ok: true,
    view: safeView,
    meta: currentMeta,
    views: MEMORY_PURPOSE_VIEWS,
    view_counts: viewCounts,
    count: items.length,
    items,
    inferred_items: inferred,
    inferred_count: inferred.length,
    open_conflicts_count: openConflicts.length,
    is_empty: items.length === 0,
    single_source_guaranteed: true
  };
}
