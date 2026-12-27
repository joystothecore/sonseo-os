// What the conversation saves or looks up: memos, briefings, goals, tasks, schedules, memories and recovery.
import { formatMemoriesByCategory, toKstDate } from "./shared.js";
import { inferMemoryCategory } from "../nlu.js";

export function makeChatRecords({
  buildDailyBriefing, calendarTasks, createGoal, decomposeTask, getRecoveryCard, listGoals, now,
  prioritizeTasks, saveMemo, saveRecoveryCheckpoint, searchMemory, searchMemos, submitMemoryCandidate
}) {
  // The answer, or null when the message asks for something else.
  return async function answerRecord({ ownerId, channel, maxSensitivity, classified }) {
    const { intent, payload } = classified;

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

    return null;
  };
}
