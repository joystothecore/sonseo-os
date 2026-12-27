/**
 * SONSEO OS — Deterministic Life-Support Core (M1-04 + M2-01..M2-07)
 *
 * Guarantees that intent classification, schedule/task lookup & approval cards,
 * quick-capture memos/ideas, notification scheduling/control, approved-only memory
 * lookup & candidate extraction, morning briefing, and recovery work 100% offline
 * at ₩0 even when AI models are blocked, offline, or over budget.
 */

import {
  createInMemoryApprovalStore, createInMemoryGoalStore, createInMemoryMemoStore,
  createInMemoryNotificationStore, createInMemoryRecoveryStore
} from "./engine/in-memory-stores.js";
import { classifyNaturalIntent, extractMemoryCandidatesFromText, inferMemoryCategory } from "./nlu.js";
import { formatMemoriesByCategory, toKstDate } from "./engine/shared.js";
import { makeMemos } from "./engine/memos.js";
import { makeApprovals } from "./engine/approvals.js";
import { makeNotifications } from "./engine/notifications.js";
import { makeGoals } from "./engine/goals.js";
import { makeRecovery } from "./engine/recovery.js";
import { makeBriefing } from "./engine/briefing.js";

export {
  classifyDeterministicIntent, classifyNaturalIntent, extractMemoryCandidatesFromText, inferMemoryCategory
} from "./nlu.js";
export {
  createInMemoryMemoStore, createInMemoryApprovalStore, createInMemoryNotificationStore,
  createInMemoryGoalStore, createInMemoryRecoveryStore
} from "./engine/in-memory-stores.js";

export function createCoreEngine({
  memoStore = createInMemoryMemoStore(),
  approvalStore = null,
  notificationStore = null,
  goalStore = null,
  recoveryStore = null,
  memoryCore = null,
  calendarTasks = null,
  aiRouter = null,
  now = () => Date.now()
} = {}) {
  const approvals = approvalStore || createInMemoryApprovalStore();
  const notifications = notificationStore || createInMemoryNotificationStore();
  const goals = goalStore || createInMemoryGoalStore();
  const recovery = recoveryStore || createInMemoryRecoveryStore();

  const { saveMemo, searchMemos } = makeMemos({ memoStore, now });
  const { createApprovalCard, listApprovalCards, approveCard, retryCard, rejectCard } = makeApprovals({ approvals, calendarTasks, memoryCore, now });
  const {
    scheduleNotification, reconcileStaleDispatching, listNotifications, snoozeNotification,
    cancelNotification, acknowledgeNotification, dispatchDueNotifications
  } = makeNotifications({ notifications, now });
  const { createGoal, listGoals, updateGoal, decomposeTask, prioritizeTasks } = makeGoals({ calendarTasks, goals, now });
  const { saveRecoveryCheckpoint, recordRecoveryOutcome, getRecoveryCard } = makeRecovery({ calendarTasks, decomposeTask, now, recovery });
  const { buildDailyBriefing } = makeBriefing({
    calendarTasks, getRecoveryCard, listApprovalCards, listGoals, memoStore, now, prioritizeTasks
  });

  /**
   * Safe Memory Core retrieval wrapper with access-level control & failure fallback (M2-05, M2-07).
   */
  async function searchMemory({
    query,
    maxItems = 5,
    categories = null,
    maxSensitivity = "personal",
    targetSurface = "local_owner"
  } = {}) {
    if (!memoryCore) {
      return {
        ok: false,
        code: "MEMORY_CORE_UNAVAILABLE",
        degraded: true,
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        }
      };
    }
    try {
      const res = await memoryCore.retrieveContext({
        query,
        maxItems,
        categories,
        maxSensitivity,
        targetSurface
      });

      // H-2: Validate adapter shape strictly & allowlist returned properties (no raw spread leakage)
      if (!res || typeof res !== "object") {
        return {
          ok: false,
          code: "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: maxSensitivity,
            target_surface: targetSurface,
            denied_by_access_level_count: 0
          }
        };
      }

      if (res.ok === false) {
        return {
          ok: false,
          code: typeof res.code === "string" && res.code ? res.code : "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: res.access_control?.max_sensitivity ?? maxSensitivity,
            target_surface: res.access_control?.target_surface ?? targetSurface,
            denied_by_access_level_count: Number(res.access_control?.denied_by_access_level_count || 0)
          }
        };
      }

      if (!Array.isArray(res.verified_items) || !Array.isArray(res.needs_confirmation_items)) {
        return {
          ok: false,
          code: "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: maxSensitivity,
            target_surface: targetSurface,
            denied_by_access_level_count: 0
          }
        };
      }

      return {
        ok: true,
        code: typeof res.code === "string" ? res.code : "OK",
        degraded: false,
        mode: typeof res.mode === "string" ? res.mode : "rule_based_zero_cost",
        verified_items: res.verified_items,
        needs_confirmation_items: res.needs_confirmation_items,
        access_control: res.access_control || {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        },
        budget: res.budget || null,
        untrusted_data_fence: res.untrusted_data_fence || null
      };
    } catch {
      // M2-07: Memory search failure must fail safely without leaking raw errors or unverified data.
      return {
        ok: false,
        code: "MEMORY_SEARCH_FAILED_FALLBACK",
        degraded: true,
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        }
      };
    }
  }

  async function submitMemoryCandidate(input, opts = {}) {
    if (!memoryCore || typeof memoryCore.createCandidate !== "function") {
      return { ok: false, code: "MEMORY_CORE_UNAVAILABLE", candidate: null };
    }
    try {
      const res = await memoryCore.createCandidate(input, opts);
      if (!res || typeof res !== "object") {
        return { ok: false, code: "MEMORY_CANDIDATE_FAILED_FALLBACK", candidate: null };
      }
      return {
        ok: Boolean(res.ok),
        deduplicated: Boolean(res.deduplicated),
        code: typeof res.code === "string" ? res.code : res.ok ? "CANDIDATE_CREATED" : "MEMORY_CANDIDATE_FAILED_FALLBACK",
        message: typeof res.message === "string" ? res.message : undefined,
        candidate: res.candidate ?? null
      };
    } catch {
      return { ok: false, code: "MEMORY_CANDIDATE_FAILED_FALLBACK", candidate: null };
    }
  }

  async function handleChatTurn({
    ownerId,
    message,
    channel = "web",
    allowAi = false,
    aiProvider = "deterministic",
    recentMessages = [],
    maxSensitivity = "personal",
    overrideContextSummary = null,
    overrideApprovedItems = null,
    memoryDegradedOverride = false,
    memoryFallbackCodeOverride = null
  }) {
    const pendingApprovals = ownerId ? (await listApprovalCards({ ownerId, status: "pending" })).items : [];
    const classified = classifyNaturalIntent(message, {
      recentMessages,
      pendingApprovals,
      nowMs: now()
    });
    const { intent, payload } = classified;

    if (intent === "empty") {
      return {
        ok: false,
        code: "EMPTY_MESSAGE",
        intent,
        reply: "메시지 내용을 입력해 주세요.",
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-02: Approval confirmation / rejection via chat or Telegram callback
    if (intent === "approval_confirm") {
      const approved = await approveCard({ ownerId, approvalId: classified.approvalId });
      return {
        ok: approved.ok,
        code: approved.code,
        intent,
        reply: approved.ok
          ? `[승인 반영 완료 · AI 미호출] 요청(${classified.approvalId})이 안전하게 등록되었습니다.`
          : `[승인 처리 불가] ${approved.code}`,
        data: approved,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "approval_reject") {
      const rejected = await rejectCard({ ownerId, approvalId: classified.approvalId });
      return {
        ok: rejected.ok,
        code: rejected.code,
        intent,
        reply: rejected.ok
          ? `[승인 취소 완료 · AI 미호출] 요청(${classified.approvalId})이 취소되어 등록되지 않았습니다.`
          : `[취소 처리 불가] ${rejected.code}`,
        data: rejected,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-02: Natural schedule/task creation creates a 1-time approval card (NEVER auto-writes!)
    if (intent === "schedule_create_candidate") {
      const card = await createApprovalCard({
        ownerId,
        actionType: "calendar_create",
        payload: classified.extracted
      });
      const appr = card.approval;
      return {
        ok: card.ok,
        code: card.code,
        intent,
        reply: card.ok
          ? `[일정 등록 승인 대기 카드 생성 · AI 미호출]\n- 내용: ${appr.payload.summary}\n- 일시: ${appr.payload.dateKst} ${appr.payload.start}~${appr.payload.end}\n- 승인 ID: ${appr.id} (10분 만료 · "승인" 또는 "취소"로 확정)`
          : `[일정 승인 카드 생성 실패] ${card.code}`,
        data: { approval: appr, deduplicated: card.deduplicated },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_create_candidate") {
      const card = await createApprovalCard({
        ownerId,
        actionType: "task_create",
        payload: classified.extracted
      });
      const appr = card.approval;
      return {
        ok: card.ok,
        code: card.code,
        intent,
        reply: card.ok
          ? `[할 일 등록 승인 대기 카드 생성 · AI 미호출]\n- 내용: ${appr.payload.title}\n- 마감: ${appr.payload.dueDate} (${appr.payload.priority})\n- 승인 ID: ${appr.id} (10분 만료 · "승인" 또는 "취소"로 확정)`
          : `[할 일 승인 카드 생성 실패] ${card.code}`,
        data: { approval: appr, deduplicated: card.deduplicated },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-04: Notifications via chat
    if (intent === "notification_create") {
      const scheduled = await scheduleNotification({
        ownerId,
        title: classified.extracted.title,
        body: classified.extracted.body,
        scheduledAtIso: classified.extracted.scheduledAtIso,
        channel: channel === "telegram" ? "telegram" : "telegram"
      });
      return {
        ok: scheduled.ok,
        code: scheduled.code,
        intent,
        reply: scheduled.ok
          ? `[알림 예약 완료 · AI 미호출] "${scheduled.notification.title}" (${classified.extracted.delayMinutes}분 뒤, ID: ${scheduled.notification.id})`
          : `[알림 예약 실패] ${scheduled.code}`,
        data: scheduled,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_list") {
      const list = await listNotifications({ ownerId });
      const lines =
        list.items.map((n) => `- [${n.status}] ${n.title} (${n.scheduled_at}, ID: ${n.id})`).join("\n") ||
        "- 예약된 알림이 없습니다.";
      return {
        ok: true,
        code: "NOTIFICATION_LIST_OK",
        intent,
        reply: `[알림 목록 ${list.count}건 · AI 미호출]\n${lines}`,
        data: list,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_cancel") {
      let targetId = classified.notificationId;
      if (!targetId) {
        const open = (await listNotifications({ ownerId, status: "active" })).items.filter(
          (n) => (n.delivery_state ?? "pending") === "pending"
        );
        targetId = open[0]?.id || null;
      }
      if (!targetId) {
        return {
          ok: false,
          code: "NOTIFICATION_NOT_FOUND",
          intent,
          reply: "취소할 예약 알림이 없습니다.",
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: false
        };
      }
      const res = await cancelNotification({ ownerId, notificationId: targetId });
      return {
        ok: res.ok,
        code: res.code,
        intent,
        reply: res.ok ? `[알림 해제 완료 · AI 미호출] (${targetId})` : `[알림 해제 실패] ${res.code}`,
        data: res,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_snooze") {
      let targetId = classified.notificationId;
      if (!targetId) {
        const open = (await listNotifications({ ownerId, status: "active" })).items.filter(
          (n) => (n.delivery_state ?? "pending") === "pending"
        );
        targetId = open[0]?.id || null;
      }
      if (!targetId) {
        return {
          ok: false,
          code: "NOTIFICATION_NOT_FOUND",
          intent,
          reply: "연기할 알림이 없습니다.",
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: false
        };
      }
      const res = await snoozeNotification({ ownerId, notificationId: targetId, minutes: classified.minutes });
      return {
        ok: res.ok,
        code: res.code,
        intent,
        reply: res.ok
          ? `[알림 ${classified.minutes}분 연기 완료 · AI 미호출] (${targetId})`
          : `[알림 연기 실패] ${res.code}`,
        data: res,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-03: Quick Capture Memos & Ideas
    if (intent === "memo_save" || intent === "idea_save") {
      const saved = await saveMemo({
        ownerId,
        content: payload,
        kind: intent === "idea_save" ? "idea" : "memo",
        tags: classified.tags || [],
        sourceChannel: channel
      });
      return {
        ok: saved.ok,
        code: saved.code,
        intent,
        reply: saved.ok
          ? `[${intent === "idea_save" ? "아이디어" : "메모"} 저장 완료 · AI 미호출] ${saved.memo.content}`
          : "저장할 내용을 입력해 주세요.",
        data: saved.memo,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memo_search") {
      const found = await searchMemos({ ownerId, query: payload });
      const lines =
        found.count > 0
          ? found.items.map((m, idx) => `${idx + 1}. [${m.kind}] ${m.content}`).join("\n")
          : `"${payload}"와 일치하는 저장 메모가 없습니다.`;
      return {
        ok: true,
        code: "MEMO_SEARCH_OK",
        intent,
        reply: `[메모 검색 결과 ${found.count}건 · AI 미호출]\n${lines}`,
        data: found,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "briefing") {
      const briefing = await buildDailyBriefing({
        ownerId,
        dateKst: classified.dateKst || toKstDate(now())
      });
      const eventLines = briefing.events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 일정 없음";
      const taskLines = briefing.tasks.map((t) => `- [${t.priority}] ${t.title}`).join("\n") || "- 할 일 없음";
      const goalLines =
        briefing.goals.map((g) => `- ${g.title} (이유: ${g.reason})`).join("\n") || "- 등록된 활성 목표 없음";
      return {
        ok: true,
        code: "BRIEFING_OK",
        intent,
        reply: `[아침 브리핑 · ${briefing.date_kst} · AI 미호출]\n${briefing.headline}\n\n[일정]\n${eventLines}\n\n[핵심 할 일]\n${taskLines}\n\n[활성 목표]\n${goalLines}`,
        data: briefing,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "goal_create") {
      const parts = payload.split("|").map((s) => s.trim());
      const created = await createGoal({
        ownerId,
        title: parts[0] || "",
        reason: parts[1] || "일상 실행력 향상",
        importance: parts[2] || "high",
        doneCriteria: parts[3] || "핵심 마일스톤 완료 확인"
      });
      return {
        ok: created.ok,
        code: created.code,
        intent,
        reply: created.ok
          ? `[목표 등록 완료 · AI 미호출] "${created.goal.title}" (이유: ${created.goal.reason}, 완료 기준: ${created.goal.done_criteria})`
          : `[목표 등록 실패] ${created.code}`,
        data: created.goal,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "goal_list") {
      const list = await listGoals({ ownerId, status: "active" });
      const lines =
        list.items
          .map((g, idx) => `${idx + 1}. [${g.importance}] ${g.title}\n   · 시작 이유: ${g.reason}\n   · 완료 기준: ${g.done_criteria || g.doneCriteria}`)
          .join("\n") || "- 활성 목표가 없습니다.";
      return {
        ok: true,
        code: "GOAL_LIST_OK",
        intent,
        reply: `[활성 목표 ${list.count}건 · AI 미호출]\n${lines}`,
        data: list,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_decompose") {
      const dec = decomposeTask({ title: payload });
      return {
        ok: dec.ok,
        code: dec.ok ? "TASK_DECOMPOSED" : dec.code,
        intent,
        reply: dec.ok
          ? `[5분 작은 행동 분해 · AI 미호출]\n1. ${dec.steps[0]}\n2. ${dec.steps[1]}\n3. ${dec.steps[2]}\n💡 ${dec.reward_hint}`
          : "분해할 업무 제목을 입력해 주세요.",
        data: dec,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_prioritize") {
      const pri = await prioritizeTasks({ ownerId });
      const lines = pri.tasks.map((t, i) => `${i + 1}. [${t.priority}] ${t.title}`).join("\n") || "- 열린 할 일 없음";
      return {
        ok: true,
        code: "TASK_PRIORITIZED",
        intent,
        reply: `[우선순위 정렬 · AI 미호출]\n${lines}${pri.suggested_breakdown ? `\n\n▶ 지금 5분 첫 행동: ${pri.suggested_breakdown.first_tiny_step}` : ""}`,
        data: pri,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "recovery_pause") {
      const parts = payload.split("|").map((s) => s.trim());
      const saved = await saveRecoveryCheckpoint({
        ownerId,
        title: parts[0] || "",
        lastCheckpoint: parts[1] || "잠시 중단됨"
      });
      return {
        ok: saved.ok,
        code: saved.code,
        intent,
        reply: saved.ok
          ? `[중단 지점 보존 완료 · AI 미호출] "${saved.task.title}" (${saved.task.last_checkpoint})\n다음 복귀 첫 행동: ${saved.task.first_tiny_step}`
          : `[중단 지점 저장 실패] ${saved.code}`,
        data: saved.task,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "schedule_list") {
      const events = calendarTasks ? await calendarTasks.listTodayEvents() : [];
      const lines = events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 오늘 일정 없음";
      return {
        ok: true,
        code: "SCHEDULE_LIST_OK",
        intent,
        reply: `[오늘 일정 ${events.length}건 · AI 미호출]\n${lines}`,
        data: { events },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_list") {
      const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
      const lines = tasks.map((t) => `- [${t.priority}] ${t.title}`).join("\n") || "- 열린 할 일 없음";
      return {
        ok: true,
        code: "TASK_LIST_OK",
        intent,
        reply: `[할 일 ${tasks.length}건 · AI 미호출]\n${lines}`,
        data: { tasks },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memory_search") {
      const mem = await searchMemory({ query: payload, maxSensitivity, targetSurface: "local_owner" });
      if (!mem.ok) {
        return {
          ok: true,
          code: "MEMORY_SEARCH_FALLBACK",
          fallbackCode: mem.code,
          intent,
          reply: `[기억 검색 안전 폴백 · ${mem.code}] 현재 조건에서 기억을 조회하지 못했습니다. 다른 기능(일정·할 일·메모)은 정상 사용 가능합니다.`,
          data: mem,
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: true
        };
      }
      const verifiedLines =
        mem.verified_items.length > 0
          ? formatMemoriesByCategory(mem.verified_items)
          : "승인된 일치 기억이 없습니다.";
      return {
        ok: true,
        code: "MEMORY_SEARCH_OK",
        intent,
        reply: `[승인 기억 검색 ${mem.verified_items.length}건 · 재확인 필요 ${mem.needs_confirmation_items.length}건 · AI 미호출]\n${verifiedLines}`,
        data: mem,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memory_candidate_create") {
      const parts = payload.split("|").map((s) => s.trim());
      const candidateInput =
        parts.length >= 4
          ? { category: parts[0], subject: parts[1], attribute: parts[2], value: parts.slice(3).join(" | ") }
          : { category: inferMemoryCategory(payload), subject: "self", attribute: "chat_note", value: payload };

      const created = await submitMemoryCandidate(candidateInput);
      return {
        ok: created.ok,
        code: created.code,
        intent,
        reply: created.ok
          ? `[기억 후보 검토 대기 등록 완료 · AI 미호출] 상태: pending (${created.candidate.candidate_id})`
          : `[기억 후보 등록 차단] ${created.code}: ${created.message}`,
        data: created.candidate,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "recovery_hint") {
      const card = await getRecoveryCard({ ownerId });
      return {
        ok: true,
        code: "RECOVERY_OK",
        intent,
        reply: `[재시작 가이드 · AI 미호출]\n${card.message}`,
        data: card,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // --- General conversation turn ---
    // M2-06: Auto-extract memory candidates from natural text -> CANDIDATES(pending) only!
    const extractedCandidates = [];
    const candidateSpecs = extractMemoryCandidatesFromText(payload);
    for (const spec of candidateSpecs) {
      const res = await submitMemoryCandidate(spec);
      if (res.ok && res.candidate) {
        extractedCandidates.push(res.candidate);
      }
    }

    // M2-05 + M2-07: Approved-only memory personalization (strictly excludes pending & revoked, honors access level & fails safely)
    const isExternalProvider =
      allowAi &&
      aiProvider !== "deterministic" &&
      aiProvider !== "local_ollama";

    let personalizationRes;
    let approvedContextItems;
    let contextSummary;

    if (overrideContextSummary !== null) {
      personalizationRes = {
        ok: !memoryDegradedOverride,
        degraded: Boolean(memoryDegradedOverride),
        code: memoryFallbackCodeOverride || "OK",
        verified_items: Array.isArray(overrideApprovedItems) ? overrideApprovedItems : []
      };
      approvedContextItems = personalizationRes.verified_items;
      contextSummary = String(overrideContextSummary);
    } else {
      personalizationRes = memoryCore
        ? await searchMemory({
            query: payload,
            maxItems: 6,
            maxSensitivity: isExternalProvider ? "non_sensitive" : maxSensitivity,
            targetSurface: isExternalProvider ? "external_ai" : "local_owner"
          })
        : { ok: true, degraded: false, verified_items: [], needs_confirmation_items: [] };

      approvedContextItems = personalizationRes.ok ? personalizationRes.verified_items : [];
      contextSummary = formatMemoriesByCategory(approvedContextItems);
    }

    const candidateNotice =
      extractedCandidates.length > 0
        ? `\n[기억 후보 ${extractedCandidates.length}건 검토 대기함(pending) 저장 · 승인 전까지 개인화에 미사용]`
        : "";

    const memoryFallbackNotice = personalizationRes.degraded
      ? `\n[기억 검색 폴백: ${personalizationRes.code || "MEMORY_UNAVAILABLE"}]`
      : "";

    // General conversation with optional AI adapter + guaranteed fail-closed fallback
    if (allowAi && aiRouter && typeof aiRouter.generate === "function") {
      try {
        const aiRes = await aiRouter.generate({
          provider: aiProvider,
          prompt: payload,
          contextSummary,
          recentMessages,
          kind: "chat"
        });
        if (aiRes.ok && aiRes.text) {
          return {
            ok: true,
            code: "OK",
            intent,
            reply: `${aiRes.text}${candidateNotice}${memoryFallbackNotice}`,
            aiCalled: Boolean(aiRes.modelCalled),
            aiProvider: aiRes.provider,
            aiModel: aiRes.model || null,
            degraded: Boolean(personalizationRes.degraded),
            fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
            data: {
              approved_memory_used: approvedContextItems,
              extracted_candidates: extractedCandidates,
              memory_degraded: Boolean(personalizationRes.degraded),
              usage: aiRes.usage || null
            }
          };
        }
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: aiRes.code || "AI_UNAVAILABLE",
          intent,
          reply: `[안전 폴백 · ${aiRes.code || "AI_UNAVAILABLE"}] AI 호출 없이 입력을 보존했습니다. 조회·저장은 /브리핑, /일정, /할일, /메모, /기억 명령으로 즉시 사용할 수 있습니다.${candidateNotice}`,
          aiCalled: Boolean(aiRes.modelCalled),
          aiProvider: "deterministic_fallback",
          degraded: true,
          data: {
            approved_memory_used: approvedContextItems,
            extracted_candidates: extractedCandidates,
            memory_degraded: Boolean(personalizationRes.degraded)
          }
        };
      } catch (err) {
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: err?.code || "AI_EXCEPTION",
          intent,
          reply: `[안전 폴백 · AI_EXCEPTION] AI 오류가 발생했지만 핵심 데이터 조회·저장은 정상 동작합니다.${candidateNotice}`,
          aiCalled: false,
          aiProvider: "deterministic_fallback",
          degraded: true,
          data: {
            approved_memory_used: approvedContextItems,
            extracted_candidates: extractedCandidates,
            memory_degraded: Boolean(personalizationRes.degraded)
          }
        };
      }
    }

    const personalizedBlock = contextSummary ? `\n[승인 기억 참고]\n${contextSummary}` : "";
    return {
      ok: true,
      code: personalizationRes.degraded ? "MEMORY_SEARCH_FALLBACK" : "DETERMINISTIC_OK",
      fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
      intent,
      reply: `[결정적 처리 · ₩0] "${payload}" 메시지를 세션에 기록했습니다.${personalizedBlock}${candidateNotice}${memoryFallbackNotice}`,
      aiCalled: false,
      aiProvider: "deterministic",
      degraded: Boolean(personalizationRes.degraded),
      data: {
        approved_memory_used: approvedContextItems,
        extracted_candidates: extractedCandidates,
        memory_degraded: Boolean(personalizationRes.degraded)
      }
    };
  }

  return {
    saveMemo,
    searchMemos,
    createApprovalCard,
    listApprovalCards,
    approveCard,
    retryCard,
    rejectCard,
    scheduleNotification,
    listNotifications,
    snoozeNotification,
    cancelNotification,
    acknowledgeNotification,
    reconcileStaleDispatching,
    dispatchDueNotifications,
    createGoal,
    listGoals,
    updateGoal,
    decomposeTask,
    prioritizeTasks,
    saveRecoveryCheckpoint,
    recordRecoveryOutcome,
    buildDailyBriefing,
    getRecoveryCard,
    searchMemory,
    submitMemoryCandidate,
    handleChatTurn
  };
}
