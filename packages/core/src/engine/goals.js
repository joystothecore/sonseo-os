// Goals, and which task comes first and how it is cut into small steps.
export function makeGoals({ calendarTasks, goals, now }) {
  // --- M3-01: Goals Management (100% deterministic, ₩0) ---
  async function createGoal({ ownerId, title, horizon = "long", reason, importance = "high", doneCriteria }) {
    const cleanTitle = String(title ?? "").trim();
    const cleanReason = String(reason ?? "").trim();
    const cleanDone = String(doneCriteria ?? "").trim();
    if (!cleanTitle || !cleanReason || !cleanDone) {
      return { ok: false, status: 400, code: "INCOMPLETE_GOAL_FIELDS", goal: null };
    }
    const goal = await goals.createGoal({
      ownerId,
      title: cleanTitle,
      horizon,
      reason: cleanReason,
      importance,
      doneCriteria: cleanDone,
      nowIso: new Date(now()).toISOString()
    });
    return { ok: true, status: 201, code: "GOAL_CREATED", goal };
  }

  async function listGoals({ ownerId, status = null }) {
    const stored = await goals.listGoals({ ownerId, status });
    if (stored.length > 0 || status !== null) {
      return { ok: true, count: stored.length, items: stored };
    }
    const fallback = calendarTasks ? await calendarTasks.listActiveGoals() : [];
    return { ok: true, count: fallback.length, items: fallback };
  }

  async function updateGoal({ ownerId, goalId, patch = {} }) {
    return goals.updateGoal({ goalId, ownerId, patch, nowIso: new Date(now()).toISOString() });
  }

  // --- M3-03: Task Prioritization, 5-Min Tiny Step Decomposition & Recovery ---
  function decomposeTask({ title, priority = "normal", blockerReason = null }) {
    const cleanTitle = String(title ?? "").trim();
    if (!cleanTitle) {
      return { ok: false, status: 400, code: "EMPTY_TASK_TITLE" };
    }
    const isLighter = Boolean(blockerReason && String(blockerReason).trim());
    const firstTinyStep = isLighter
      ? `[2분 초경량 재시작] "${cleanTitle}" 관련 화면/문서만 열고 첫 줄 제목 1개만 적어보기 (부담 0%)`
      : `[5분 첫 행동] "${cleanTitle}"을(를) 위해 필요한 파일·메모 1개만 열고 첫 항목 1줄 시작하기`;
    const steps = [
      firstTinyStep,
      `[10분 핵심 구간] "${cleanTitle}"의 가장 작은 핵심 단위 1개만 마무리하기`,
      `[3분 정리] 진행한 지점을 한 줄 체크포인트로 남기고 보상 챙기기`
    ];
    const priorityScore = priority === "high" ? 90 : priority === "low" ? 30 : 60;
    return {
      ok: true,
      status: 200,
      title: cleanTitle,
      priority,
      priority_score: priorityScore,
      first_tiny_step: firstTinyStep,
      steps,
      reward_hint: "5분 첫 행동만 끝내도 충분히 잘한 거예요! 끝나면 좋아하는 음료나 10분 휴식을 챙기세요."
    };
  }

  async function prioritizeTasks({ ownerId }) {
    const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
    const activeGoals = (await listGoals({ ownerId, status: "active" })).items;
    const rank = { high: 3, normal: 2, low: 1 };
    const sorted = [...tasks].sort((a, b) => (rank[b.priority] || 2) - (rank[a.priority] || 2));
    const topTask = sorted[0] || null;
    const breakdown = topTask ? decomposeTask({ title: topTask.title, priority: topTask.priority }) : null;
    return {
      ok: true,
      aiCalled: false,
      count: sorted.length,
      tasks: sorted,
      top_task: topTask,
      suggested_breakdown: breakdown,
      linked_goals_count: activeGoals.length
    };
  }

  return { createGoal, listGoals, updateGoal, decomposeTask, prioritizeTasks };
}
