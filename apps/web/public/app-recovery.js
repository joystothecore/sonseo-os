// Starting again when stuck, and the record of five-minute timers.
import { lineIcon } from "./pixel-ui.js";
import { $, apiFetch, escapeHtml, formatMemoTimestampKst, readOr, showToast, state } from "./app-base.js";
import { loadMemoryPurposeView, M3_ACTION_LABELS, M3_STATE, renderPurposeViewItem } from "./app-purpose.js";
import { syncWithBackend } from "./app.js";

export function renderRecovery() {
  const r = state.recovery;
  $("recoveryTitle").textContent = r.title || "못 시작해도 괜찮아요. 딱 5분만 열어봐요.";
  $("recoveryCheckpoint").textContent = r.last_checkpoint ? `중단 지점: ${r.last_checkpoint}` : "";
  const firstStep = r.first_tiny_step || r.firstTinyStep || "가벼운 5분 첫 행동을 시작해 보세요.";
  const reward = r.reward_hint || r.rewardHint || "5분만 끝내도 충분합니다!";
  $("recoveryFirstStep").textContent = firstStep;
  $("recoveryReward").textContent = reward;
  if ($("dockRecoveryHint")) {
    $("dockRecoveryHint").textContent = firstStep;
  }
}

function formatSec(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function formatDurationLabel(sec) {
  const s = Math.max(1, Number(sec) || 300);
  if (s >= 60) return `${Math.round(s / 60)}분`;
  return `${s}초`;
}

function computeLocalTimerSummary(items) {
  const total = items.length;
  const completed = items.filter((i) => i.outcome === "completed").length;
  const counts = Object.create(null);
  for (const item of items) {
    if (item.outcome === "incomplete" && item.abort_reason) {
      counts[item.abort_reason] = (counts[item.abort_reason] || 0) + 1;
    }
  }
  const top = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([reason, count]) => ({ reason, count }));
  return {
    total_count: total,
    completed_count: completed,
    incomplete_count: total - completed,
    completion_rate_pct: total > 0 ? Math.round((completed / total) * 100) : 0,
    top_abort_reasons: top
  };
}

export function renderTimerHistory() {
  const listEl = $("timerHistoryList");
  if (!listEl) return;
  const s = state.timerSummary || computeLocalTimerSummary(state.timerHistory);
  $("timerHistoryCount").textContent = `${s.total_count}회`;
  $("timerStatRate").textContent = `${s.completion_rate_pct}%`;
  $("timerStatSplit").textContent = `${s.completed_count} / ${s.incomplete_count}`;
  $("timerStatTopReason").textContent = s.top_abort_reasons?.[0]?.reason || "-";

  listEl.innerHTML = "";
  if (state.timerHistory.length === 0) {
    listEl.innerHTML = `<div class="item-row">아직 타이머 기록이 없습니다. 5분 타이머를 마치면 자동으로 쌓입니다.</div>`;
    return;
  }
  const energyLabel = { normal: "일반", low: "저에너지", rest: "휴식" };
  for (const item of state.timerHistory.slice(0, 20)) {
    const row = document.createElement("div");
    row.className = "timer-hist-item";
    const isDone = item.outcome === "completed";
    const timeLabel = item.finished_at ? formatMemoTimestampKst(item.finished_at) : "방금";
    row.innerHTML = `
      <div class="timer-hist-top">
        <strong>${escapeHtml(item.task_title || "5분 첫 행동")}</strong>
        <span class="timer-hist-badge ${isDone ? "done" : "skip"}">${isDone ? "✓ 완료" : "↺ 미완료"}</span>
      </div>
      <div class="slot-meta">${escapeHtml(formatDurationLabel(item.duration_sec))} · ${escapeHtml(energyLabel[item.energy_mode] || "일반")} 모드 · ${escapeHtml(timeLabel)}</div>
      ${!isDone && item.abort_reason ? `<div class="body-muted">이유: ${escapeHtml(item.abort_reason)}</div>` : ""}
    `;
    listEl.appendChild(row);
  }
}

export async function recordTimerHistoryOutcome(outcome, abortReason = null, title = null) {
  const payload = {
    task_title: title || state.recovery?.title || "5분 첫 행동",
    duration_sec: 300,
    outcome,
    abort_reason: abortReason,
    energy_mode: state.energyMode || "normal"
  };

  if (state.liveConnected) {
    const res = await apiFetch("/api/timer/history", {
      method: "POST",
      body: JSON.stringify(payload)
    }).catch(() => ({ ok: false }));
    if (res.ok && res.data?.session) {
      state.timerHistory.unshift(res.data.session);
      if (res.data.summary) state.timerSummary = res.data.summary;
      renderTimerHistory();
      return;
    }
  }

  state.timerHistory.unshift({
    id: `tmr_local_${Date.now()}`,
    ...payload,
    finished_at: new Date().toISOString()
  });
  state.timerSummary = computeLocalTimerSummary(state.timerHistory);
  renderTimerHistory();
}

export async function readBriefing() {
  const brief = await readOr("/api/briefing");
  if (!brief.ok || !brief.data.paused_recovery) return;
  state.recovery = brief.data.paused_recovery;
  renderRecovery();
}
export async function readTimerHistory() {
  const tHist = await readOr("/api/timer/history?limit=30");
  if (!tHist.ok) return;
  state.timerHistory = tHist.data.items || [];
  if (tHist.data.summary) state.timerSummary = tHist.data.summary;
  renderTimerHistory();
}

export async function loadRecoverySessions() {
  const listEl = $("recoverySessionsList");
  const countEl = $("recoverySessionsCount");
  if (!listEl) return;
  const res = await apiFetch("/api/recovery/sessions?limit=15");
  if (!res.ok || !res.data?.ok) return;
  const items = res.data.items || [];
  if (countEl) countEl.textContent = `${items.length}건`;
  listEl.innerHTML = "";
  if (items.length === 0) {
    listEl.innerHTML = `<p class="body-muted" style="margin:0;">아직 기억 기반 재시작 기록이 없어요. 위에서 현재 막힘을 선택해 시작해 보세요.</p>`;
    return;
  }
  for (const s of items) {
    listEl.appendChild(renderPurposeViewItem({ source_type: "recovery_session", ...s }));
  }
}

async function runRecoveryDialogue(forceFallback = false) {
  const useAi = forceFallback ? false : Boolean($("toggleRecoveryAi")?.checked);
  const userInput = String($("recoveryDialogueInput")?.value || "").trim();
  const btn = $("btnRunRecoveryDialogue");
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch("/api/recovery/dialogue", {
      method: "POST",
      body: JSON.stringify({
        stall_type: M3_STATE.stallType,
        user_input: userInput,
        energy_mode: M3_STATE.energyMode,
        use_ai: useAi
      })
    });
    if (!res.ok || !res.data?.ok) {
      showToast(res.data?.code === "SECRET_CONTENT_BLOCKED" ? "비밀번호·계좌 등 보안 민감정보는 차단됩니다." : "회복 안내를 불러오지 못했습니다.");
      return;
    }
    const data = res.data;
    M3_STATE.activeSessionId = data.session?.id || null;
    M3_STATE.lastActionType = "none";
    M3_STATE.lastActionText = "";

    $("recoveryDialogueCard")?.classList.remove("hidden");
    $("recoveryChoiceCard")?.classList.remove("hidden");
    const isSafetyOverride = data.response_mode === "safety_first";
    document.querySelectorAll("#recoveryActionGrid .stall-chip").forEach((b) => {
      const isRest = b.dataset.recAction === "rest";
      b.classList.toggle("hidden", isSafetyOverride && !isRest);
    });

    const modePill = $("recoveryModePill");
    const gBox = $("recoveryGuidanceBox");
    if (modePill && gBox) {
      gBox.classList.remove("fallback", "safety");
      if (data.response_mode === "safety_first") {
        modePill.textContent = "안전 우선 안내";
        gBox.classList.add("safety");
      } else if (data.response_mode === "cloud_ai") {
        modePill.textContent = `클라우드 AI (${data.ai_provider || "cloud"})`;
      } else {
        modePill.textContent = "AI 없이 만든 안내";
        gBox.classList.add("fallback");
      }
      gBox.textContent = data.guidance_text || "";
    }

    const recalledEl = $("recoveryRecalledList");
    if (recalledEl) {
      recalledEl.innerHTML = "";
      const ctx = data.context || {};
      const goals = ctx.recalled_goals || [];
      const mems = ctx.recalled_memories || [];
      const cps = ctx.paused_checkpoints || [];
      if (goals.length === 0 && mems.length === 0 && cps.length === 0) {
        recalledEl.innerHTML = `<div class="list-item"><strong>아직 연결된 승인 기억이 없어요</strong><p class="body-muted" style="margin:4px 0 0;">없는 기억을 지어내지 않고 지금 입력해 주신 상황 기준으로만 안내합니다.</p></div>`;
      } else {
        for (const g of goals) recalledEl.appendChild(renderPurposeViewItem({ source_type: "goal", ...g }));
        for (const m of mems) recalledEl.appendChild(renderPurposeViewItem({ source_type: "memory", ...m }));
        for (const cp of cps) recalledEl.appendChild(renderPurposeViewItem({ source_type: "recovery_task", ...cp }));
      }
    }

    if ($("recoveryChosenStatus")) $("recoveryChosenStatus").textContent = "아직 다음 행동을 선택하지 않았어요.";
    if ($("recoveryFeedbackStatus")) $("recoveryFeedbackStatus").textContent = "";
    loadRecoverySessions();
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function submitRecoveryChoice(actionType) {
  if (!M3_STATE.activeSessionId) {
    showToast("먼저 위에서 [기억 바탕 회복 안내 받기]를 눌러주세요.");
    return;
  }
  const note = String($("recoveryActionNote")?.value || "").trim() || M3_ACTION_LABELS[actionType] || actionType;
  const res = await apiFetch(`/api/recovery/sessions/${M3_STATE.activeSessionId}/choose`, {
    method: "POST",
    body: JSON.stringify({
      action_type: actionType,
      action_text: note,
      used_timer: false
    })
  });
  if (!res.ok || !res.data?.ok) {
    showToast("선택을 저장하지 못했습니다.");
    return;
  }
  M3_STATE.lastActionType = actionType;
  M3_STATE.lastActionText = note;
  if ($("recoveryChosenStatus")) {
    $("recoveryChosenStatus").textContent =
      actionType === "reschedule_candidate"
        ? `골랐어요: ${M3_ACTION_LABELS[actionType]}. 승인 대기 카드에 넣었고, 일정은 저절로 바뀌지 않아요.`
        : `골랐어요: ${M3_ACTION_LABELS[actionType]}`;
  }
  showToast("고른 것을 저장했어요");
  loadRecoverySessions();
  if (actionType === "reschedule_candidate") syncWithBackend();
}

async function submitRecoveryFeedback(feedback, saveAsCandidate = false) {
  if (!M3_STATE.activeSessionId) {
    showToast("먼저 재시작 안내를 받아주세요.");
    return;
  }
  const note = String($("recoveryActionNote")?.value || M3_STATE.lastActionText || "").trim();
  const res = await apiFetch(`/api/recovery/sessions/${M3_STATE.activeSessionId}/feedback`, {
    method: "POST",
    body: JSON.stringify({
      feedback,
      feedback_note: note,
      save_as_memory_candidate: saveAsCandidate,
      candidate_value: saveAsCandidate ? note || "재시작 시 도움이 된 대처법" : ""
    })
  });
  if (!res.ok || !res.data?.ok) {
    showToast("피드백 저장에 실패했습니다.");
    return;
  }
  if ($("recoveryFeedbackStatus")) {
    $("recoveryFeedbackStatus").textContent = saveAsCandidate
      ? "기억 후보에 넣었어요. '내 기억'의 승인 대기 후보에서 승인하면 반영돼요."
      : "기록했어요";
  }
  showToast(saveAsCandidate ? "기억 후보에 넣었어요" : "기록했어요");
  loadRecoverySessions();
  loadMemoryPurposeView(M3_STATE.purposeView);
}

export function wireM3PurposeAndRecovery() {
  document.querySelectorAll("[data-icon]").forEach((el) => el.insertAdjacentHTML("afterbegin", lineIcon(el.dataset.icon, 2)));
  document.querySelectorAll("#recoveryStallChips .stall-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#recoveryStallChips .stall-chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      M3_STATE.stallType = btn.dataset.stall || "other";
    });
  });
  document.querySelectorAll("#recoveryEnergyChips .stall-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#recoveryEnergyChips .stall-chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      M3_STATE.energyMode = btn.dataset.recEnergy || "normal";
    });
  });
  $("btnRunRecoveryDialogue")?.addEventListener("click", () => runRecoveryDialogue(false));
  $("btnRunRecoveryFallback")?.addEventListener("click", () => runRecoveryDialogue(true));
  document.querySelectorAll("#recoveryActionGrid .stall-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#recoveryActionGrid .stall-chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      submitRecoveryChoice(btn.dataset.recAction || "none");
    });
  });
  document.querySelectorAll("[data-rec-fb]").forEach((btn) => {
    btn.addEventListener("click", () => submitRecoveryFeedback(btn.dataset.recFb, false));
  });
  $("btnSaveRecoveryCandidate")?.addEventListener("click", () => submitRecoveryFeedback("helpful", true));
}

export function wireRecovery() {
  async function completeRecovery() {
    if (state.liveConnected && state.recovery?.id) {
      await apiFetch(`/api/recovery/${state.recovery.id}/outcome`, {
        method: "POST",
        body: JSON.stringify({ outcome: "completed" })
      });
    }
    await recordTimerHistoryOutcome("completed", null);
    if ($("recoveryModal").open) $("recoveryModal").close();
    showToast("🎉 해냈어요! 작은 첫 행동과 히스토리를 기록했습니다.");
  }

  $("btnRecoveryDone").addEventListener("click", completeRecovery);

  $("btnRecoverySkip").addEventListener("click", () => {
    $("abortReasonBox").classList.remove("hidden");
  });

  document.querySelectorAll(".chip-btn").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("customAbortReason").value = chip.dataset.reason;
    });
  });

  $("btnSubmitAbortReason").addEventListener("click", async () => {
    const reason = $("customAbortReason").value.trim() || "지금은 잠시 쉬어감";
    if (state.liveConnected && state.recovery?.id) {
      const res = await apiFetch(`/api/recovery/${state.recovery.id}/outcome`, {
        method: "POST",
        body: JSON.stringify({ outcome: "incomplete", abort_reason: reason })
      });
      if (res.ok && res.data.task) {
        state.recovery = res.data.task;
        renderRecovery();
      }
    }
    await recordTimerHistoryOutcome("incomplete", reason);
    $("recoveryModal").close();
    showToast("괜찮아요! 이유를 히스토리에 기록하고 다음엔 더 가벼운 첫 행동으로 준비해 두었습니다.");
  });
}
