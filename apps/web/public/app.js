import { mountTasks } from "./tasks-board.js";
import { mountNow } from "./now-board.js";
import { readWeather, weatherHtml } from "./weather.js";
import { mountCalendar } from "./calendar-board.js";
import { mountMemos } from "./memo-board.js";
import { lineIcon } from "./pixel-ui.js";
/**
 * SONSEO OS mobile and PC PWA client
 * Same-origin `/api/*` via Cloudflare Pages Functions Service Binding on *.pages.dev,
 * with clean synthetic offline fallback. Memory-only state (never uses browser storage).
 */

const SCREEN_VERSION = "63";
function screenReady() {
  if (document.documentElement.dataset.screen === SCREEN_VERSION) return true;
  try {
    const key = "screen.reload." + SCREEN_VERSION;
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, "1");
      location.reload();
      return false;
    }
  } catch {}
  document.body.textContent = "새 버전을 받는 중이에요. 앱을 닫았다 다시 열어 주세요";
  return false;
}

if (screenReady()) startApp();
function startApp() {
const DEFAULT_API_BASE =
  typeof window !== "undefined" && window.location.hostname.endsWith(".pages.dev")
    ? ""
    : "http://127.0.0.1:8787";

const KST_OFFSET_MS = 9 * 3600 * 1000;

function getTodayKstString() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

const MEMORY_CATEGORIES_META = [
  { id: "project_dev", label: "프로젝트 · 개발", desc: "진행 중인 개발·기술 스택" },
  { id: "profile_preference", label: "성향 · 취향", desc: "선호·생활 스타일·습관" },
  { id: "work_study_goal", label: "업무 · 학습 · 목표", desc: "업무 계획·장기 목표" },
  { id: "health_medication", label: "건강 · 정신건강 · 복용약", desc: "컨디션·복용약·수면·케어" },
  { id: "family_relationship", label: "가족 · 인간관계", desc: "소중한 사람·관계 메모" },
  { id: "finance", label: "재정 (일반)", desc: "예산·생활비·저축 목표" }
];
const MEMORY_CATEGORY_MAP = Object.fromEntries(MEMORY_CATEGORIES_META.map((c) => [c.id, c]));
const MEMORY_CATEGORY_LABEL_MAP = Object.fromEntries(MEMORY_CATEGORIES_META.map((c) => [c.id, c.label]));

const state = {
  apiBase: DEFAULT_API_BASE,
  devJwt: "", // Memory-only (never persisted)
  energyMode: "normal", // "normal" | "low" | "rest"
  liveConnected: false,
  sessionId: null,
  activeTab: "today",
  selectedEvent: null,
  memosByEvent: {},
  savedMemos: [],
  subTodosByEvent: {
    evt_m5_test: [
      { text: "M5-01 Shared Profile 생성 (비민감 전용 확인)", done: false },
      { text: "M5-02 작업별 Context Package 포함/제외 확인 및 승인", done: false },
      { text: "M5-03/04 ChatGPT·Gemini 공식 앱에 붙여넣기 후 이어가기", done: false },
      { text: "M5-05 작업 결과 2~3줄 기억 후보(pending)로 환류", done: false }
    ]
  },
  events: [
    {
      id: "evt_syn_001",
      start: "09:30",
      end: "11:00",
      summary: "M1 백엔드 API 스키마 점검",
      category: "work",
      isFocus: false,
      location: null
    },
    {
      id: "evt_syn_002",
      start: "13:00",
      end: "14:30",
      summary: "UI 테마 토큰 & 피그마 뼈대 커스텀",
      category: "work",
      isFocus: false,
      location: "근처 카페 (합성)"
    },
    {
      id: "evt_m5_test",
      start: "15:00",
      end: "16:00",
      summary: "[M5 테스트] 공식 AI 앱 맥락 공유 시나리오 점검",
      category: "focus",
      isFocus: true,
      location: null
    },
    {
      id: "evt_syn_003",
      start: "16:30",
      end: "17:30",
      summary: "동네 산책 & 커피 리프레시",
      category: "health",
      isFocus: false,
      location: null
    }
  ],
  approvals: [],
  recovery: {
    id: null,
    title: "못 시작해도 괜찮아요. 딱 5분만 열어봐요.",
    last_checkpoint: "완벽하게 끝낼 필요 없이, 화면만 켜고 첫 줄만 보는 게 오늘 목표예요.",
    first_tiny_step: "이것만 5분 시작하면 → 따뜻한 음료 + 10분 휴식!",
    reward_hint: "작은 보상과 연결하면 뇌의 시작 저항이 절반으로 줄어들어요."
  },
  memories: [],
  memoryCategoryCounts: {},
  memoryTotalCount: 0,
  selectedMemoryCategory: "all",
  memorySearchQuery: "",
  activeMemoryModal: null, // { mode: "category", categoryId } | { mode: "search", query }
  memoryModalFilter: "",
  editingMemory: null,
  candidateVisibleLimit: 20,
  candidates: [],
  chatHistory: [
    {
      role: "assistant",
      content: "안녕하세요! 일정이나 할 일을 말해 주면 넣어 줄게요."
    }
  ],
  timerHistory: [],
  timerSummary: {
    total_count: 0,
    completed_count: 0,
    incomplete_count: 0,
    completion_rate_pct: 0,
    top_abort_reasons: []
  },
  m5PkgHistory: [],
  notifications: [],
  aiServerAvailable: false,
  geminiPaidAvailable: false,
  aiDefaultProvider: "openai_api",
  aiUseAllLifeMemories: true,
  aiSending: false,
  lastSyncError: null
};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg) {
  const el = $("toast");
  // An open window covers the page, so the message goes inside it.
  const host = [...document.querySelectorAll("dialog.modal[open]")].at(-1) ?? document.body;
  if (el.parentElement !== host) host.append(el);
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

function applyEnergyMode(mode) {
  state.energyMode = mode;
  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.energy === mode);
  });
  tasks.setEnergy(mode);
  calendar?.render();
}

// Asked for by index.html before this file arrived. Good for one read while the app opens.
let earlyTasks = window.earlyTasks;
async function apiFetch(path, opts = {}) {
  const { timeoutMs = 8000, ...fetchOpts } = opts;
  if (earlyTasks && path === "/api/tasks" && !fetchOpts.method) {
    const early = earlyTasks;
    earlyTasks = null;
    const res = performance.now() < 30_000 ? await early.catch(() => null) : null;
    if (res?.ok) return res;
  }
  const headers = { "content-type": "application/json", ...(fetchOpts.headers || {}) };
  if (state.devJwt) {
    headers["cf-access-jwt-assertion"] = state.devJwt;
  }
  const res = await fetch(`${state.apiBase}${path}`, {
    credentials: "same-origin",
    ...fetchOpts,
    headers,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const TAB_ORDER = ["today", "tasks", "calendar", "memo", "status"];
// Screens without their own place in the menu light up the tab they open from.
const TAB_PARENT = { chat: "today", recovery: "today", memory: "status", share: "status", notify: "status" };

function switchTab(tabName, direction = null) {
  const prevIdx = TAB_ORDER.indexOf(state.activeTab);
  const nextIdx = TAB_ORDER.indexOf(tabName);
  const slideDir = direction || (state.activeTab === "chat" && tabName === "today" ? "left" :
    nextIdx > prevIdx ? "right" : nextIdx < prevIdx ? "left" : null);

  if (tabName !== state.activeTab) {
    document.body.scrollTop = 0;
    $("mainView").scrollTop = 0;
  }
  state.activeTab = tabName;
  document.querySelectorAll(".tab-panel").forEach((p) => {
    const isTarget = p.id === `tab-${tabName}`;
    p.classList.remove("slide-from-right", "slide-from-left");
    p.classList.toggle("active", isTarget);
    if (isTarget && slideDir) {
      void p.offsetWidth;
      p.classList.add(slideDir === "right" ? "slide-from-right" : "slide-from-left");
    }
  });
  document.querySelectorAll(".nav-btn, .side-nav-btn").forEach((b) => {
    const own = b.parentElement.querySelector(`[data-tab="${tabName}"]`);
    b.classList.toggle("active", b.dataset.tab === (own ? tabName : TAB_PARENT[tabName]));
  });
  if (tabName === "today") nowCard?.showToday();
  if (tabName !== "tasks") tasks.setEnergy(state.energyMode);
  if (tabName === "calendar") calendar?.show();
  if (tabName === "memo") memoBoard?.show();
  if (tabName === "notify") loadS2DeliveryStatus();
  readForTab(tabName);
  if (tabName === "chat") $("chatMessages").scrollTop = $("chatMessages").scrollHeight;
}

function formatHHMMFromMinutes(totalMin) {
  const clamped = Math.max(0, Math.min(1439, Math.floor(totalMin)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function eventMemos(evt) {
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

function renderApprovals() {
  const list = $("approvalList");
  $("approvalCount").textContent = `${state.approvals.length}건`;
  $("approvalCard").classList.toggle("hidden", !state.approvals.length);
  list.innerHTML = "";
  for (const appr of state.approvals) {
    const row = document.createElement("div");
    row.className = "item-row";
    const label = appr.payload?.summary || appr.payload?.title || appr.action_type;
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(label)}</strong>
        <div class="slot-meta">${escapeHtml(appr.action_type)} · 10분 만료</div>
      </div>
      <div class="btn-row">
        <button class="btn primary sm" data-act="approve" type="button">승인</button>
        <button class="btn outline sm" data-act="reject" type="button">취소</button>
      </div>
    `;
    row.querySelector('[data-act="approve"]').addEventListener("click", () => handleApproval(appr.id, "approve"));
    row.querySelector('[data-act="reject"]').addEventListener("click", () => handleApproval(appr.id, "reject"));
    list.appendChild(row);
  }
}

async function handleApproval(approvalId, verb) {
  if (!state.liveConnected) {
    state.approvals = state.approvals.filter((a) => a.id !== approvalId);
    renderApprovals();
    showToast(verb === "approve" ? "합성 데모: 승인 반영 완료" : "합성 데모: 취소 완료");
    return true;
  }
  const res = await apiFetch(`/api/approvals/${approvalId}/${verb}`, { method: "POST" }).catch(() => null);
  if (!res) {
    showToast("결과를 확인하지 못했어요. 이미 들어갔는지 먼저 확인해 주세요");
    return false;
  }
  if (res.ok) {
    showToast(verb === "approve" ? "승인 반영 완료!" : "요청이 취소되었습니다.");
    await syncWithBackend();
  } else {
    showToast(`처리 실패: ${res.data?.code || res.status}`);
  }
  return res.ok;
}

function openEventModal(evt) {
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

function renderChatList(targetEl) {
  if (!targetEl) return;
  targetEl.innerHTML = "";
  for (const m of state.chatHistory) {
    const div = document.createElement("div");
    div.className = `bubble ${m.role}`;
    const body = document.createElement("p");
    body.textContent = m.content;
    div.append(body);
    if (m.approval && !m.settled) {
      const yes = document.createElement("button");
      yes.type = "button";
      yes.className = "btn primary";
      yes.textContent = m.approval.action_type === "task_create" ? "할 일에 넣기" : "캘린더에 넣기";
      yes.addEventListener("click", async () => {
        yes.disabled = true;
        const ok = await handleApproval(m.approval.id, "approve").catch(() => null);
        if (ok === null) showToast("결과를 확인하지 못했어요. 캘린더와 할 일을 먼저 봐 주세요");
        m.settled = true;
        if (ok) state.chatHistory.push({ role: "assistant", content: "넣었어요." });
        renderChat();
      });
      div.append(yes);
    }
    targetEl.appendChild(div);
  }
  targetEl.scrollTop = targetEl.scrollHeight;
}

function renderChat() {
  renderChatList($("chatMessages"));
  renderChatList($("dockChatPreview"));
}

function formatMemoTimestampKst(iso) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "방금";
  const kst = new Date(ms + KST_OFFSET_MS).toISOString();
  return `${kst.slice(0, 10)} ${kst.slice(11, 16)}`;
}

// Keep one retry key per draft in this page only. A new edit starts a new request.
const memoAttempts = new WeakMap();
let hadLiveConnection = false;

async function submitMemo(input, event = null) {
  const initial = input.value;
  const text = initial.trim();
  if (!text) return;
  const content = event ? `[${event.summary}] ${text}` : text;
  const previous = memoAttempts.get(input);
  if (previous?.sending) return;
  if (!state.liveConnected) {
    if (hadLiveConnection || previous) {
      showToast("연결이 끊겨 메모를 저장하지 못했습니다. 연결 후 다시 시도해 주세요.");
      return;
    }
    memoBoard.add({ id: `memo_demo_${Date.now()}`, kind: "memo", content, created_at: new Date().toISOString() });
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
  if (!(await memoBoard.load())) showToast("메모는 저장됐지만 목록을 새로 불러오지 못했습니다.");
}

function renderChatAiControls() {
  const model = $("chatAiModelSelect");
  model.value = state.aiDefaultProvider;
  model.querySelector('option[value="gemini_paid_api"]').textContent =
    !state.liveConnected || !state.aiServerAvailable || state.geminiPaidAvailable ? "Gemini 2.5 Flash (유료)" : "Gemini (준비 중)";
  $("toggleAiLifeMemories").checked = state.aiUseAllLifeMemories;
  $("chatAiState").textContent = state.aiServerAvailable
    ? '"지피티야", "제미나이야"로 말을 시작하면 그 AI가 바로 답해요. 일정과 메모 명령은 돈이 들지 않아요.'
    : "지금은 대화 AI가 꺼져 있어서 일정, 할 일, 메모, 기억 찾기에만 답해요. 돈은 들지 않아요.";
}

// The month's AI spending as the server counts it, for every AI feature together.
async function loadAiCost() {
  const res = state.liveConnected ? await apiFetch("/api/ai/router/status").catch(() => null) : null;
  state.aiCost = res?.ok && Number.isFinite(res.data?.spent_cents)
    ? `${res.data.spent_cents ? `$${(res.data.spent_cents / 100).toFixed(2)}` : "₩0"} / $${res.data.cap_cents / 100}`
    : null;
  $("chatAiCost").textContent = state.aiCost ?? "확인하지 못했어요";
}

function detectClientWakeProvider(rawText) {
  const txt = String(rawText || "").trim();
  if (/^(?:지피티야|지피티|gpt야|@gpt)(?:[,:：\s]+|\s*$)/i.test(txt)) return "openai_api";
  if (/^(?:제미나이야|제미나아|제미나이|gemini야|@gemini)(?:[,:：\s]+|\s*$)/i.test(txt)) return "gemini_paid_api";
  return null;
}

async function submitChatMessage(rawText) {
  const message = String(rawText || "").trim();
  if (!message || state.aiSending) return;
  state.chatHistory.push({ role: "user", content: message });
  renderChat();

  if (state.liveConnected) {
    const wakeProvider = detectClientWakeProvider(message);
    const useAi = state.aiServerAvailable;
    const chosenProvider = useAi ? wakeProvider || state.aiDefaultProvider || "openai_api" : "deterministic";
    const payload = {
      session_id: state.sessionId,
      message,
      allow_ai: useAi,
      ai_provider: chosenProvider
    };
    if (useAi && state.aiUseAllLifeMemories) {
      payload.include_categories = MEMORY_CATEGORIES_META.map((c) => c.id);
    }

    let pendingIdx = -1;
    state.aiSending = true;
    if (useAi) {
      const targetName = chosenProvider === "gemini_paid_api" ? "Gemini" : "GPT";
      state.chatHistory.push({
        role: "assistant",
        content: `${targetName}가 답을 쓰고 있어요...`
      });
      pendingIdx = state.chatHistory.length - 1;
      renderChat();
    }

    try {
      const res = await apiFetch("/api/chat", {
        method: "POST",
        timeoutMs: useAi ? 30000 : 10000,
        body: JSON.stringify(payload)
      });
      if (pendingIdx >= 0) {
        state.chatHistory.splice(pendingIdx, 1);
        pendingIdx = -1;
      }
      if (res.ok) {
        state.sessionId = res.data.session_id || state.sessionId;
        const approval = res.data.data?.approval;
        const p = approval?.payload;
        state.chatHistory.push({
          role: "assistant",
          approval,
          content: !approval
            ? res.data.reply
            : approval.action_type === "task_create"
              ? `${p.title}, ${p.dueDate}. 할 일에 넣을까요?`
              : `${p.summary}, ${p.dateKst} ${p.start}~${p.end}. 캘린더에 넣을까요?`
        });
        renderChat();
        await syncWithBackend();
        return;
      }
      state.chatHistory.push({
        role: "assistant",
        content: `메시지를 처리하지 못했어요 (${res.data?.code || res.status}). 잠시 뒤에 다시 보내 주세요.`
      });
      renderChat();
      return;
    } catch {
      if (pendingIdx >= 0) {
        state.chatHistory.splice(pendingIdx, 1);
        pendingIdx = -1;
      }
      state.chatHistory.push({
        role: "assistant",
        content: "답이 오지 않았어요. 넣어 달라고 한 일이 있으면 이미 들어갔는지 먼저 확인해 주세요."
      });
      renderChat();
      return;
    } finally {
      state.aiSending = false;
    }
  }
  state.chatHistory.push({
    role: "assistant",
    content: "지금은 연결되지 않아서 저장하지 못했어요. 연결되면 다시 보내 주세요."
  });
  renderChat();
}

function renderRecovery() {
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

function renderTimerHistory() {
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

async function recordTimerHistoryOutcome(outcome, abortReason = null, title = null) {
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

function getSelectedM5Categories() {
  return Array.from(document.querySelectorAll("#m5CategoryChecks input[data-m5-cat]:checked"))
    .map((el) => el.dataset.m5Cat)
    .filter(Boolean);
}

function buildCategorySelectOptionsHtml(selectedCategory) {
  const cur = MEMORY_CATEGORY_LABEL_MAP[selectedCategory] ? selectedCategory : "profile_preference";
  return MEMORY_CATEGORIES_META.map(
    (cat) => `<option value="${escapeHtml(cat.id)}"${cat.id === cur ? " selected" : ""}>${escapeHtml(cat.label)}</option>`
  ).join("");
}

function openMemoryAddModal(defaultCategory = "profile_preference") {
  const safeCat = MEMORY_CATEGORY_LABEL_MAP[defaultCategory] ? defaultCategory : "profile_preference";
  if ($("memoryAddCategory")) $("memoryAddCategory").value = safeCat;
  if ($("memoryAddValue")) $("memoryAddValue").value = "";
  if ($("memoryAddAutoApprove")) $("memoryAddAutoApprove").checked = true;
  $("memoryAddModal")?.showModal();
  $("memoryAddValue")?.focus();
}

function openMemoryEditModal(mem) {
  state.editingMemory = mem;
  const catLabel = MEMORY_CATEGORY_LABEL_MAP[mem.category] || mem.category || "성향 · 취향";
  if ($("memoryEditMeta")) {
    $("memoryEditMeta").textContent = catLabel;
  }
  if ($("memoryEditCategory")) {
    $("memoryEditCategory").value = MEMORY_CATEGORY_LABEL_MAP[mem.category] ? mem.category : "profile_preference";
  }
  if ($("memoryEditValue")) {
    $("memoryEditValue").value = mem.value || "";
  }
  $("memoryEditModal")?.showModal();
}

async function revokeMemoryItem(mem) {
  if (!window.confirm(`이 기억을 철회할까요?\n\n"${mem.value}"\n\n철회하면 AI와 검색에서 즉시 제외됩니다.`)) {
    return;
  }
  if (!state.liveConnected) {
    state.memories = state.memories.filter((item) => item.memory_id !== mem.memory_id);
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
    showToast("합성 데모: 기억 철회 완료");
    return;
  }
  const res = await apiFetch(`/api/memory/${encodeURIComponent(mem.memory_id)}/revoke`, {
    method: "POST",
    body: JSON.stringify({ approval_confirmed: true, reason: "owner_ui_revoke" })
  });
  if (res.ok) {
    showToast("기억이 철회되어 AI 참고 목록에서 즉시 제외되었습니다.");
    await loadMemoryList();
  } else {
    showToast(`기억 철회 실패 (${res.data?.code || res.status})`);
  }
}

async function loadMemoryList() {
  if (!state.liveConnected) {
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
    return;
  }
  const params = new URLSearchParams();
  params.set("limit", "300");
  const res = await readOr(`/api/memory/list?${params.toString()}`);
  if (res.ok && !res.data?.degraded) {
    state.memories = Array.isArray(res.data.items) ? res.data.items : [];
    state.memoryCategoryCounts = res.data.categories || {};
    state.memoryTotalCount = Number(res.data.total_count ?? state.memories.length);
    state.memorySearched = true;
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
  } else {
    showToast("기억을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요");
    return false;
  }
}

function createMemoryCardElement(m) {
  const card = document.createElement("div");
  card.className = "card";
  const catLabel = MEMORY_CATEGORY_LABEL_MAP[m.category] || m.category || "기타";
  card.innerHTML = `
    <div class="mem-card-top">
      <div class="micro-label">${escapeHtml(catLabel)}${m.stale ? " · 재확인 필요" : ""}</div>
      <div class="mem-card-actions">
        <button class="btn outline sm" data-mem-act="edit" type="button">수정</button>
        <button class="btn outline sm" data-mem-act="revoke" type="button">철회</button>
      </div>
    </div>
    <strong>${escapeHtml(m.value)}</strong>
  `;
  card.querySelector('[data-mem-act="edit"]').addEventListener("click", () => openMemoryEditModal(m));
  card.querySelector('[data-mem-act="revoke"]').addEventListener("click", () => revokeMemoryItem(m));
  return card;
}

function openMemoryCategoryModal(categoryId) {
  state.activeMemoryModal = { mode: "category", categoryId };
  state.memoryModalFilter = "";
  if ($("memoryCatModalFilter")) $("memoryCatModalFilter").value = "";
  renderMemoryCategoryModal();
  const dlg = $("memoryCategoryModal");
  if (dlg && !dlg.open) dlg.showModal();
}

function openMemorySearchModal(query) {
  state.activeMemoryModal = { mode: "search", query: String(query || "").trim() };
  state.memoryModalFilter = "";
  if ($("memoryCatModalFilter")) $("memoryCatModalFilter").value = "";
  renderMemoryCategoryModal();
  const dlg = $("memoryCategoryModal");
  if (dlg && !dlg.open) dlg.showModal();
}

function renderMemoryCategoryModal() {
  const modalCtx = state.activeMemoryModal;
  const listEl = $("memoryCatModalList");
  if (!modalCtx || !listEl) return;

  const knownSet = new Set(MEMORY_CATEGORIES_META.map((c) => c.id));
  const inlineFilter = String(state.memoryModalFilter || "").trim().toLowerCase();

  let baseItems = [];
  if (modalCtx.mode === "category") {
    if (modalCtx.categoryId === "other") {
      $("memoryCatModalIcon").innerHTML = lineIcon("other");
      $("memoryCategoryModalTitle").textContent = "기타 기억";
      $("memoryCatModalSub").textContent = "분류되지 않은 확정 기억";
      baseItems = state.memories.filter((m) => !knownSet.has(m.category));
    } else {
      const meta = MEMORY_CATEGORY_MAP[modalCtx.categoryId] || { label: modalCtx.categoryId, desc: "" };
      $("memoryCatModalIcon").innerHTML = lineIcon(modalCtx.categoryId);
      $("memoryCategoryModalTitle").textContent = meta.label;
      $("memoryCatModalSub").textContent = meta.desc || "확정된 기억을 직접 열람하고 수정·철회할 수 있습니다.";
      baseItems = state.memories.filter((m) => m.category === modalCtx.categoryId);
    }
  } else {
    const q = modalCtx.query || "";
    $("memoryCatModalIcon").innerHTML = lineIcon("search");
    $("memoryCategoryModalTitle").textContent = q ? `"${q}" 검색 결과` : "전체 확정 기억";
    $("memoryCatModalSub").textContent = q ? "모든 카테고리에서 일치하는 확정 기억" : "카테고리별로 정리된 전체 확정 기억";
    const qLower = q.toLowerCase();
    baseItems = qLower
      ? state.memories.filter((m) => `${m.category || ""} ${m.key || ""} ${m.value || ""}`.toLowerCase().includes(qLower))
      : [...state.memories];
  }

  const filtered = inlineFilter
    ? baseItems.filter((m) => `${m.category || ""} ${m.key || ""} ${m.value || ""}`.toLowerCase().includes(inlineFilter))
    : baseItems;

  if ($("memoryCatModalCount")) {
    $("memoryCatModalCount").textContent = `${filtered.length}건`;
  }

  listEl.innerHTML = "";
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="item-row">${inlineFilter ? `"${escapeHtml(state.memoryModalFilter)}"와 일치하는 기억이 없습니다.` : "이 카테고리에 확정된 기억이 아직 없습니다. 승인 대기 후보에서 승인해 보세요."}</div>`;
    return;
  }

  if (modalCtx.mode === "search") {
    for (const cat of MEMORY_CATEGORIES_META) {
      const groupItems = filtered.filter((m) => m.category === cat.id);
      if (groupItems.length === 0) continue;
      const head = document.createElement("div");
      head.className = "mem-group-head";
      head.innerHTML = `<span>${escapeHtml(cat.label)}</span><span>${groupItems.length}건</span>`;
      listEl.appendChild(head);
      for (const m of groupItems) {
        listEl.appendChild(createMemoryCardElement(m));
      }
    }
    const otherItems = filtered.filter((m) => !knownSet.has(m.category));
    if (otherItems.length > 0) {
      const head = document.createElement("div");
      head.className = "mem-group-head";
      head.innerHTML = `<span>기타</span><span>${otherItems.length}건</span>`;
      listEl.appendChild(head);
      for (const m of otherItems) {
        listEl.appendChild(createMemoryCardElement(m));
      }
    }
  } else {
    for (const m of filtered) {
      listEl.appendChild(createMemoryCardElement(m));
    }
  }
}

function renderMemoryTab() {
  const read = !state.liveConnected || state.memorySearched;
  const amount = (n) => (read ? `${n}건` : "…");
  if ($("memoryTotalCount")) {
    $("memoryTotalCount").textContent = amount(state.memoryTotalCount || state.memories.length);
  }

  const gridBox = $("memoryCategoryGrid");
  if (gridBox) {
    gridBox.innerHTML = "";
    const knownSet = new Set(MEMORY_CATEGORIES_META.map((c) => c.id));
    const tiles = [...MEMORY_CATEGORIES_META];
    const otherItems = state.memories.filter((m) => !knownSet.has(m.category));
    if (otherItems.length > 0) {
      tiles.push({ id: "other", label: "기타" });
    }

    for (const cat of tiles) {
      const catItems =
        cat.id === "other" ? otherItems : state.memories.filter((m) => m.category === cat.id);
      const cnt = cat.id === "other" ? otherItems.length : Math.max(Number(state.memoryCategoryCounts?.[cat.id] || 0), catItems.length);

      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "row";
      tile.innerHTML = `${lineIcon(cat.id)}<span>${escapeHtml(cat.label)}</span><small>${escapeHtml(amount(cnt))}</small>`;
      tile.addEventListener("click", () => openMemoryCategoryModal(cat.id));
      gridBox.appendChild(tile);
    }
  }

  $("candidateCount").textContent = amount(state.candidates.length);
  const candBox = $("candidateList");
  candBox.innerHTML = "";
  if (state.candidates.length === 0) {
    candBox.innerHTML = `<div class="item-row">검토를 기다리는 기억 후보가 없어요.</div>`;
  } else {
    const visible = state.candidates.slice(0, state.candidateVisibleLimit);
    for (const c of visible) {
      const origCategory = MEMORY_CATEGORY_LABEL_MAP[c.category] ? c.category : "profile_preference";
      const origValue = String(c.value ?? "");
      const card = document.createElement("div");
      card.className = "candidate-card";
      card.innerHTML = `
        <div class="mem-card-top">
          <div class="micro-label accent-rose-text">승인 대기 후보</div>
          <span class="cand-edited-badge hidden">수정됨</span>
        </div>
        <div class="cand-edit-row">
          <select class="cand-cat-select" aria-label="후보 카테고리">${buildCategorySelectOptionsHtml(origCategory)}</select>
          <textarea class="cand-edit-input" rows="2" maxlength="1000" aria-label="후보 내용 수정"></textarea>
        </div>
        <div class="btn-row">
          <button class="btn primary" data-dec="approve" type="button">승인 확정</button>
          <button class="btn outline" data-dec="reject" type="button">거절</button>
        </div>
      `;
      const catSel = card.querySelector(".cand-cat-select");
      const valInput = card.querySelector(".cand-edit-input");
      const editedBadge = card.querySelector(".cand-edited-badge");
      const approveBtn = card.querySelector('[data-dec="approve"]');
      valInput.value = origValue;

      const syncEditedState = () => {
        const isEdited = valInput.value.trim() !== origValue.trim() || catSel.value !== origCategory;
        editedBadge.classList.toggle("hidden", !isEdited);
        approveBtn.textContent = isEdited ? "수정 반영 승인" : "승인 확정";
      };
      catSel.addEventListener("change", syncEditedState);
      valInput.addEventListener("input", syncEditedState);

      approveBtn.addEventListener("click", () => {
        const nextVal = valInput.value.trim();
        if (!nextVal) {
          showToast("기억 내용을 비워둘 수 없습니다.");
          return;
        }
        const nextCat = catSel.value;
        reviewCandidate(c.candidate_id, "approve", {
          editedValue: nextVal !== origValue.trim() ? nextVal : null,
          editedCategory: nextCat !== origCategory ? nextCat : null
        });
      });
      card.querySelector('[data-dec="reject"]').addEventListener("click", () => reviewCandidate(c.candidate_id, "reject"));
      candBox.appendChild(card);
    }

    if (state.candidates.length > state.candidateVisibleLimit) {
      const remain = state.candidates.length - state.candidateVisibleLimit;
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn outline";
      moreBtn.textContent = `대기 후보 더 보기 (+${Math.min(20, remain)}건 / 남은 ${remain}건)`;
      moreBtn.addEventListener("click", () => {
        state.candidateVisibleLimit += 20;
        renderMemoryTab();
      });
      candBox.appendChild(moreBtn);
    }
  }
}

function updateTelegramNotifBadge({ configured = false, sendEnabled = false, killSwitch = false } = {}) {
  const badge = $("tgNotifBadge");
  if (!badge) return;
  if (killSwitch) {
    badge.textContent = "긴급 차단 활성";
    badge.className = "state-dot";
  } else if (!configured) {
    badge.textContent = "시크릿 설정 대기";
    badge.className = "state-dot";
  } else if (!sendEnabled) {
    badge.textContent = "텔레그램 발송 OFF";
    badge.className = "state-dot";
  } else {
    badge.textContent = "텔레그램 발송 가능";
    badge.className = "state-dot ok";
  }
  $("tgNotifValue").textContent = badge.className.endsWith("ok") ? "켜짐" : !configured && !killSwitch ? "설정 대기" : "꺼짐";
}

function renderNotifications() {
  const listEl = $("notifList");
  const countEl = $("notifCount");
  if (!listEl) return;
  const active = state.notifications.filter((n) => n.status === "scheduled" || n.status === "snoozed");
  const pendingCount = active.filter((n) => (n.delivery_state ?? "pending") === "pending").length;
  const attentionCount = active.length - pendingCount;
  if (countEl) countEl.textContent = `대기 ${pendingCount}건 · 확인 ${attentionCount}건`;
  listEl.innerHTML = "";
  if (active.length === 0) {
    listEl.innerHTML = `<div class="item-row">대기 중이거나 확인이 필요한 알림이 없습니다.</div>`;
    return;
  }
  for (const n of active) {
    const deliveryState = n.delivery_state ?? "pending";
    const canModify = deliveryState === "pending";
    const canAcknowledge = deliveryState === "failed" || deliveryState === "uncertain";

    const labels = {
      dispatching: "발송 처리 중 · 결과 미확인 (10분 후 확인 가능)",
      delivered: "발송 완료",
      failed: "발송 실패",
      uncertain: "발송 결과 확인 필요",
      legacy_unverified: "과거 발송 기록 · 미검증"
    };

    const statusLabel =
      deliveryState === "pending"
        ? n.channel === "web"
          ? "웹 전용 · 자동 발송 없음"
          : n.status === "snoozed"
            ? "연기됨"
            : "발송 대기"
        : labels[deliveryState] ?? "상태 확인 필요";
    const at = n.scheduled_at ? new Date(n.scheduled_at).toTimeString().slice(0, 5) : "";
    const row = document.createElement("div");
    row.className = "timer-hist-item";
    const actionButtonsHtml = canAcknowledge
      ? `<button class="btn secondary sm" data-nact="acknowledge" type="button">확인 완료 (목록 정리)</button>`
      : `<button class="btn outline sm" data-nact="snooze" type="button" ${canModify ? "" : "disabled"}>10분 연기</button>
        <button class="btn outline sm" data-nact="cancel" type="button" ${canModify ? "" : "disabled"}>해제</button>`;
    row.innerHTML = `
      <div class="timer-hist-top">
        <strong>${escapeHtml(n.title)}</strong>
        <span class="pill">${escapeHtml(statusLabel + (at ? ` · ${at}` : ""))}</span>
      </div>
      <div class="btn-row" style="margin-top:4px;">
        ${actionButtonsHtml}
      </div>
    `;
    row.querySelector('[data-nact="snooze"]')?.addEventListener("click", async () => {
      if (state.liveConnected) {
        const res = await apiFetch(`/api/notifications/${n.id}/snooze`, {
          method: "POST",
          body: JSON.stringify({ minutes: 10 })
        });
        await syncWithBackend();
        if (res.ok) {
          showToast("알림을 10분 연기했습니다.");
        } else {
          showToast(`알림 연기 불가 (${res.data?.code || res.status}). 최신 상태로 새로고침했습니다.`);
        }
        return;
      }
      n.status = "snoozed";
      n.scheduled_at = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      renderNotifications();
      showToast("알림을 10분 연기했습니다.");
    });
    row.querySelector('[data-nact="cancel"]')?.addEventListener("click", async () => {
      if (state.liveConnected) {
        const res = await apiFetch(`/api/notifications/${n.id}/cancel`, { method: "POST" });
        await syncWithBackend();
        if (res.ok) {
          showToast("예약 알림을 해제했습니다.");
        } else {
          showToast(`알림 해제 불가 (${res.data?.code || res.status}). 최신 상태로 새로고침했습니다.`);
        }
        return;
      }
      n.status = "cancelled";
      renderNotifications();
      showToast("예약 알림을 해제했습니다.");
    });
    row.querySelector('[data-nact="acknowledge"]')?.addEventListener("click", async () => {
      if (state.liveConnected) {
        const res = await apiFetch(`/api/notifications/${n.id}/acknowledge`, { method: "POST" });
        await syncWithBackend();
        if (res.ok) {
          showToast("알림 상태를 확인하고 목록에서 정리했습니다.");
        } else {
          showToast(`확인 처리 실패 (${res.data?.code || res.status}). 최신 상태로 새로고침했습니다.`);
        }
        return;
      }
      n.status = "cancelled";
      renderNotifications();
      showToast("알림 상태를 확인하고 목록에서 정리했습니다.");
    });
    listEl.appendChild(row);
  }
}

function renderM5PkgHistory() {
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

async function reviewCandidate(candidateId, decision, { editedValue = null, editedCategory = null } = {}) {
  if (!state.liveConnected) {
    const target = state.candidates.find((c) => c.candidate_id === candidateId);
    state.candidates = state.candidates.filter((c) => c.candidate_id !== candidateId);
    if (decision === "approve" && target) {
      state.memories.unshift({
        memory_id: `mem_demo_${Date.now()}`,
        category: editedCategory || target.category || "profile_preference",
        key: target.key || "",
        value: editedValue || target.value,
        version: 1
      });
    }
    renderMemoryTab();
    showToast(decision === "approve" ? "합성 데모: 기억 승인 완료" : "합성 데모: 후보 거절 완료");
    return;
  }
  const payload = { decision };
  if (decision === "approve") {
    if (editedValue !== null) payload.edited_value = editedValue;
    if (editedCategory !== null) payload.edited_category = editedCategory;
  }
  const res = await apiFetch(`/api/memory/candidates/${encodeURIComponent(candidateId)}/review`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  if (res.ok) {
    const edited = Boolean(editedValue || editedCategory);
    showToast(
      decision === "approve"
        ? edited
          ? "수정한 내용으로 기억에 승인 반영되었습니다."
          : "기억으로 승인 반영되었습니다."
        : "후보가 거절되었습니다."
    );
    await syncWithBackend();
  } else if (
    res.data?.code === "SECRET_CONTENT_BLOCKED" ||
    res.data?.code === "PROHIBITED_SECRET_CONTENT" ||
    res.data?.code === "CREDENTIALS_HARD_BLOCKED" ||
    res.data?.code === "PROHIBITED_CATEGORY"
  ) {
    showToast("비밀번호·계좌번호·카드번호·API키 등 보안정보는 저장할 수 없습니다.");
  } else {
    showToast(`검토 실패: ${res.data?.code || res.status}`);
  }
}

let lastHealth = null;
function renderStatus(healthData = lastHealth) {
  lastHealth = healthData;
  const g = healthData?.guardrails || {
    authEnforced: true,
    externalSendEnabled: false,
    freeGeminiPiiBlocked: true
  };
  const rows = [
    { label: "Cloudflare Access", val: g.authEnforced ? "OWNER ONLY" : "OFF", cls: g.authEnforced ? "ok" : "" },
    { label: "Worker ↔ D1 연결", val: state.lastSyncError || (state.liveConnected ? "LIVE · D1" : "확인 중"), cls: state.liveConnected && !state.lastSyncError ? "ok" : "" },
    { label: "Google Memory Core", val: healthData?.memoryBackend === "google_live_sheets" ? "LIVE · SHEETS" : "SYNTHETIC", cls: healthData?.memoryBackend === "google_live_sheets" ? "ok" : "" },
    { label: "Open-Meteo 날씨 API", val: "₩0 · FREE", cls: "ok" },
    { label: "이번 달 AI 비용", val: state.aiCost ?? "확인 전", cls: state.aiCost ? "ok" : "" },
    { label: "무료 Gemini PII 전송", val: g.freeGeminiPiiBlocked ? "LOCKED" : "WARN", cls: g.freeGeminiPiiBlocked ? "ok" : "" }
  ];
  $("statusGrid").innerHTML = rows
    .map(
      (r) =>
        `<div class="row"><span>${escapeHtml(r.label)}</span><small class="state-dot ${r.cls}">${escapeHtml(r.val)}</small></div>`
    )
    .join("");
}

let weatherShown = false;
async function loadWeather(ask = false) {
  const body = $("weatherDetailBody");
  if (!weatherShown) body.innerHTML = `<p class="wx-note">날씨를 불러오고 있어요.</p>`;
  const w = await readWeather(ask);
  if (!w) return;
  if (w.failed) {
    weatherShown = false;
    body.innerHTML = `<p class="wx-note">날씨를 불러오지 못했어요.</p><button type="button" class="btn primary" data-locate>다시 불러오기</button>`;
    return;
  }
  weatherShown = true;
  nowCard?.setWeather(w.now.art);
  body.innerHTML = weatherHtml(w);
  return w.from;
}
$("weatherDetailBody").addEventListener("click", async (e) => {
  const button = e.target.closest("[data-locate]");
  if (!button) return;
  button.disabled = true;
  const from = await loadWeather(true);
  if (from === "seoul")
    $("weatherDetailBody").querySelector("[data-locate]").insertAdjacentHTML("afterend", `<p class="wx-note" role="status">위치를 읽지 못했어요. 폰 설정에서 이 앱의 위치를 허용해 주세요.</p>`);
});

// The made-up examples are for developing on this computer. Nobody else ever sees them.
const DEMO_HOST = ["localhost", "127.0.0.1"].includes(location.hostname);
let demoOn = false;

// The cover in index.html stays until the owner's own data is there, so nothing can be
// pressed or written before it has a place to be saved.
const booting = () => document.documentElement.hasAttribute("data-boot");
function uncover() {
  document.documentElement.removeAttribute("data-boot");
}
function bootFailed() {
  if (!booting()) return;
  if (DEMO_HOST) {
    demoOn = true;
    renderChatAiControls();
    nowCard?.refresh();
    return uncover();
  }
  $("boot").dataset.failed = "";
  $("bootText").textContent = navigator.onLine === false
    ? "인터넷이 끊겨 있어요. 연결되면 바로 열어 줄게요."
    : "서버에 연결하지 못했어요.";
}

// One answer that fails or comes late must not take the rest of the screen with it.
const readOr = (path) => apiFetch(path).catch(() => ({ ok: false, status: 0, data: {} }));

function setBadge(text, live) {
  for (const id of ["connectionBadge", "sidebarConnectionBadge"]) {
    const el = $(id);
    if (!el) continue;
    el.textContent = text;
    el.className = `conn-badge ${live ? "live" : "demo"}`;
  }
}

async function readBriefing() {
  const brief = await readOr("/api/briefing");
  if (!brief.ok || !brief.data.paused_recovery) return;
  state.recovery = brief.data.paused_recovery;
  renderRecovery();
}
async function readApprovals() {
  const appr = await readOr("/api/approvals?status=pending");
  if (appr.ok) state.approvals = appr.data.items || [];
  renderApprovals();
}
async function readTimerHistory() {
  const tHist = await readOr("/api/timer/history?limit=30");
  if (!tHist.ok) return;
  state.timerHistory = tHist.data.items || [];
  if (tHist.data.summary) state.timerSummary = tHist.data.summary;
  renderTimerHistory();
}
async function readSharing() {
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
async function readNotifications() {
  const nList = await readOr("/api/notifications?status=active");
  if (nList.ok) state.notifications = nList.data.notifications || nList.data.items || [];
  renderNotifications();
}
async function readMemories() {
  const [cands, listed] = await Promise.all([readOr("/api/memory/candidates"), loadMemoryList()]);
  if (cands.ok) state.candidates = cands.data.candidates || [];
  renderMemoryTab();
  if (listed === false) throw new Error("memory_list");
}
// M6-01: Automatically restore latest D1 web chat session after reload/reconnect
async function restoreChat() {
  if (state.sessionId) return;
  const latestSess = await readOr("/api/sessions/latest?channel=web");
  // A message sent in the meantime has already started a session of its own.
  if (state.sessionId || state.aiSending || !latestSess.ok || !latestSess.data?.session) return;
  state.sessionId = latestSess.data.session.id;
  if (Array.isArray(latestSess.data.messages) && latestSess.data.messages.length > 0) {
    state.chatHistory = latestSess.data.messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.content
    }));
    renderChat();
  }
}

// Read when a screen is opened, and again after something was changed. Opening the app
// used to read all of it each time, most of it from Google and for screens nobody looked at.
const FOR_TAB = {
  memory: () => [readMemories(), loadMemoryPurposeView()],
  share: () => [readSharing()],
  recovery: () => [readBriefing(), readTimerHistory(), loadRecoverySessions()],
  notify: () => [loadS2Prefs()],
  // Its Telegram window lists the messages that are still to be sent.
  status: () => [readNotifications(), loadAiCost().then(() => renderStatus())]
};
const unread = new Set();
async function readForTab(tab) {
  if (!state.liveConnected || !unread.delete(tab)) return;
  const results = await Promise.allSettled(FOR_TAB[tab]());
  if (results.some((r) => r.status === "rejected")) unread.add(tab);
}

async function syncWithBackend() {
  try {
    // The second one verifies owner auth, independently of Google API availability.
    const [health, readiness] = await Promise.all([apiFetch("/api/health"), apiFetch("/api/m4/readiness")]);
    if (!health.ok) {
      state.lastSyncError = `health ${health.status} ${health.data?.code || ""}`.trim();
      throw new Error("health_failed");
    }
    if (!readiness.ok) {
      state.lastSyncError = `auth ${readiness.status} ${readiness.data?.code || ""}`.trim();
      throw new Error("auth_failed");
    }

    state.liveConnected = true;
    hadLiveConnection = true;
    state.lastSyncError = null;
    setBadge("LIVE", true);
    updateTelegramNotifBadge({
      configured: Boolean(readiness.data?.checks?.live_telegram_configured),
      sendEnabled: Boolean(readiness.data?.checks?.telegram_send_enabled),
      killSwitch: Boolean(readiness.data?.checks?.emergency_kill_switch_active)
    });
    const externalOn = Boolean(health.data?.guardrails?.externalSendEnabled);
    const killActive = Boolean(readiness.data?.checks?.emergency_kill_switch_active);
    const openaiConfigured = Boolean(readiness.data?.checks?.openai_api_key_configured);
    const geminiPaidConfigured = Boolean(readiness.data?.checks?.gemini_paid_configured);
    state.aiServerAvailable = externalOn && (openaiConfigured || geminiPaidConfigured) && !killActive;
    state.geminiPaidAvailable = externalOn && geminiPaidConfigured && !killActive;
    state.suggestAi = Boolean(readiness.data?.checks?.suggest_ai_ready);
    renderChatAiControls();
    $("networkBanner")?.classList.add("hidden");
    renderStatus(health.data);

    for (const tab of Object.keys(FOR_TAB)) unread.add(tab);

    // What the first screen shows goes first.
    const first = Promise.allSettled([tasks.load(), nowCard?.refresh()]);
    first.then(() => {
      uncover();
      // Read ahead, so the calendar is there when its tab is opened.
      if (state.activeTab !== "calendar") calendar?.load();
    });
    // The list says itself when it is still being read, so a slow Google does not hold the app.
    setTimeout(uncover, 2500);
    if (state.activeTab === "calendar") calendar?.load();
    await Promise.allSettled([
      first,
      readApprovals(),
      memoBoard?.load(),
      restoreChat(),
      readForTab(state.activeTab),
      // On a wide screen the restart card is always in view.
      $("dockRecoveryHint").getClientRects().length ? readForTab("recovery") : null
    ]);
    return true;
  } catch (err) {
    if (!state.lastSyncError) state.lastSyncError = err?.message || "offline";
  }
  // A connection lost later keeps the owner's own data on the screen. What is written then
  // is sent to the server and says so when it fails; it never goes to the examples.
  if (!hadLiveConnection) tasks.connectionChecked();
  setBadge(hadLiveConnection ? "연결 끊김" : DEMO_HOST ? "합성" : "연결 안 됨", false);
  state.aiServerAvailable = false;
  state.geminiPaidAvailable = false;
  renderChatAiControls();
  renderStatus(null);
  bootFailed();
  return false;
}

// A tap on the name goes to today; holding it loads the app again.
function wireLogo(logo) {
  let timer = null;
  let held = false;
  let at = null;
  const stop = () => clearTimeout(timer);
  logo.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    held = false;
    at = [e.clientX, e.clientY];
    stop();
    timer = setTimeout(() => {
      held = true;
      navigator.vibrate?.(12);
      // Loading again without a connection would leave only the browser's error page.
      if (navigator.onLine === false) return showToast("인터넷이 끊겨 있어요. 연결되면 다시 눌러 주세요");
      showToast("앱을 새로 불러오고 있어요");
      location.reload();
    }, 600);
  });
  logo.addEventListener("pointermove", (e) => {
    if (at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 12) stop();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) logo.addEventListener(type, stop);
  logo.addEventListener("contextmenu", (e) => e.preventDefault());
  logo.addEventListener("click", () => {
    if (held) held = false;
    else switchTab("today");
  });
}

function wireEvents() {
  document.querySelectorAll(".nav-btn, .side-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll("[data-go-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.goTab));
  });
  document.querySelectorAll("[data-open-modal]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.openModal).showModal());
  });
  for (const logo of document.querySelectorAll("[data-home]")) wireLogo(logo);
  $("btnGarden").addEventListener("click", () => nowCard?.openGarden());
  $("btnWishes").addEventListener("click", () => nowCard?.openWishes());
  $("btnPurposeViews").addEventListener("click", () => {
    loadMemoryPurposeView();
    $("purposeModal").showModal();
  });
  $("purposeSelect").addEventListener("change", (e) => loadMemoryPurposeView(e.target.value));
  $("btnChatSettings").addEventListener("click", () => {
    $("chatSettingsModal").showModal();
    loadAiCost();
  });

  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.energy !== state.energyMode) switchTab("today");
      nowCard.askEnergy(btn.dataset.energy);
    });
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.closeModal).close());
  });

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

  $("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("chatInput").value.trim();
    if (!msg) return;
    $("chatInput").value = "";
    await submitChatMessage(msg);
  });

  $("dockChatForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("dockChatInput").value.trim();
    if (!msg) return;
    $("dockChatInput").value = "";
    await submitChatMessage(msg);
  });


  $("btnStartNowFive")?.addEventListener("click", () => nowCard?.startFiveMin());
  $("dockBtnStartNowFive")?.addEventListener("click", () => nowCard?.startFiveMin());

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

  $("memorySearchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("memorySearchInput").value.trim();
    state.memorySearchQuery = q;
    if (!state.liveConnected) {
      if (state.memories.length === 0) {
        state.memories = [
          {
            memory_id: "mem_demo_1",
            category: "project_dev",
            value: `[합성 데모] "${q || "전체"}" 승인 기억 예시`,
            version: 1
          }
        ];
      }
      renderMemoryTab();
      openMemorySearchModal(q);
      return;
    }
    if (state.memories.length === 0) {
      await loadMemoryList();
    }
    openMemorySearchModal(q);
  });

  $("memoryCatModalFilter")?.addEventListener("input", (e) => {
    state.memoryModalFilter = e.target.value || "";
    renderMemoryCategoryModal();
  });

  $("btnOpenMemoryAdd")?.addEventListener("click", () => {
    openMemoryAddModal("profile_preference");
  });

  $("btnCatModalAddMemory")?.addEventListener("click", () => {
    const activeCat =
      state.activeMemoryModal?.mode === "category" && MEMORY_CATEGORY_LABEL_MAP[state.activeMemoryModal.categoryId]
        ? state.activeMemoryModal.categoryId
        : "profile_preference";
    openMemoryAddModal(activeCat);
  });

  $("memoryAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const category = $("memoryAddCategory")?.value || "profile_preference";
    const value = $("memoryAddValue")?.value.trim() || "";
    const autoApprove = Boolean($("memoryAddAutoApprove")?.checked);
    if (!value) {
      showToast("기억 내용을 입력해 주세요.");
      return;
    }

    const submitBtn = $("btnSubmitMemoryAdd");
    if (submitBtn) submitBtn.disabled = true;

    try {
      if (!state.liveConnected) {
        if (autoApprove) {
          state.memories.unshift({
            memory_id: `mem_demo_${Date.now()}`,
            category,
            key: `self.manual_${Date.now().toString(36)}`,
            value,
            version: 1
          });
        } else {
          state.candidates.unshift({
            candidate_id: `cand_demo_${Date.now()}`,
            category,
            key: `self.manual_${Date.now().toString(36)}`,
            value,
            status: "pending"
          });
        }
        $("memoryAddModal")?.close();
        renderMemoryTab();
        if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
        showToast(autoApprove ? "합성 데모: 기억이 바로 저장되었습니다." : "합성 데모: 승인 대기 후보로 등록되었습니다.");
        return;
      }

      const uniqueAttr = `manual_${Date.now().toString(36)}`;
      const createRes = await apiFetch("/api/memory/candidates", {
        method: "POST",
        body: JSON.stringify({
          category,
          subject: "self",
          attribute: uniqueAttr,
          value,
          source_label: "Owner Direct Web Entry"
        })
      });

      if (!createRes.ok) {
        const code = createRes.data?.code || createRes.status;
        if (
          code === "SECRET_CONTENT_BLOCKED" ||
          code === "PROHIBITED_SECRET_CONTENT" ||
          code === "CREDENTIALS_HARD_BLOCKED" ||
          code === "PROHIBITED_CATEGORY"
        ) {
          showToast("비밀번호·계좌번호·카드번호·API키 등 보안정보는 저장할 수 없습니다.");
        } else if (code === "FORMULA_INJECTION_BLOCKED") {
          showToast("수식 문자(=, +, -, @)로 시작하는 내용은 저장할 수 없습니다.");
        } else {
          showToast(`기억 등록 실패 (${code})`);
        }
        return;
      }

      const candId = createRes.data?.candidate?.candidate_id;
      if (autoApprove && candId) {
        const approveRes = await apiFetch(`/api/memory/candidates/${encodeURIComponent(candId)}/review`, {
          method: "POST",
          body: JSON.stringify({ decision: "approve", reason: "owner_direct_add" })
        });
        $("memoryAddModal")?.close();
        await syncWithBackend();
        if (approveRes.ok) {
          const catLabel = MEMORY_CATEGORY_LABEL_MAP[category] || category;
          showToast(`[${catLabel}] 카테고리에 기억이 저장되었습니다.`);
        } else if (approveRes.data?.code === "CONFLICT_RESOLUTION_REQUIRED") {
          showToast("비슷한 기존 기억과 충돌이 있어 승인 대기 후보에 저장되었습니다.");
        } else {
          showToast("후보로 등록되었으나 즉시 확정 중 오류가 발생했습니다. 아래 승인 대기 후보에서 확인해 주세요.");
        }
      } else {
        $("memoryAddModal")?.close();
        await syncWithBackend();
        showToast("승인 대기 후보로 등록되었습니다.");
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.querySelectorAll("dialog.modal").forEach((dlg) => {
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  $("memoryEditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mem = state.editingMemory;
    if (!mem) return;
    const newValue = $("memoryEditValue").value.trim();
    const newCategory = $("memoryEditCategory").value;
    if (!newValue) {
      showToast("기억 내용을 입력해 주세요.");
      return;
    }
    if (!state.liveConnected) {
      mem.value = newValue;
      mem.category = newCategory;
      mem.version = (Number(mem.version) || 1) + 1;
      $("memoryEditModal").close();
      renderMemoryTab();
      if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
      showToast("합성 데모: 기억 수정 완료");
      return;
    }
    const editPayload = {
      new_value: newValue,
      expected_version: mem.version ?? null,
      reason: "owner_ui_edit",
      approval_confirmed: true
    };
    if (newCategory && newCategory !== mem.category) {
      editPayload.new_category = newCategory;
    }
    const res = await apiFetch(`/api/memory/${encodeURIComponent(mem.memory_id)}/correct`, {
      method: "POST",
      body: JSON.stringify(editPayload)
    });
    if (res.ok) {
      $("memoryEditModal").close();
      state.editingMemory = null;
      showToast("기억이 수정 저장되었습니다.");
      await loadMemoryList();
    } else if (
      res.data?.code === "SECRET_CONTENT_BLOCKED" ||
      res.data?.code === "PROHIBITED_SECRET_CONTENT" ||
      res.data?.code === "CREDENTIALS_HARD_BLOCKED" ||
      res.data?.code === "PROHIBITED_CATEGORY"
    ) {
      showToast("비밀번호·계좌번호·카드번호·API키 등 보안정보는 저장할 수 없습니다.");
    } else if (res.data?.code === "FORMULA_INJECTION_BLOCKED") {
      showToast("수식 문자(=, +, -, @)로 시작하는 내용은 저장할 수 없습니다.");
    } else if (res.data?.code === "VERSION_CONFLICT") {
      showToast("다른 곳에서 먼저 수정된 기억입니다. 새로고침 후 다시 저장해 주세요.");
      await loadMemoryList();
    } else {
      showToast(`기억 수정 실패 (${res.data?.code || res.status})`);
    }
  });

  $("chatAiModelSelect")?.addEventListener("change", (e) => {
    state.aiDefaultProvider = e.target.value || "openai_api";
    if (state.aiDefaultProvider === "gemini_paid_api" && !state.geminiPaidAvailable) {
      showToast("제미나이는 아직 준비 중이에요");
    } else {
      showToast(
        state.aiDefaultProvider === "gemini_paid_api"
          ? "이제 Gemini 2.5 Flash가 답해요 (유료)"
          : "이제 GPT-4o-mini가 답해요"
      );
    }
  });

  $("toggleAiLifeMemories")?.addEventListener("change", (e) => {
    state.aiUseAllLifeMemories = Boolean(e.target.checked);
    showToast(
      state.aiUseAllLifeMemories
        ? "AI가 내 기억을 참고해요"
        : "AI가 민감하지 않은 기본 기억만 참고해요"
    );
  });

  $("backendConfigForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.apiBase = $("apiBaseInput").value.trim().replace(/\/+$/, "");
    state.devJwt = $("devJwtInput").value.trim();
    const ok = await syncWithBackend();
    if (ok) $("connectModal").close();
    showToast(ok ? "연결했어요" : "연결하지 못했어요. 주소와 JWT를 확인해 주세요");
  });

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

  // M6-01: Online/Offline auto-reconnect banner
  function updateNetworkBanner(isOnline) {
    const banner = $("networkBanner");
    const txt = $("networkBannerText");
    if (!banner) return;
    if (!isOnline) {
      if (txt) txt.textContent = "오프라인 상태입니다. 연결이 복구되면 자동으로 다시 동기화합니다.";
      banner.classList.remove("hidden");
    } else {
      syncWithBackend().then((ok) => {
        if (ok) {
          banner.classList.add("hidden");
          showToast("네트워크가 복구되어 실시간 동기화되었습니다.");
        }
      });
    }
  }
  window.addEventListener("offline", () => updateNetworkBanner(false));
  window.addEventListener("online", () => updateNetworkBanner(true));
  $("btnReconnect")?.addEventListener("click", async () => {
    const ok = await syncWithBackend();
    showToast(ok ? "백엔드에 다시 연결되었습니다!" : "아직 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  });

  function setTgNotifStatusMsg(msg) {
    const el = $("tgNotifStatusMsg");
    if (el) {
      el.textContent = msg;
      el.classList.remove("hidden");
    }
    showToast(msg);
  }

  // M4-04: Telegram Push Notification test, briefing & D1 schedule handlers
  $("btnTgTestNotif")?.addEventListener("click", async () => {
    if (!state.liveConnected) {
      setTgNotifStatusMsg("오프라인 데모 모드입니다. 운영 연결 상태에서 텔레그램 발송이 작동합니다.");
      return;
    }
    const res = await apiFetch("/api/notifications/telegram/test", { method: "POST" });
    if (res.ok) {
      setTgNotifStatusMsg("텔레그램으로 고정 안내 테스트 알림을 발송했습니다! 스마트폰/PC 텔레그램을 확인해 보세요.");
    } else if (res.data?.code === "KILL_SWITCH_ACTIVE") {
      setTgNotifStatusMsg("긴급 차단 스위치(EMERGENCY_KILL_SWITCH=true)가 활성화되어 발송이 차단되었습니다.");
    } else if (res.data?.code === "TELEGRAM_SEND_BLOCKED") {
      setTgNotifStatusMsg("텔레그램 발송이 기본 차단(TELEGRAM_SEND_ENABLED=false) 상태입니다.");
    } else if (res.data?.code === "TELEGRAM_NOT_CONFIGURED") {
      setTgNotifStatusMsg("아직 TELEGRAM_BOT_TOKEN / TELEGRAM_OWNER_CHAT_ID 시크릿이 등록되지 않았습니다.");
    } else {
      setTgNotifStatusMsg(`텔레그램 발송 실패 (${res.data?.code || res.status}). 봇 토큰과 채팅 ID를 확인해 주세요.`);
    }
  });

  $("btnTgBriefingNotif")?.addEventListener("click", async () => {
    if (!state.liveConnected) {
      setTgNotifStatusMsg("오프라인 데모 모드입니다. 운영 연결 상태에서 일일 브리핑이 발송됩니다.");
      return;
    }
    const res = await apiFetch("/api/notifications/telegram/briefing", { method: "POST" });
    if (res.ok) {
      setTgNotifStatusMsg("텔레그램으로 브리핑 확인 안내 알림을 발송했습니다!");
    } else if (res.data?.code === "KILL_SWITCH_ACTIVE") {
      setTgNotifStatusMsg("긴급 차단 스위치가 활성화되어 브리핑 발송이 차단되었습니다.");
    } else if (res.data?.code === "TELEGRAM_SEND_BLOCKED") {
      setTgNotifStatusMsg("텔레그램 발송이 기본 차단(TELEGRAM_SEND_ENABLED=false) 상태입니다.");
    } else {
      setTgNotifStatusMsg(`브리핑 발송 실패 (${res.data?.code || res.status})`);
    }
  });

  $("scheduleNotifForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("notifTitleInput").value.trim() || "SONSEO OS 리마인더";
    const delayMin = Math.max(1, Number($("notifDelaySelect")?.value || 5));
    const scheduledAt = new Date(Date.now() + delayMin * 60 * 1000).toISOString();

    if (state.liveConnected) {
      const res = await apiFetch("/api/notifications", {
        method: "POST",
        body: JSON.stringify({
          title,
          body: `${delayMin}분 전 예약된 알림입니다.`,
          scheduled_at: scheduledAt,
          channel: "telegram"
        })
      });
      if (res.ok) {
        $("notifTitleInput").value = "";
        await syncWithBackend();
        setTgNotifStatusMsg(`${delayMin}분 뒤 텔레그램 알림을 예약했습니다. (발송 정책 허용 시 자동 발송)`);
      } else {
        setTgNotifStatusMsg(`알림 예약 실패 (${res.data?.code || res.status})`);
      }
      return;
    }
    state.notifications.unshift({
      id: `ntf_local_${Date.now()}`,
      title,
      body: `${delayMin}분 전 예약된 알림입니다.`,
      scheduled_at: scheduledAt,
      status: "scheduled",
      delivery_state: "pending"
    });
    $("notifTitleInput").value = "";
    renderNotifications();
    showToast(`${delayMin}분 뒤 테스트 알림이 예약되었습니다.`);
  });

  // M6-04: Operational D1 Backup JSON Download
  $("btnDownloadBackup")?.addEventListener("click", async () => {
    try {
      if (!state.liveConnected) throw Error();
      const res = await apiFetch("/api/backup/export", { timeoutMs: 30000 });
      const file = res.data;
      if (!res.ok || file?.ok !== true || file.schema_version !== "sonseo-os-backup-v2" ||
          file.storage !== "cloudflare_d1") throw Error();
      const tables16 = [
        "sessions", "messages", "memos", "goals", "recovery_tasks", "recovery_sessions",
        "timer_sessions", "shared_profiles", "context_packages", "notifications", "proactive_prefs",
        "daily_cycles", "daily_core_tasks", "daily_reviews", "proactive_events", "proactive_candidates"
      ];
      const tables18 = [...tables16, "now_state", "now_events"];
      const { data, counts, checksum_sha256 } = file;
      const validSet = (tables) =>
        Object.keys(data).length === tables.length && Object.keys(counts).length === tables.length &&
        tables.every(t => Array.isArray(data[t]) && counts[t] === data[t].length &&
          data[t].every(row => row && typeof row === "object" && !Array.isArray(row)));
      if (!validSet(tables16) && !validSet(tables18)) throw Error();
      const digest = async value => {
        const bytes = new TextEncoder().encode(JSON.stringify(value));
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
      };
      const { envelope_sha256, ...snapshot } = file;
      if (checksum_sha256 !== await digest(data) || envelope_sha256 !== await digest(snapshot)) throw Error();
      const blob = new Blob([JSON.stringify(file)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `sonseo-os-backup-${getTodayKstString()}.json`;
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      showToast("백업 파일을 확인하고 내려받기를 시작했어요");
    } catch {
      showToast("백업 파일을 받지 못했어요. 연결을 확인하고 다시 눌러 주세요");
    }
  });

  $("nowMemoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.selectedEvent) await submitMemo($("nowMemoInput"), state.selectedEvent);
  });

  // Mobile horizontal swipe between tabs with slide transition
  let touchStartX = 0;
  let touchStartY = 0;
  let swipeTracking = false;
  const mainView = $("mainView");
  if (mainView) {
    mainView.addEventListener(
      "touchstart",
      (e) => {
        swipeTracking = false;
        if (e.touches.length !== 1 || state.activeTab === "chat") return;
        const tag = String(e.target?.tagName || "").toUpperCase();
        if (["INPUT", "TEXTAREA", "SELECT", "DIALOG"].includes(tag)) return;
        if ($("nowOverlays").matches("[data-replan],[data-overdue],[data-alarm]")) return;
        if (e.composedPath().some((n) => n.dataset?.noSwipe === "true")) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        swipeTracking = true;
      },
      { passive: true }
    );
    mainView.addEventListener(
      "touchend",
      (e) => {
        if (!swipeTracking || e.changedTouches.length !== 1) return;
        swipeTracking = false;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        const idx = TAB_ORDER.indexOf(state.activeTab);
        if (idx < 0) return;
        if (dx < 0 && idx < TAB_ORDER.length - 1) {
          switchTab(TAB_ORDER[idx + 1], "right");
        } else if (dx > 0 && idx > 0) {
          switchTab(TAB_ORDER[idx - 1], "left");
        }
      },
      { passive: true }
    );
  }
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

/* ==================== M3-08~10 Purpose Memory Views & Recovery Dialogue UI ==================== */
const M3_STATE = {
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

const M3_ACTION_LABELS = {
  tiny_step: "아주 작은 첫 행동",
  reduce_scope: "범위 축소",
  rest: "오늘은 휴식 선택",
  reschedule_candidate: "일정 조정 후보",
  save_checkpoint: "중단 지점 저장",
  none: "미선택"
};

function renderPurposeViewItem(item) {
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

async function loadMemoryPurposeView(viewKey = M3_STATE.purposeView) {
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

async function loadRecoverySessions() {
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

function wireM3PurposeAndRecovery() {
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

/* ==================== Stage 2 Daily Life Cycle UI (S2-M1~M3 + Option A) ==================== */
const S2_STATE = {
  prefs: null,
  prefsRead: false,
  deliveryStatus: null
};

async function loadS2Prefs() {
  const res = await apiFetch("/api/daily/today");
  if (!res.ok || !res.data?.ok) return;
  S2_STATE.prefs = res.data.prefs || null;
  S2_STATE.prefsRead = true;

  if (S2_STATE.prefs) {
    if ($("s2PrefMorning")) $("s2PrefMorning").value = S2_STATE.prefs.morning_time_kst || "06:30";
    if ($("s2PrefEvening")) $("s2PrefEvening").value = S2_STATE.prefs.evening_time_kst || "21:30";
    if ($("s2PrefDndStart")) $("s2PrefDndStart").value = S2_STATE.prefs.dnd_start_kst || "22:30";
    if ($("s2PrefDndEnd")) $("s2PrefDndEnd").value = S2_STATE.prefs.dnd_end_kst || "06:30";
  }
}

async function runS2GoalCheck(saveAsIdea = false) {
  const activity = String($("s2GoalCheckInput")?.value || "").trim();
  if (!activity) return showToast("지금 하는 일이나 관심사를 적어 주세요");
  const res = await apiFetch("/api/daily/goal-check", {
    method: "POST",
    body: JSON.stringify({ current_activity: activity, save_as_idea: saveAsIdea })
  });
  if (!res.ok || !res.data?.ok) return showToast("목표 점검에 실패했습니다.");
  if ($("s2GoalCheckResult")) {
    $("s2GoalCheckResult").textContent = saveAsIdea
      ? `보관했어요. ${res.data.check?.guidance || ""}`
      : res.data.check?.guidance || "";
  }
}

/* --- Feature C: 알림 설정의 '발송 상태' 확인란 --- */
async function loadS2DeliveryStatus() {
  const res = await apiFetch("/api/proactive/delivery-status");
  if (!res.ok || !res.data?.ok) return;
  S2_STATE.deliveryStatus = res.data.delivery_status;
  renderS2DeliveryStatus();
}

function renderS2DeliveryStatus() {
  const ds = S2_STATE.deliveryStatus;
  if (!ds) return;

  if ($("s2DelivNextTime")) {
    const m = ds.next_scheduled?.morning_kst || "-";
    const e = ds.next_scheduled?.evening_kst || "-";
    $("s2DelivNextTime").textContent = `아침 ${m.slice(5, 16)}\n저녁 ${e.slice(5, 16)}`;
  }

  if ($("s2DelivLastSent")) {
    if (!ds.has_records || !ds.last_delivery) {
      $("s2DelivLastSent").textContent = "아직 없음";
    } else {
      const slotKo = ds.last_delivery.event_type === "scheduled_morning"
        ? "아침 알림"
        : ds.last_delivery.event_type === "scheduled_evening"
          ? "저녁 알림"
          : ds.last_delivery.event_type;
      $("s2DelivLastSent").textContent = `${ds.last_delivery.label_ko} · ${ds.last_delivery.ts_kst} (${slotKo})`;
    }
  }

  if ($("s2DelivLastSkipped")) {
    if (!ds.last_skipped) {
      $("s2DelivLastSkipped").textContent = "없음";
    } else {
      $("s2DelivLastSkipped").textContent = `${ds.last_skipped.label_ko} · ${ds.last_skipped.ts_kst}`;
    }
  }

}

async function actS2ScheduledSlot(slot, action) {
  const res = await apiFetch("/api/proactive/schedule-slot/action", {
    method: "POST",
    body: JSON.stringify({ slot, action, snooze_minutes: 30 })
  });
  if (!res.ok || !res.data?.ok) {
    return showToast("알림 상태 변경에 실패했습니다.");
  }
  showToast(`${slot === "morning" ? "아침" : "저녁"} 알림: ${res.data.label_ko}`);
  await loadS2DeliveryStatus();
}

async function saveS2Prefs() {
  // Until the saved times are here, the form holds defaults that would replace them.
  if (state.liveConnected && !S2_STATE.prefsRead) return showToast("저장된 설정을 읽는 중이에요. 잠시 뒤 다시 눌러 주세요");
  const res = await apiFetch("/api/proactive/prefs", {
    method: "PATCH",
    body: JSON.stringify({
      morning_time_kst: $("s2PrefMorning")?.value || "06:30",
      evening_time_kst: $("s2PrefEvening")?.value || "21:30",
      dnd_start_kst: $("s2PrefDndStart")?.value || "22:30",
      dnd_end_kst: $("s2PrefDndEnd")?.value || "06:30"
    })
  });
  if (!res.ok || !res.data?.ok) return showToast("설정 저장에 실패했습니다.");
  S2_STATE.prefs = res.data.prefs;
  switchTab("status");
  showToast("저장했어요");
}

function wireS2DailyLifecycle() {
  $("notifyPrefs").addEventListener("submit", (e) => {
    e.preventDefault();
    saveS2Prefs();
  });
  $("btnS2GoalCheck")?.addEventListener("click", () => runS2GoalCheck(false));
  $("btnS2GoalSaveIdea")?.addEventListener("click", () => runS2GoalCheck(true));

  $("btnS2RefreshDelivery")?.addEventListener("click", loadS2DeliveryStatus);
  $("btnS2SnoozeMorningSlot")?.addEventListener("click", () => actS2ScheduledSlot("morning", "snooze"));
  $("btnS2DismissMorningSlot")?.addEventListener("click", () => actS2ScheduledSlot("morning", "dismiss"));
  $("btnS2SnoozeEveningSlot")?.addEventListener("click", () => actS2ScheduledSlot("evening", "snooze"));
  $("btnS2DismissEveningSlot")?.addEventListener("click", () => actS2ScheduledSlot("evening", "dismiss"));
}

let nowCard = null;
let calendar = null;
let memoBoard = null;
const tasks = mountTasks(
  $("googleTasksCard"),
  apiFetch,
  () => state.liveConnected,
  () => {},
  info => nowCard?.onTasksComplete(info)
);
nowCard = mountNow({
  cardHost: $("nowFocusCard"),
  overlayHost: $("nowOverlays"),
  tasks,
  api: apiFetch,
  connected: () => state.liveConnected,
  onNavigateChat: () => switchTab("chat", "right"),
  onNavigateToday: () => switchTab("today"),
  onNavigateTasks: () => switchTab("tasks"),
  onNavigateRecovery: () => switchTab("recovery"),
  onNavigateCalendar: () => {
    calendar.aim(calendar.today());
    switchTab("calendar");
  },
  onNavigateMemo: () => {
    switchTab("memo");
    memoBoard.compose();
  },
  suggestAi: () => Boolean(state.suggestAi),
  onOpenWeather: () => {
    $("weatherModal").showModal();
    loadWeather(true);
  },
  onOpenEvent: (evt) => openEventModal(evt),
  onEnergy: applyEnergyMode,
  eventNote: (evt) => {
    const left = (state.subTodosByEvent[evt.id] || []).filter((t) => !t.done).length;
    return `할 일 ${left}개, 메모 ${eventMemos(evt).length}개`;
  },
  demoEvents: () => (demoOn ? state.events : []),
  onFiveEnd: ({ title, outcome, reason }) => recordTimerHistoryOutcome(outcome, reason, title),
  onDayStart: (minutes) => {
    $("dayStartInput").value = $("dayStartValue").textContent = formatHHMMFromMinutes(minutes);
  }
});
calendar = mountCalendar($("calendarCard"), {
  api: apiFetch,
  connected: () => state.liveConnected,
  tasks,
  day: { stats: nowCard.dayStats, task: nowCard.currentTask, garden: nowCard.openGarden },
  energy: () => state.energyMode,
  onOpenEvent: (evt) => openEventModal(evt),
  demoEvents: () => (demoOn ? state.events : []),
  onEventsChanged: () => nowCard.refresh()
});
memoBoard = mountMemos($("memoCard"), {
  api: apiFetch,
  base: () => state.apiBase,
  auth: () => (state.devJwt ? { "cf-access-jwt-assertion": state.devJwt } : {}),
  connected: () => state.liveConnected,
  demo: () => demoOn && !state.liveConnected,
  onChange: (memos) => { state.savedMemos = memos; },
  onRegistered: async () => {
    await tasks.load();
    nowCard.refresh();
  }
});
$("dayStartForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.submitter || e.target.querySelector("button");
  const [h, m] = $("dayStartInput").value.split(":").map(Number);
  button.disabled = true;
  try {
    const result = await nowCard.saveDayStart(h * 60 + m);
    if (result === "saved" || result === "waiting") $("dayStartModal").close();
    showToast({
      saved: "하루 시작 시간을 저장했어요",
      waiting: "이 기기에 적용했어요. 연결되면 저장할게요",
      failed: "저장하지 못했어요. 다시 눌러 주세요",
      unavailable: "지금은 저장할 수 없어요. 연결을 확인한 뒤 다시 눌러 주세요"
    }[result]);
  } finally {
    button.disabled = false;
  }
});
wireEvents();
wireM3PurposeAndRecovery();
wireS2DailyLifecycle();
renderApprovals();
renderChat();
renderRecovery();
renderTimerHistory();
renderM5PkgHistory();
renderNotifications();
updateTelegramNotifBadge();
renderMemoryTab();
renderStatus(null);
loadWeather();
// Opening the page again also renews a login that has run out.
$("bootRetry").addEventListener("click", (e) => {
  if (navigator.onLine === false) e.preventDefault();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && booting() && "failed" in $("boot").dataset) syncWithBackend();
});
syncWithBackend();
}
