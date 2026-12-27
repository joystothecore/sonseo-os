// A summary and a package of context for other AI apps.
import {
  $, apiFetch, escapeHtml, formatMemoTimestampKst, MEMORY_CATEGORY_LABEL_MAP, readOr, showToast, state
} from "./app-base.js";
import { renderMemoryTab } from "./app-memory.js";
import { syncWithBackend } from "./app.js";

function getSelectedM5Categories() {
  return Array.from(document.querySelectorAll("#m5CategoryChecks input[data-m5-cat]:checked"))
    .map((el) => el.dataset.m5Cat)
    .filter(Boolean);
}

export function renderM5PkgHistory() {
  const listEl = $("m5PkgHistoryList");
  const countEl = $("m5PkgHistoryCount");
  if (!listEl) return;
  if (countEl) countEl.textContent = `${state.m5PkgHistory.length}건`;
  listEl.innerHTML = "";
  if (state.m5PkgHistory.length === 0) {
    listEl.innerHTML = `<div class="item-row">아직 보낸 기록이 없어요.</div>`;
    return;
  }
  for (const pkg of state.m5PkgHistory.slice(0, 8)) {
    const appName = pkg.target_app === "gemini_app" ? "Gemini" : "ChatGPT";
    const at = formatMemoTimestampKst(pkg.approved_at);
    const row = document.createElement("div");
    row.className = "timer-hist-item";
    row.innerHTML = `
      <div class="timer-hist-top">
        <strong>${escapeHtml(pkg.task_title)}</strong>
        <span class="timer-hist-badge done">${escapeHtml(appName)}</span>
      </div>
      <div class="slot-meta">${escapeHtml(pkg.char_count || 0)}자 · ${escapeHtml(at)}</div>
    `;
    listEl.appendChild(row);
  }
}
export async function readSharing() {
  const [latest, history] = await Promise.all([
    readOr("/api/m5/shared-profile"),
    readOr("/api/m5/context-packages?limit=10")
  ]);
  const p = latest.ok && latest.data?.latest?.profile;
  const box = $("m5ProfileSummary");
  if (p && box) {
    box.textContent =
      `최신 요약: 기억 ${p.included_count}건, ${formatMemoTimestampKst(p.approved_at || p.generated_at)}`;
    box.classList.remove("hidden");
  }
  if (history.ok) state.m5PkgHistory = history.data.items || [];
  renderM5PkgHistory();
}

export function wireSharing() {
  // M5-01: Generate Shared Profile (owner-selected life categories, secrets hard-blocked)
  $("btnM5GenerateProfile")?.addEventListener("click", async () => {
    const box = $("m5ProfileSummary");
    const includeCategories = getSelectedM5Categories();
    const catLabels = includeCategories.map((c) => MEMORY_CATEGORY_LABEL_MAP[c] || c).join(", ") || "없음";
    if (state.liveConnected) {
      const res = await apiFetch("/api/m5/shared-profile", {
        method: "POST",
        body: JSON.stringify({ include_categories: includeCategories })
      });
      if (res.ok && res.data?.profile) {
        const p = res.data.profile;
        box.textContent =
          `넣은 종류: ${catLabels}\n기억 ${p.included_count}건, 진행 중인 목표 ${(p.goals || []).length}개`;
        box.classList.remove("hidden");
        showToast("고른 기억으로 요약을 만들었어요");
        return;
      }
      showToast(`요약 만들기 실패 (${res.data?.code || res.status})`);
      return;
    }
    box.textContent =
      `[합성 테스트] 버전: sp_demo_v1 | 포함 카테고리: ${catLabels}\n` +
      `자동 차단: 비밀번호·계좌번호·카드번호·API키·미승인·철회 기억\n` +
      `정책: 공식 앱 자동 동기화 미지원 · 소유자 승인 수동 전달 전용`;
    box.classList.remove("hidden");
    showToast("합성 데모: 요약을 만들었어요");
  });

  async function runM5ContextPackage(approved) {
    const targetApp = $("m5TargetApp")?.value || "chatgpt_app";
    const taskTitle = $("m5TaskTitle")?.value.trim() || "이어서 작업하기";
    const includeGoals = Boolean($("m5IncludeGoals")?.checked);
    const includeMemories = Boolean($("m5IncludeMemories")?.checked);
    const includeCategories = getSelectedM5Categories();
    const box = $("m5PackagePreview");

    let copyText = "";
    if (state.liveConnected) {
      const res = await apiFetch("/api/m5/context-package", {
        method: "POST",
        body: JSON.stringify({
          target_app: targetApp,
          task_title: taskTitle,
          include_goals: includeGoals,
          include_memories: includeMemories,
          include_categories: includeCategories,
          approved
        })
      });
      if (res.ok && res.data?.copy_text) {
        copyText = res.data.copy_text;
        const catNames = (res.data.included_categories || []).map((c) => MEMORY_CATEGORY_LABEL_MAP[c] || c).join(", ") || "없음";
        box.textContent =
          `${approved ? "승인한 내용" : "미리보기 (승인 전)"}\n넣은 종류: ${catNames}\n` +
          `────────────────────\n${copyText}`;
        box.classList.remove("hidden");
      }
    }

    if (!copyText) {
      const appLabel = targetApp === "chatgpt_app" ? "ChatGPT 공식 앱" : "Gemini 공식 앱";
      const catNames = includeCategories.map((c) => MEMORY_CATEGORY_LABEL_MAP[c] || c).join(", ") || "없음";
      copyText =
        `[SONSEO OS · Context Package (${appLabel})]\n` +
        `- 작업 주제: ${taskTitle}\n` +
        `- 포함 카테고리: ${catNames} (비밀번호·계좌번호·카드번호·API키·미승인·철회 기억 자동 차단)\n` +
        `${includeGoals ? "- 활성 목표: AI 의존 없이 안정적으로 작동하는 개인 비서 구축\n" : ""}` +
        `${includeMemories ? "- [카테고리별 승인 기억] 보라 화면 + 생활 지원 카테고리 반영\n" : ""}` +
        `\n[요청]\n위 승인된 카테고리별 맥락을 참고해서 작업을 이어서 도와줘. 끝나면 핵심 결정 사항 2~3줄로 요약해 줘.`;
      box.textContent = `${approved ? "승인한 내용 (합성 데모)" : "미리보기 (승인 전)"}\n────────────────────\n${copyText}`;
      box.classList.remove("hidden");
    }

    if (approved) {
      if (state.liveConnected) {
        const pkgHist = await apiFetch("/api/m5/context-packages?limit=10");
        if (pkgHist.ok) {
          state.m5PkgHistory = pkgHist.data.items || [];
          renderM5PkgHistory();
        }
      } else {
        state.m5PkgHistory.unshift({
          target_app: targetApp,
          task_title: taskTitle,
          included_fields: [includeGoals ? "active_goals" : null, includeMemories ? "non_sensitive_memories" : null].filter(Boolean),
          char_count: copyText.length,
          approved_at: new Date().toISOString()
        });
        renderM5PkgHistory();
      }
      try {
        await navigator.clipboard.writeText(copyText);
        showToast("복사했어요. AI 앱에 붙여 넣으세요");
      } catch {
        showToast("복사하지 못했어요. 아래 미리보기 글을 직접 복사해 주세요");
      }
    } else {
      showToast("아래에서 보낼 내용을 확인해 주세요");
    }
  }

  $("btnM5PreviewPkg")?.addEventListener("click", () => runM5ContextPackage(false));
  $("btnM5ApproveCopy")?.addEventListener("click", () => runM5ContextPackage(true));

  // M5-05: Feedback from official AI app -> CANDIDATES(pending)
  $("m5FeedbackForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const summary = $("m5FeedbackText").value.trim();
    if (!summary) {
      showToast("AI 앱이 정리한 작업 결과를 먼저 적어 주세요");
      return;
    }
    const sourceApp = $("m5TargetApp")?.value || "chatgpt_app";
    if (state.liveConnected) {
      const res = await apiFetch("/api/m5/feedback", {
        method: "POST",
        body: JSON.stringify({ source_app: sourceApp, summary })
      });
      if (res.ok) {
        $("m5FeedbackText").value = "";
        await syncWithBackend();
        showToast("승인 대기 후보에 저장했어요");
        return;
      }
      showToast(`저장 실패: ${res.data?.code || res.status}`);
      return;
    }
    state.candidates.unshift({
      candidate_id: `cand_m5_${Date.now()}`,
      category: "project_dev",
      value: `[${sourceApp}] ${summary}`,
      status: "pending"
    });
    $("m5FeedbackText").value = "";
    renderMemoryTab();
    showToast("합성 데모: 승인 대기 후보에 저장했어요");
  });
}
