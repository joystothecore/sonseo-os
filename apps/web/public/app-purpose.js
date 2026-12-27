// Memories gathered by purpose.
import { $, apiFetch, escapeHtml, MEMORY_CATEGORY_LABEL_MAP } from "./app-base.js";

/* ==================== M3-08~10 Purpose Memory Views & Recovery Dialogue UI ==================== */
export const M3_STATE = {
  purposeView: "direction",
  stallType: "lost_purpose",
  energyMode: "normal",
  activeSessionId: null,
  lastActionType: "none",
  lastActionText: ""
};

const M3_STALL_LABELS = {
  lost_purpose: "목적 상실",
  confidence_drop: "실패·자신감 저하",
  overwhelmed: "막막함",
  execution_barrier: "실행 장벽",
  low_energy: "에너지 부족",
  other: "기타"
};

export const M3_ACTION_LABELS = {
  tiny_step: "아주 작은 첫 행동",
  reduce_scope: "범위 축소",
  rest: "오늘은 휴식 선택",
  reschedule_candidate: "일정 조정 후보",
  save_checkpoint: "중단 지점 저장",
  none: "미선택"
};

export function renderPurposeViewItem(item) {
  const row = document.createElement("div");
  row.className = "list-item";
  const head = document.createElement("div");
  head.className = "card-head";

  const title = document.createElement("strong");
  const badge = document.createElement("span");
  badge.className = "pill";
  const body = document.createElement("p");
  body.className = "body-muted";
  body.style.margin = "4px 0 0";

  if (item.source_type === "goal") {
    title.textContent = item.title || "목표";
    badge.textContent = item.status === "completed" ? "완료 목표" : "진행 중인 목표";
    body.textContent = `시작 이유: ${item.reason || "-"} · 완료 기준: ${item.done_criteria || "-"}`;
  } else if (item.source_type === "memo") {
    title.textContent = item.content || "";
    badge.textContent = "메모";
    body.textContent = Array.isArray(item.tags) && item.tags.length ? item.tags.map((t) => `#${t}`).join(" ") : item.created_at || "";
  } else if (item.source_type === "recovery_session") {
    title.textContent = `${M3_STALL_LABELS[item.stall_type] || item.stall_type} → ${M3_ACTION_LABELS[item.chosen_action_type] || item.chosen_action_type}`;
    badge.textContent = item.used_timer ? "타이머 사용" : "타이머 생략";
    body.textContent = [item.chosen_action_text, { helpful: "도움이 됨", not_helpful: "안 됨", later: "나중에" }[item.feedback], item.created_at ? item.created_at.slice(0, 10) : ""].filter(Boolean).join(" · ");
  } else if (item.source_type === "recovery_task") {
    title.textContent = item.title || "중단 지점";
    badge.textContent = "중단 지점";
    body.textContent = `위치: ${item.last_checkpoint || "-"} · 첫 행동: ${item.first_tiny_step || "-"}`;
  } else if (item.source_type === "timer_session") {
    title.textContent = item.title || "타이머";
    badge.textContent = item.outcome === "completed" ? "완료" : "미완료";
    body.textContent = `${Math.round((item.duration_sec || 0) / 60)}분${item.abort_reason ? ` · ${item.abort_reason}` : ""}`;
  } else if (item.source_type === "energy_report") {
    title.textContent = item.title || "컨디션 보고";
    badge.textContent = "사용자 보고";
    body.textContent = item.value || "";
  } else if (item.source_type === "recovery_pattern") {
    title.textContent = item.title || "도움이 된 대처";
    badge.textContent = "도움이 된 대처";
    body.textContent = item.value || "";
  } else {
    title.textContent = item.value || item.key || "";
    badge.textContent = item.has_conflict ? "어긋나는 기억 있음" : item.sensitivity_level === "sensitive_personal" ? "민감한 기억" : "확정";
    if (item.has_conflict) badge.classList.add("warn");
    body.textContent = MEMORY_CATEGORY_LABEL_MAP[item.category] || "";
  }

  head.appendChild(title);
  head.appendChild(badge);
  row.appendChild(head);
  if (body.textContent) row.appendChild(body);
  return row;
}

export async function loadMemoryPurposeView(viewKey = M3_STATE.purposeView) {
  M3_STATE.purposeView = viewKey;
  const res = await apiFetch(`/api/memory/views?view=${encodeURIComponent(viewKey)}`);
  if (!res.ok || !res.data?.ok) return;
  const data = res.data;

  const views = data.views || [];
  $("purposeSelect").innerHTML = views
    .map((v) => `<option value="${escapeHtml(v.key)}"${v.key === data.view ? " selected" : ""}>${escapeHtml(v.title)} (${Number(data.view_counts?.[v.key] ?? 0)}건)</option>`)
    .join("");
  $("purposeCount").textContent = `${Number(data.view_counts?.direction ?? 0)}건`;
  $("memoryPurposeDesc").textContent = views.find((v) => v.key === data.view)?.subtitle || "";
  $("purposeConflicts").textContent = `서로 어긋나는 기억 ${data.open_conflicts_count || 0}건`;
  $("purposeConflicts").classList.toggle("hidden", !data.open_conflicts_count);

  const listEl = $("memoryPurposeItems");
  if (listEl) {
    listEl.innerHTML = "";
    if (!data.items || data.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "list-item";
      empty.textContent = "아직 여기에 모인 기억이 없어요. 기억을 추가하거나 목표와 메모를 적으면 나타나요.";
      listEl.appendChild(empty);
    } else {
      for (const item of data.items.slice(0, 30)) {
        listEl.appendChild(renderPurposeViewItem(item));
      }
    }
  }

  const infBox = $("memoryPurposeInferredBox");
  const infList = $("memoryPurposeInferredList");
  const infSum = $("memoryPurposeInferredSummary");
  if (infBox && infList && infSum) {
    if ((data.inferred_count || 0) > 0) {
      infBox.classList.remove("hidden");
      infSum.textContent = `아직 확정하지 않은 추정 ${data.inferred_count}건`;
      infList.innerHTML = "";
      for (const inf of data.inferred_items || []) {
        infList.appendChild(renderPurposeViewItem(inf));
      }
    } else {
      infBox.classList.add("hidden");
    }
  }
}

export function wirePurpose() {
  $("btnPurposeViews").addEventListener("click", () => {
    loadMemoryPurposeView();
    $("purposeModal").showModal();
  });
  $("purposeSelect").addEventListener("change", (e) => loadMemoryPurposeView(e.target.value));
}
