// The briefing of one day, from everything the engine knows.
import { toKstDate } from "./shared.js";

export function makeBriefing({
  calendarTasks, getRecoveryCard, listApprovalCards, listGoals, memoStore, now, prioritizeTasks
}) {
  // --- M3-02: Date-Aware Daily Briefing (Schedule + Priority Tasks + Goals + Recovery) ---
  async function buildDailyBriefing({ ownerId, dateKst = toKstDate(now()) } = {}) {
    const todayKst = toKstDate(now());
    let events = [];
    let workspaceDegraded = false;
    let workspaceError = null;
    if (calendarTasks) {
      try {
        if (dateKst === todayKst) {
          const allToday = await calendarTasks.listTodayEvents();
          events = allToday.filter((e) => e.dateKst === "today" || e.dateKst === todayKst);
        } else if (typeof calendarTasks.listEventsByDate === "function") {
          events = await calendarTasks.listEventsByDate(dateKst);
        }
      } catch (err) {
        workspaceDegraded = true;
        workspaceError = err?.code || "GOOGLE_CALENDAR_UNAVAILABLE";
      }
    }
    let prioritized = { items: [], top_task: null };
    try {
      prioritized = await prioritizeTasks({ ownerId });
    } catch (err) {
      workspaceDegraded = true;
      workspaceError = workspaceError || err?.code || "GOOGLE_TASKS_UNAVAILABLE";
    }
    const activeGoals = (await listGoals({ ownerId, status: "active" })).items;
    const recentMemos = ownerId ? await memoStore.searchMemos({ ownerId, query: "", limit: 3 }) : [];
    const pendingApprovals = ownerId ? (await listApprovalCards({ ownerId, status: "pending" })).items : [];
    const recoveryCard = await getRecoveryCard({ ownerId });
    const focusEvent = events.find((e) => e.isFocus) || events[0] || null;
    const topGoal = activeGoals[0] || null;

    const headline = focusEvent
      ? `${dateKst} 핵심 일정은 "${focusEvent.summary}" (${focusEvent.start}~${focusEvent.end})입니다.${topGoal ? ` 본질 목표: "${topGoal.title}"` : ""}`
      : `${dateKst} 고정 일정이 여유롭습니다.${prioritized.top_task ? ` 가장 중요한 1가지: "${prioritized.top_task.title}"` : " 가장 가벼운 5분 첫 행동부터 시작해 보세요."}`;

    return {
      ok: true,
      mode: "deterministic_zero_cost",
      workspace_degraded: workspaceDegraded,
      workspace_error: workspaceError,
      aiCalled: false,
      date_kst: dateKst,
      headline,
      focus_event: focusEvent,
      events,
      tasks: prioritized.tasks,
      top_task: prioritized.top_task,
      goals: activeGoals,
      paused_recovery: recoveryCard.paused_task,
      recent_memos: recentMemos,
      pending_approvals_count: pendingApprovals.length
    };
  }

  return { buildDailyBriefing };
}
