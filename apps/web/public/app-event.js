// The window of one calendar event, with its small to-dos and memos.
import { $, apiFetch, boards, escapeHtml, showToast, state } from "./app-base.js";
import { syncWithBackend } from "./app.js";

export function eventMemos(evt) {
  const prefix = `[${evt.summary}] `;
  const persisted = (state.savedMemos || [])
    .filter((m) => String(m.content || "").startsWith(prefix))
    .map((m) => ({
      text: String(m.content).slice(prefix.length),
      at: m.created_at ? new Date(m.created_at).toTimeString().slice(0, 5) : ""
    }));
  const seen = new Set();
  return [...(state.memosByEvent[evt.id] || []), ...persisted].filter((item) => {
    const key = `${item.text}::${item.at}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renderEventMemos() {
  if (!state.selectedEvent) return;
  const memoBox = $("nowMemoList");
  memoBox.innerHTML = "";
  for (const m of eventMemos(state.selectedEvent)) {
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `<span>${escapeHtml(m.text)}</span><span class="micro-label">${escapeHtml(m.at)}</span>`;
    memoBox.appendChild(row);
  }
}

export function openEventModal(evt) {
  state.selectedEvent = evt;
  $("modalEventTitle").textContent = evt.summary;
  $("modalEventMeta").textContent = `${evt.start} ~ ${evt.end} · 카테고리: ${evt.category || "general"}`;

  const transitEl = $("modalEventTransit");
  if (evt.location) {
    transitEl.textContent = `🚌 현위치에서 ${evt.location}까지 대중교통 약 22분 · 출발 권장: ${evt.start} 25분 전`;
    transitEl.classList.remove("hidden");
  } else {
    transitEl.classList.add("hidden");
  }

  $("checkinSituation").value = "";
  $("reschedulePreview").classList.add("hidden");
  renderSubTodos();
  $("nowMemoInput").value = "";
  renderEventMemos();
  $("eventModal").showModal();
}

function renderSubTodos() {
  const evt = state.selectedEvent;
  if (!evt) return;
  const todos = state.subTodosByEvent[evt.id] || [];
  $("subTodoCount").textContent = `${todos.length}/5`;
  const list = $("subTodoList");
  list.innerHTML = "";
  if (todos.length === 0) {
    list.innerHTML = `<div class="item-row">세부 투두가 없습니다 (0개 허용).</div>`;
    return;
  }
  todos.forEach((todo, idx) => {
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `
      <label style="display:flex;align-items:center;gap:8px;flex:1;cursor:pointer;">
        <input type="checkbox" ${todo.done ? "checked" : ""} />
        <span style="${todo.done ? "text-decoration:line-through;opacity:0.6" : ""}">${escapeHtml(todo.text)}</span>
      </label>
      <button class="btn outline sm" type="button">삭제</button>
    `;
    row.querySelector("input").addEventListener("change", (e) => {
      todo.done = e.target.checked;
      renderSubTodos();
    });
    row.querySelector("button").addEventListener("click", () => {
      todos.splice(idx, 1);
      renderSubTodos();
    });
    list.appendChild(row);
  });
}

// Keep one retry key per draft in this page only. A new edit starts a new request.
const memoAttempts = new WeakMap();

async function submitMemo(input, event = null) {
  const initial = input.value;
  const text = initial.trim();
  if (!text) return;
  const content = event ? `[${event.summary}] ${text}` : text;
  const previous = memoAttempts.get(input);
  if (previous?.sending) return;
  if (!state.liveConnected) {
    if (state.hadLiveConnection || previous) {
      showToast("연결이 끊겨 메모를 저장하지 못했습니다. 연결 후 다시 시도해 주세요.");
      return;
    }
    boards.memoBoard.add({ id: `memo_demo_${Date.now()}`, kind: "memo", content, created_at: new Date().toISOString() });
    input.value = "";
    renderEventMemos();
    showToast("합성 데모: 메모가 저장되었습니다.");
    return;
  }

  const attempt = previous?.content === content && previous.eventId === event?.id
    ? previous
    : { content, eventId: event?.id, key: crypto.randomUUID() };
  memoAttempts.set(input, attempt);
  attempt.sending = true;
  let res;
  try {
    res = await apiFetch("/api/memos", {
      method: "POST",
      headers: { "Idempotency-Key": attempt.key },
      body: JSON.stringify({ content, kind: "memo" })
    });
  } catch {
    showToast("메모 저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.");
    return;
  } finally {
    attempt.sending = false;
  }
  if (!res.ok || !res.data?.ok || !res.data.memo?.id) {
    showToast(`메모 저장 실패 (${res.data?.code || res.status})`);
    return;
  }
  memoAttempts.delete(input);
  if (input.value === initial) input.value = "";
  showToast(event ? "현재 일정 메모를 저장했습니다. (메모 탭에서 모아볼 수 있어요)" : "메모가 저장되었습니다.");
  if (!(await boards.memoBoard.load())) showToast("메모는 저장됐지만 목록을 새로 불러오지 못했습니다.");
}

export function wireEventWindow() {
  $("subTodoForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const evt = state.selectedEvent;
    if (!evt) return;
    const text = $("subTodoInput").value.trim();
    if (!text) return;
    const list = (state.subTodosByEvent[evt.id] ||= []);
    if (list.length >= 5) {
      showToast("세부 투두는 최대 5개까지 추가할 수 있습니다.");
      return;
    }
    list.push({ text, done: false });
    $("subTodoInput").value = "";
    renderSubTodos();
  });

  $("btnPreviewReschedule").addEventListener("click", () => {
    const sit = $("checkinSituation").value.trim() || "앞 일정 20분 지연";
    $("reschedulePreviewText").textContent =
      `[미리보기] "${sit}" 반영 시 "${state.selectedEvent?.summary}" 일정을 30분 뒤로 이동합니다. 외부 캘린더는 승인 전까지 절대 변경되지 않습니다.`;
    $("reschedulePreview").classList.remove("hidden");
  });

  $("btnApproveReschedule").addEventListener("click", async () => {
    if (state.liveConnected && state.selectedEvent) {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          action_type: "calendar_create",
          payload: { summary: `[재조정] ${state.selectedEvent.summary}`, start: state.selectedEvent.start, end: state.selectedEvent.end }
        })
      });
      await syncWithBackend();
    }
    $("eventModal").close();
    showToast("재조정 1회용 승인 카드가 생성되었습니다.");
  });

  $("nowMemoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.selectedEvent) await submitMemo($("nowMemoInput"), state.selectedEvent);
  });
}
