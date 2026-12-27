// Where a task was left, and the way back into it.
export function makeRecovery({ calendarTasks, decomposeTask, now, recovery }) {
  async function saveRecoveryCheckpoint({
    ownerId,
    title,
    lastCheckpoint,
    priority = "normal",
    rewardHint = ""
  }) {
    const cleanTitle = String(title ?? "").trim();
    const cleanCheckpoint = String(lastCheckpoint ?? "").trim();
    if (!cleanTitle || !cleanCheckpoint) {
      return { ok: false, status: 400, code: "INCOMPLETE_RECOVERY_FIELDS", task: null };
    }
    const decomposed = decomposeTask({ title: cleanTitle, priority });
    const saved = await recovery.saveRecoveryTask({
      ownerId,
      title: cleanTitle,
      priorityScore: decomposed.priority_score,
      lastCheckpoint: cleanCheckpoint,
      firstTinyStep: decomposed.first_tiny_step,
      steps: decomposed.steps,
      rewardHint: rewardHint || decomposed.reward_hint,
      nowIso: new Date(now()).toISOString()
    });
    return { ok: true, status: 201, code: "RECOVERY_SAVED", task: saved };
  }

  async function recordRecoveryOutcome({ ownerId, recoveryId, outcome, abortReason = "" }) {
    const nowIso = new Date(now()).toISOString();
    if (outcome === "completed") {
      const updated = await recovery.updateRecoveryTask({
        recoveryId,
        ownerId,
        patch: { status: "completed" },
        nowIso
      });
      return {
        ...updated,
        encouragement: updated.ok ? "해냈어요! 작은 첫 행동을 끝낸 것만으로도 큰 진전입니다." : null
      };
    }
    if (outcome === "incomplete" || outcome === "aborted") {
      const existingList = await recovery.listRecoveryTasks({ ownerId });
      const target = existingList.find((t) => t.id === recoveryId);
      const lighter = target
        ? decomposeTask({ title: target.title, blockerReason: abortReason || "에너지 부족" }).first_tiny_step
        : "[2분 초경량 재시작] 부담 없이 문서만 열어두고 1줄만 확인하기";
      const updated = await recovery.updateRecoveryTask({
        recoveryId,
        ownerId,
        patch: {
          status: "paused",
          first_tiny_step: lighter,
          abort_reason: abortReason || "지금은 잠시 쉬어감"
        },
        nowIso
      });
      return {
        ...updated,
        encouragement: updated.ok
          ? "괜찮아요! 비난 없이 이유만 기록했고, 다음엔 더 가벼운 2분 첫 행동으로 준비해 두었습니다."
          : null
      };
    }
    return { ok: false, status: 400, code: "INVALID_RECOVERY_OUTCOME", task: null };
  }

  async function getRecoveryCard({ ownerId = null } = {}) {
    if (ownerId) {
      const pausedList = await recovery.listRecoveryTasks({ ownerId, status: "paused" });
      if (pausedList.length > 0) {
        const top = pausedList[0];
        return {
          ok: true,
          aiCalled: false,
          paused_task: top,
          message: `지금 부담 없이 다시 시작할 1가지: ${top.first_tiny_step}`
        };
      }
    }
    const paused = calendarTasks ? await calendarTasks.getPausedTask() : null;
    if (!paused) {
      return {
        ok: true,
        aiCalled: false,
        paused_task: null,
        message: "중단된 업무가 없습니다. 오늘 브리핑에서 가벼운 항목 1개를 선택해 보세요."
      };
    }
    return {
      ok: true,
      aiCalled: false,
      paused_task: paused,
      message: `지금 부담 없이 다시 시작할 1가지: ${paused.firstTinyStep}`
    };
  }

  return { saveRecoveryCheckpoint, recordRecoveryOutcome, getRecoveryCard };
}
