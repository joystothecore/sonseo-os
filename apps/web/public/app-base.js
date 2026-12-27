// What every part of the app shares: its state, requests to the server, short messages and dates.
const DEFAULT_API_BASE =
  typeof window !== "undefined" && window.location.hostname.endsWith(".pages.dev")
    ? ""
    : "http://127.0.0.1:8787";

const KST_OFFSET_MS = 9 * 3600 * 1000;

export function getTodayKstString() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export const MEMORY_CATEGORIES_META = [
  { id: "project_dev", label: "프로젝트 · 개발", desc: "진행 중인 개발·기술 스택" },
  { id: "profile_preference", label: "성향 · 취향", desc: "선호·생활 스타일·습관" },
  { id: "work_study_goal", label: "업무 · 학습 · 목표", desc: "업무 계획·장기 목표" },
  { id: "health_medication", label: "건강 · 정신건강 · 복용약", desc: "컨디션·복용약·수면·케어" },
  { id: "family_relationship", label: "가족 · 인간관계", desc: "소중한 사람·관계 메모" },
  { id: "finance", label: "재정 (일반)", desc: "예산·생활비·저축 목표" }
];
export const MEMORY_CATEGORY_MAP = Object.fromEntries(MEMORY_CATEGORIES_META.map((c) => [c.id, c]));
export const MEMORY_CATEGORY_LABEL_MAP = Object.fromEntries(MEMORY_CATEGORIES_META.map((c) => [c.id, c.label]));

export const state = {
  apiBase: DEFAULT_API_BASE,
  devJwt: "", // Memory-only (never persisted)
  energyMode: "normal", // "normal" | "low" | "rest"
  liveConnected: false,
  hadLiveConnection: false,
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

export function $(id) {
  return document.getElementById(id);
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function showToast(msg) {
  const el = $("toast");
  // An open window covers the page, so the message goes inside it.
  const host = [...document.querySelectorAll("dialog.modal[open]")].at(-1) ?? document.body;
  if (el.parentElement !== host) host.append(el);
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

// Asked for by index.html before this file arrived. Good for one read while the app opens.
let earlyTasks = window.earlyTasks;
export async function apiFetch(path, opts = {}) {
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

export function formatMemoTimestampKst(iso) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "방금";
  const kst = new Date(ms + KST_OFFSET_MS).toISOString();
  return `${kst.slice(0, 10)} ${kst.slice(11, 16)}`;
}

// One answer that fails or comes late must not take the rest of the screen with it.
export const readOr = (path) => apiFetch(path).catch(() => ({ ok: false, status: 0, data: {} }));

// The four screens with a file of their own. They are made once the app has started.
export const boards = { tasks: null, nowCard: null, calendar: null, memoBoard: null };
