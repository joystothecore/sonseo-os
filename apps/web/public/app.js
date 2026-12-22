/**
 * SONSEO OS — Dust Mist Mobile & PC PWA Client (Figma Design System + M0-05 v2)
 * Same-origin `/api/*` via Cloudflare Pages Functions Service Binding on *.pages.dev,
 * with clean synthetic offline fallback. Memory-only state (never uses browser storage).
 */

const DEFAULT_API_BASE =
  typeof window !== "undefined" && window.location.hostname.endsWith(".pages.dev")
    ? ""
    : "http://127.0.0.1:8787";

const KST_OFFSET_MS = 9 * 3600 * 1000;
const KO_WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function getTodayKstString() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function addDaysKst(ymd, deltaDays) {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return getTodayKstString();
  return new Date(ms + deltaDays * 86400_000).toISOString().slice(0, 10);
}

function addMonthsKst(ymd, deltaMonths) {
  const parts = String(ymd || getTodayKstString()).split("-").map(Number);
  const year = parts[0] || 2026;
  const monthIdx = (parts[1] || 1) - 1 + deltaMonths;
  const day = parts[2] || 1;
  const targetFirst = new Date(Date.UTC(year, monthIdx, 1));
  const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDay);
  return new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth(), clampedDay)).toISOString().slice(0, 10);
}

function getWeekdayKo(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  return KO_WEEKDAYS[d.getUTCDay()] || "";
}

function getWeekRangeKst(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const start = addDaysKst(ymd, offsetToMon);
  const days = [];
  for (let i = 0; i < 7; i += 1) days.push(addDaysKst(start, i));
  return { start, end: days[6], days };
}

function getMonthRangeKst(ymd) {
  const [y, m] = String(ymd || getTodayKstString()).split("-").map(Number);
  const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const lastDateNum = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(lastDateNum).padStart(2, "0")}`;
  const firstDow = new Date(`${first}T00:00:00Z`).getUTCDay();
  const lead = firstDow === 0 ? 6 : firstDow - 1;
  const gridStart = addDaysKst(first, -lead);
  const totalCells = lead + lastDateNum > 35 ? 42 : 35;
  const gridDays = [];
  for (let i = 0; i < totalCells; i += 1) {
    const cur = addDaysKst(gridStart, i);
    gridDays.push({ ymd: cur, inMonth: cur.slice(0, 7) === first.slice(0, 7) });
  }
  return { year: y, month: m, start: first, end: last, gridDays };
}

const ENERGY_COPY = {
  normal: "오늘은 핵심 1개만 끝내도 충분해요",
  low: "저에너지 모드 · 5분 워밍업 1개만 가볍게 해봐요",
  rest: "휴식 모드 · 오늘은 회복이 가장 중요한 일정이에요"
};

const MEMORY_CATEGORIES_META = [
  { id: "project_dev", icon: "💻", label: "프로젝트 · 개발", shortLabel: "프로젝트·개발", desc: "진행 중인 개발·기술 스택" },
  { id: "profile_preference", icon: "✨", label: "성향 · 취향", shortLabel: "성향·취향", desc: "선호·생활 스타일·습관" },
  { id: "work_study_goal", icon: "🎯", label: "업무 · 학습 · 목표", shortLabel: "업무·목표", desc: "업무 계획·장기 목표" },
  { id: "health_medication", icon: "💊", label: "건강 · 정신건강 · 복용약", shortLabel: "건강·정신건강·약", desc: "컨디션·복용약·수면·케어" },
  { id: "family_relationship", icon: "🤝", label: "가족 · 인간관계", shortLabel: "가족·인간관계", desc: "소중한 사람·관계 메모" },
  { id: "finance", icon: "💰", label: "재정 (일반)", shortLabel: "재정(일반)", desc: "예산·생활비·저축 목표" }
];
const MEMORY_CATEGORY_MAP = Object.fromEntries(MEMORY_CATEGORIES_META.map((c) => [c.id, c]));
const MEMORY_CATEGORY_LABEL_MAP = Object.fromEntries(MEMORY_CATEGORIES_META.map((c) => [c.id, c.label]));

const state = {
  apiBase: DEFAULT_API_BASE,
  devJwt: "", // Memory-only (never persisted)
  theme: "light", // "light" (Dust Mist) | "dark" (Purple Dark)
  energyMode: "normal", // "normal" | "low" | "rest"
  liveConnected: false,
  sessionId: null,
  activeTab: "today",
  calendarView: "day", // "day" | "week" | "month"
  selectedDateKst: getTodayKstString(),
  scheduleEvents: [],
  scheduleError: null,
  scheduleLoading: false,
  googleTasks: [],
  googleTasksError: null,
  googleTasksFilter: "all",
  editingTask: null,
  selectedEvent: null,
  nowActiveEventId: null,
  memosByEvent: {},
  savedMemos: [],
  memoArchiveFilter: "",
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
      time: "지금",
      content: "안녕하세요! AI 호출 없이도 일정·할 일·메모·기억 검색이 즉시 작동합니다. (/브리핑, /메모, 내일 오후 3시 치과 예약 등)"
    }
  ],
  timerHandle: null,
  timerRemainingSec: 300,
  lastTimerDurationSec: 300,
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
  aiDailyLimit: 100,
  aiDefaultProvider: "openai_api",
  aiChatEnabled: true,
  aiUseAllLifeMemories: true,
  aiUserToggled: false,
  aiSending: false,
  aiUsageSnapshot: null,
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
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

function applyTheme(nextTheme) {
  const mode = nextTheme === "dark" ? "dark" : "light";
  state.theme = mode;
  document.documentElement.setAttribute("data-theme", mode);
  const meta = $("metaThemeColor");
  if (meta) meta.setAttribute("content", mode === "dark" ? "#211c2d" : "#e2e3e9");

  document.querySelectorAll("[data-theme-choice]").forEach((tile) => {
    const isAct = tile.dataset.themeChoice === mode;
    tile.classList.toggle("active", isAct);
  });

  const sideName = $("sidebarThemeName");
  if (sideName) {
    sideName.textContent = mode === "dark" ? "🌙 Purple Dark (Active)" : "☀️ Dust Mist Light (Active)";
  }
}

function applyEnergyMode(mode) {
  state.energyMode = mode;
  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.energy === mode);
  });
  if (!state.liveConnected) {
    $("heroHeadline").textContent = ENERGY_COPY[mode] || ENERGY_COPY.normal;
  }
}

async function apiFetch(path, opts = {}) {
  const { timeoutMs = 8000, ...fetchOpts } = opts;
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

const TAB_ORDER = ["today", "chat", "recovery", "memory", "status"];
const HOUR_HEIGHT_PX = 56;

function switchTab(tabName, direction = null) {
  const prevIdx = TAB_ORDER.indexOf(state.activeTab);
  const nextIdx = TAB_ORDER.indexOf(tabName);
  const slideDir = direction || (nextIdx > prevIdx ? "right" : nextIdx < prevIdx ? "left" : null);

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
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  $("chatForm").classList.toggle("hidden", tabName !== "chat");
}

function parseHHMMToMinutes(hhmm, fallback = 540) {
  const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  return Math.min(1440, Math.max(0, Number(m[1]) * 60 + Number(m[2])));
}

function getCurrentKstMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function formatHHMMFromMinutes(totalMin) {
  const clamped = Math.max(0, Math.min(1439, Math.floor(totalMin)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function categoryBadgeLabel(cat, isFocus) {
  if (cat === "task") return "☑ TASK";
  if (isFocus || cat === "focus") return "FOCUS";
  if (cat === "work") return "DEV";
  if (cat === "health") return "REST";
  if (cat === "life") return "LIFE";
  return "PLAN";
}

function getScheduledTaskEventsForDate(ymd) {
  const today = getTodayKstString();
  const out = [];
  for (const t of state.googleTasks || []) {
    if (!t || t.status === "completed" || !t.dueTime) continue;
    const due = !t.dueDate || t.dueDate === "today" || t.dueDate === "unscheduled" ? today : String(t.dueDate).slice(0, 10);
    if (due !== ymd) continue;
    const startMin = parseHHMMToMinutes(t.dueTime, 540);
    const endMin = Math.min(1439, startMin + 30);
    out.push({
      id: `gtask_${t.id}`,
      taskId: t.id,
      isTask: true,
      dateKst: ymd,
      start: t.dueTime,
      end: formatHHMMFromMinutes(endMin),
      summary: t.title,
      category: "task",
      isAllDay: false,
      isFocus: false,
      location: null,
      rawTask: t
    });
  }
  return out;
}

function getEventsForDate(ymd) {
  const today = getTodayKstString();
  const source = state.liveConnected ? state.scheduleEvents : state.events;
  const calItems = source.filter((e) => {
    const d = !e.dateKst || e.dateKst === "today" ? today : String(e.dateKst).slice(0, 10);
    return d === ymd;
  });
  const taskItems = getScheduledTaskEventsForDate(ymd);
  return [...calItems, ...taskItems].sort((a, b) => parseHHMMToMinutes(a.start, 0) - parseHHMMToMinutes(b.start, 0));
}

function getCurrentCalendarPeriod() {
  const sel = state.selectedDateKst || getTodayKstString();
  if (state.calendarView === "week") {
    const w = getWeekRangeKst(sel);
    return {
      start: w.start,
      end: w.end,
      label: `${w.start.slice(5)} (${getWeekdayKo(w.start)}) ~ ${w.end.slice(5)} (${getWeekdayKo(w.end)})`,
      title: "주간 일정",
      week: w
    };
  }
  if (state.calendarView === "month") {
    const mo = getMonthRangeKst(sel);
    return {
      start: mo.start,
      end: mo.end,
      label: `${mo.year}년 ${mo.month}월`,
      title: "월간 캘린더",
      month: mo
    };
  }
  const isToday = sel === getTodayKstString();
  return {
    start: sel,
    end: sel,
    label: `${sel} (${getWeekdayKo(sel)})${isToday ? " · 오늘" : ""}`,
    title: isToday ? "오늘의 24시간 타임테이블" : "일간 24시간 타임테이블"
  };
}

function updateCalendarChrome(period) {
  const titleEl = $("scheduleSectionTitle");
  if (titleEl) titleEl.textContent = period.title;
  const labelEl = $("calPeriodLabel");
  if (labelEl) labelEl.textContent = period.label;

  document.querySelectorAll("#calendarViewToggle [data-cal-view]").forEach((btn) => {
    const active = btn.dataset.calView === state.calendarView;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });

  $("btnScrollNow")?.classList.toggle("hidden", state.calendarView !== "day");
  $("timetableScroll")?.classList.toggle("hidden", state.calendarView !== "day");
  $("weekCalendarView")?.classList.toggle("hidden", state.calendarView !== "week");
  $("monthCalendarView")?.classList.toggle("hidden", state.calendarView !== "month");

  const noteEl = $("calendarStatusNote");
  if (noteEl) {
    if (state.scheduleLoading) {
      noteEl.textContent = `${period.label} 일정을 불러오는 중...`;
      noteEl.className = "cal-status-note";
    } else if (state.scheduleError) {
      noteEl.textContent = `구글 캘린더 연결 점검 필요 (${state.scheduleError}). Google OAuth 토큰 만료 또는 Calendar API 권한을 확인해 주세요.`;
      noteEl.className = "cal-status-note warn";
    } else if (state.liveConnected) {
      const count =
        state.calendarView === "day"
          ? getEventsForDate(state.selectedDateKst).length
          : state.scheduleEvents.length;
      if (count === 0) {
        noteEl.textContent = `${period.label} 등록된 구글 일정이 없습니다.`;
        noteEl.className = "cal-status-note";
      } else {
        noteEl.className = "cal-status-note hidden";
      }
    } else {
      noteEl.className = "cal-status-note hidden";
    }
  }
}

async function loadScheduleForCurrentView() {
  const period = getCurrentCalendarPeriod();
  if (!state.liveConnected) {
    state.scheduleError = null;
    state.scheduleLoading = false;
    renderCalendarViews();
    return;
  }

  state.scheduleLoading = true;
  updateCalendarChrome(period);
  try {
    const res = await apiFetch(
      `/api/schedule?start=${encodeURIComponent(period.start)}&end=${encodeURIComponent(period.end)}`
    );
    if (res.ok) {
      state.scheduleEvents = Array.isArray(res.data?.events) ? res.data.events : [];
      state.scheduleError = res.data?.degraded ? res.data?.error_code || "GOOGLE_CALENDAR_UNAVAILABLE" : null;
      if (state.calendarView === "day" && state.selectedDateKst === getTodayKstString()) {
        state.events = state.scheduleEvents;
      }
    } else {
      state.scheduleError = res.data?.code || `HTTP_${res.status}`;
    }
  } catch (err) {
    state.scheduleError = err?.message || "SCHEDULE_FETCH_FAILED";
  } finally {
    state.scheduleLoading = false;
  }
  renderCalendarViews();
}

function renderWeekView(period) {
  const wrap = $("weekCalendarView");
  if (!wrap || !period.week) return;
  const today = getTodayKstString();
  wrap.innerHTML = "";
  for (const ymd of period.week.days) {
    const dayEvents = getEventsForDate(ymd);
    const card = document.createElement("div");
    card.className = `week-day-card${ymd === today ? " is-today" : ""}${ymd === state.selectedDateKst ? " is-selected" : ""}`;

    const headBtn = document.createElement("button");
    headBtn.type = "button";
    headBtn.className = "week-day-head";
    headBtn.innerHTML = `<span>${escapeHtml(ymd.slice(5))} (${escapeHtml(getWeekdayKo(ymd))})${ymd === today ? " · 오늘" : ""}</span><span class="pill">${dayEvents.length}건</span>`;
    headBtn.addEventListener("click", () => {
      state.selectedDateKst = ymd;
      state.calendarView = "day";
      loadScheduleForCurrentView();
    });
    card.appendChild(headBtn);

    const list = document.createElement("div");
    list.className = "week-day-events";
    if (dayEvents.length === 0) {
      list.innerHTML = `<div class="week-empty-note">일정 없음</div>`;
    } else {
      for (const evt of dayEvents) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `week-evt-chip${evt.isTask ? " is-task" : ""}`;
        const timeText = evt.isTask ? `☑ ${evt.start}` : evt.isAllDay ? "종일" : `${evt.start}-${evt.end}`;
        chip.innerHTML = `<span class="week-evt-time">${escapeHtml(timeText)}</span><strong>${escapeHtml(evt.summary)}</strong>`;
        chip.addEventListener("click", () => handleTimetableItemClick(evt));
        list.appendChild(chip);
      }
    }
    card.appendChild(list);
    wrap.appendChild(card);
  }
}

function renderMonthView(period) {
  const grid = $("monthGrid");
  const detail = $("monthDayDetail");
  if (!grid || !detail || !period.month) return;
  const today = getTodayKstString();
  grid.innerHTML = "";

  for (const cellInfo of period.month.gridDays) {
    const dayEvents = getEventsForDate(cellInfo.ymd);
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = `month-cell${cellInfo.inMonth ? "" : " other-month"}${cellInfo.ymd === today ? " is-today" : ""}${cellInfo.ymd === state.selectedDateKst ? " is-selected" : ""}`;

    const previewHtml = dayEvents
      .slice(0, 2)
      .map((e) => `<div class="month-evt-pill${e.isTask ? " is-task" : ""}">${e.isTask ? "☑ " : ""}${escapeHtml(e.summary)}</div>`)
      .join("");
    const moreHtml = dayEvents.length > 2 ? `<span class="month-evt-more">+${dayEvents.length - 2}건</span>` : "";

    cell.innerHTML = `
      <span class="month-day-num">${Number(cellInfo.ymd.slice(8, 10))}</span>
      ${previewHtml}
      ${moreHtml}
    `;
    cell.addEventListener("click", () => {
      state.selectedDateKst = cellInfo.ymd;
      if (!cellInfo.inMonth) {
        loadScheduleForCurrentView();
      } else {
        renderCalendarViews();
      }
    });
    grid.appendChild(cell);
  }

  const selEvents = getEventsForDate(state.selectedDateKst);
  detail.innerHTML = "";
  const head = document.createElement("div");
  head.className = "month-detail-head";
  head.innerHTML = `<strong>${escapeHtml(state.selectedDateKst)} (${escapeHtml(getWeekdayKo(state.selectedDateKst))}) · ${selEvents.length}건</strong>`;
  const openDayBtn = document.createElement("button");
  openDayBtn.type = "button";
  openDayBtn.className = "btn outline sm";
  openDayBtn.textContent = "일간 타임테이블로 보기";
  openDayBtn.addEventListener("click", () => {
    state.calendarView = "day";
    loadScheduleForCurrentView();
  });
  head.appendChild(openDayBtn);
  detail.appendChild(head);

  if (selEvents.length === 0) {
    const empty = document.createElement("div");
    empty.className = "week-empty-note";
    empty.textContent = "선택한 날짜에 등록된 일정이 없습니다.";
    detail.appendChild(empty);
  } else {
    for (const evt of selEvents) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `week-evt-chip${evt.isTask ? " is-task" : ""}`;
      const timeText = evt.isTask ? `☑ ${evt.start} (태스크)` : evt.isAllDay ? "종일" : `${evt.start} ~ ${evt.end}`;
      chip.innerHTML = `<span class="week-evt-time">${escapeHtml(timeText)}${evt.location ? ` · 📍 ${escapeHtml(evt.location)}` : ""}</span><strong>${escapeHtml(evt.summary)}</strong>`;
      chip.addEventListener("click", () => handleTimetableItemClick(evt));
      detail.appendChild(chip);
    }
  }
}

function renderCalendarViews() {
  const period = getCurrentCalendarPeriod();
  updateCalendarChrome(period);
  if (state.calendarView === "week") {
    renderWeekView(period);
  } else if (state.calendarView === "month") {
    renderMonthView(period);
  } else {
    renderTimetable();
  }
}

function findNowActiveEvent(nowMin) {
  const todayEvents = getEventsForDate(getTodayKstString()).filter((e) => !e.isTask);
  for (const evt of todayEvents) {
    const s = parseHHMMToMinutes(evt.start, 0);
    const e = Math.max(s + 30, parseHHMMToMinutes(evt.end, s + 60));
    if (nowMin >= s && nowMin < e) return evt;
  }
  return null;
}

function scrollTimetableToNow(smooth = true) {
  const scroller = $("timetableScroll");
  if (!scroller) return;
  const nowMin = getCurrentKstMinutes();
  const targetTop = Math.max(0, (nowMin / 60) * HOUR_HEIGHT_PX - 130);
  scroller.scrollTo({ top: targetTop, behavior: smooth ? "smooth" : "auto" });
}

function renderTimetable() {
  const container = $("timetableList");
  container.innerHTML = "";

  const nowMin = getCurrentKstMinutes();
  const isToday = state.selectedDateKst === getTodayKstString();
  const activeEvt = findNowActiveEvent(nowMin);
  state.nowActiveEventId = activeEvt?.id || null;
  const dayEvents = getEventsForDate(state.selectedDateKst);

  // 1. Render all 24 hours (00:00 ~ 23:00)
  for (let h = 0; h < 24; h += 1) {
    const row = document.createElement("div");
    row.className = "hour-row";
    row.style.top = `${h * HOUR_HEIGHT_PX}px`;
    const hh = String(h).padStart(2, "0");
    row.innerHTML = `<span class="hour-label">${hh}:00</span><div class="hour-line"></div>`;
    container.appendChild(row);
  }

  // 2. Render current time indicator line (only on today)
  if (isToday) {
    const nowLine = document.createElement("div");
    nowLine.id = "nowTimeLine";
    nowLine.className = "now-time-line";
    nowLine.style.top = `${(nowMin / 60) * HOUR_HEIGHT_PX}px`;
    nowLine.innerHTML = `
      <span class="now-time-tag">${formatHHMMFromMinutes(nowMin)}</span>
      <span class="now-time-dot" aria-hidden="true"></span>
      <span class="now-time-bar" aria-hidden="true"></span>
    `;
    container.appendChild(nowLine);
  }

function layoutOverlappingEvents(events) {
  const prepared = events.map((evt) => {
    const startMin = parseHHMMToMinutes(evt.start, 540);
    const endMin = Math.max(startMin + 30, parseHHMMToMinutes(evt.end, startMin + 60));
    return { evt, startMin, endMin, col: 0, colCount: 1 };
  });
  prepared.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  let cluster = [];
  let clusterEnd = -1;

  const finalizeCluster = () => {
    if (cluster.length === 0) return;
    const colEnds = [];
    for (const item of cluster) {
      let assigned = -1;
      for (let c = 0; c < colEnds.length; c += 1) {
        if (colEnds[c] <= item.startMin) {
          assigned = c;
          break;
        }
      }
      if (assigned === -1) {
        assigned = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[assigned] = item.endMin;
      }
      item.col = assigned;
    }
    const totalCols = Math.max(1, colEnds.length);
    for (const item of cluster) {
      item.colCount = totalCols;
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of prepared) {
    if (cluster.length > 0 && item.startMin >= clusterEnd) {
      finalizeCluster();
    }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  finalizeCluster();
  return prepared;
}

  // 3. Render positioned event blocks (side-by-side parallel layout for overlapping events/tasks)
  const laidOut = layoutOverlappingEvents(dayEvents);
  for (const { evt, startMin, endMin, col, colCount } of laidOut) {
    const topPx = (startMin / 60) * HOUR_HEIGHT_PX;
    const heightPx = Math.max(48, ((endMin - startMin) / 60) * HOUR_HEIGHT_PX - 4);
    const isNow = isToday && activeEvt && activeEvt.id === evt.id;

    const btn = document.createElement(evt.isTask ? "div" : "button");
    if (evt.isTask) {
      btn.setAttribute("role", "button");
      btn.tabIndex = 0;
    } else {
      btn.type = "button";
    }
    btn.className = `tl-event cat-${evt.category || "general"}${colCount >= 3 ? " is-compact" : ""}${isNow ? " now-glow" : evt.isFocus ? " focus-glow" : ""}`;
    btn.style.top = `${topPx}px`;
    btn.style.height = `${heightPx}px`;
    if (colCount > 1) {
      const gapPx = 5;
      btn.style.left = `calc(52px + (100% - 58px) * ${col} / ${colCount} + ${col > 0 ? gapPx : 0}px)`;
      btn.style.width = `calc((100% - 58px) / ${colCount} - ${col > 0 ? gapPx : 0}px)`;
      btn.style.right = "auto";
    }

    const todos = state.subTodosByEvent[evt.id] || [];
    const metaParts = [evt.isAllDay ? "종일" : `${evt.start}-${evt.end}`];
    if (evt.location) metaParts.push(`🚌 ${evt.location}`);
    if (todos.length > 0) metaParts.push(`태스크 ${todos.filter((t) => t.done).length}/${todos.length}`);

    const catText = categoryBadgeLabel(evt.category, evt.isFocus);
    btn.innerHTML = `
      <span class="slot-bar" aria-hidden="true"></span>
      <div class="tl-event-body">
        <div class="tl-event-head">
          ${isNow ? `<span class="cat-badge now">NOW</span>` : `<span class="cat-badge">${escapeHtml(catText)}</span>`}
          ${!isNow && evt.isFocus ? `<span class="cat-badge focus">FOCUS GLOW</span>` : ""}
          <span class="tl-event-title">${escapeHtml(evt.summary)}</span>
        </div>
        <div class="tl-event-meta">${escapeHtml(metaParts.join(" · "))}</div>
      </div>
      ${evt.isTask ? `<button class="tl-task-done-btn" type="button" title="바로 완료 처리" aria-label="태스크 완료">✓</button>` : ""}
    `;
    if (evt.isTask) {
      btn.querySelector(".tl-task-done-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        completeGoogleTask(evt.rawTask, { skipConfirm: true });
      });
      btn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleTimetableItemClick(evt);
        }
      });
    }
    btn.addEventListener("click", () => handleTimetableItemClick(evt));
    container.appendChild(btn);
  }

  renderNowPanel(activeEvt, nowMin);
}

function renderNowPanel(activeEvt, nowMin) {
  const titleEl = $("nowPanelTitle");
  const metaEl = $("nowPanelMeta");
  const bodyEl = $("nowPanelBody");
  const emptyEl = $("nowEmptyAction");
  const detailBtn = $("btnNowOpenDetail");

  if (!activeEvt) {
    titleEl.textContent = `현재 시각(${formatHHMMFromMinutes(nowMin)}) 진행 중인 일정 없음`;
    metaEl.textContent = "현재 시간에 일정이 있으면 밝은 보라색 글로우와 함께 이곳에 하위 태스크·메모 칸이 자동으로 열립니다.";
    bodyEl.classList.add("hidden");
    detailBtn.classList.add("hidden");
    emptyEl.classList.remove("hidden");
    return;
  }

  titleEl.textContent = activeEvt.summary;
  metaEl.textContent = `${activeEvt.start} ~ ${activeEvt.end}${activeEvt.location ? ` · 📍 ${activeEvt.location}` : ""} · 진행 중`;
  bodyEl.classList.remove("hidden");
  detailBtn.classList.remove("hidden");
  emptyEl.classList.add("hidden");

  // Sub-tasks for NOW event
  const todos = (state.subTodosByEvent[activeEvt.id] ||= []);
  $("nowTodoCount").textContent = `${todos.length}/5`;
  const todoBox = $("nowTodoList");
  todoBox.innerHTML = "";
  if (todos.length === 0) {
    todoBox.innerHTML = `<div class="item-row">하위 태스크가 없습니다. 아래에서 추가해 보세요.</div>`;
  } else {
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
        renderTimetable();
      });
      row.querySelector("button").addEventListener("click", () => {
        todos.splice(idx, 1);
        renderTimetable();
      });
      todoBox.appendChild(row);
    });
  }

  // Memos for NOW event (combine local + persisted D1 schedule memos)
  const prefix = `[${activeEvt.summary}] `;
  const persistedForEvt = (state.savedMemos || [])
    .filter((m) => String(m.content || "").startsWith(prefix))
    .map((m) => ({
      text: String(m.content).slice(prefix.length),
      at: m.created_at ? new Date(m.created_at).toTimeString().slice(0, 5) : ""
    }));
  const localForEvt = state.memosByEvent[activeEvt.id] || [];
  const seenMemoText = new Set();
  const memos = [...localForEvt, ...persistedForEvt].filter((item) => {
    const key = `${item.text}::${item.at}`;
    if (seenMemoText.has(key)) return false;
    seenMemoText.add(key);
    return true;
  });
  const memoBox = $("nowMemoList");
  memoBox.innerHTML = "";
  for (const m of memos) {
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `<span>${escapeHtml(m.text)}</span><span class="micro-label">${escapeHtml(m.at)}</span>`;
    memoBox.appendChild(row);
  }
}

function renderApprovals() {
  const list = $("approvalList");
  $("approvalCount").textContent = `${state.approvals.length}건`;
  list.innerHTML = "";
  if (state.approvals.length === 0) {
    list.innerHTML = `<div class="item-row">승인 대기 중인 요청이 없습니다.</div>`;
    return;
  }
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
    return;
  }
  const res = await apiFetch(`/api/approvals/${approvalId}/${verb}`, { method: "POST" });
  if (res.ok) {
    showToast(verb === "approve" ? "승인 반영 완료!" : "요청이 취소되었습니다.");
    await syncWithBackend();
  } else {
    showToast(`처리 실패: ${res.data?.code || res.status}`);
  }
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
      renderTimetable();
    });
    row.querySelector("button").addEventListener("click", () => {
      todos.splice(idx, 1);
      renderSubTodos();
      renderTimetable();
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
    const meta = document.createElement("div");
    meta.className = "bubble-meta";
    meta.textContent = m.role === "user" ? `ME · ${m.time || "지금"}` : `SONSEO OS · ${m.time || "지금"}`;
    const body = document.createElement("div");
    body.textContent = m.content;
    div.appendChild(meta);
    div.appendChild(body);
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
    state.savedMemos.unshift({ id: `memo_demo_${Date.now()}`, kind: "memo", content, created_at: new Date().toISOString() });
    input.value = "";
    if (event) renderTimetable();
    else renderMemoArchiveModal();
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
  showToast(event ? "현재 일정 메모를 저장했습니다. (📝 메모함에서 모아볼 수 있어요)" : "메모가 저장되었습니다.");
  if (!(await loadSavedMemos())) showToast("메모는 저장됐지만 목록을 새로 불러오지 못했습니다.");
}

async function loadSavedMemos() {
  if (!state.liveConnected) {
    renderMemoArchiveModal();
    return true;
  }
  const res = await apiFetch("/api/memos").catch(() => null);
  if (!res?.ok || !Array.isArray(res.data?.items)) return false;
  state.savedMemos = res.data.items;
  renderTimetable();
  if ($("memoArchiveModal")?.open) renderMemoArchiveModal();
  return true;
}

function renderMemoArchiveModal() {
  const listEl = $("memoArchiveList");
  if (!listEl) return;
  const q = String(state.memoArchiveFilter || "").trim().toLowerCase();
  const filtered = (state.savedMemos || []).filter((m) => {
    if (!q) return true;
    const hay = `${m.content || ""} ${(m.tags || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
  if ($("memoArchiveCount")) {
    $("memoArchiveCount").textContent = `${filtered.length}건`;
  }
  listEl.innerHTML = "";
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="item-row">${q ? `"${escapeHtml(state.memoArchiveFilter)}"와 일치하는 메모가 없습니다.` : "저장된 메모가 아직 없습니다. 위 입력창이나 현재 일정 메모에서 기록해 보세요."}</div>`;
    return;
  }
  for (const m of filtered) {
    const raw = String(m.content || "");
    const match = raw.match(/^\[([^\]]+)\]\s*(.+)$/);
    const badge = match ? match[1] : m.kind === "idea" ? "아이디어" : "빠른 메모";
    const body = match ? match[2] : raw;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="mem-card-top">
        <div class="micro-label">${escapeHtml(badge)}</div>
        <span class="slot-meta">${escapeHtml(formatMemoTimestampKst(m.created_at))}</span>
      </div>
      <strong>${escapeHtml(body)}</strong>
    `;
    listEl.appendChild(card);
  }
}

async function openMemoArchiveModal() {
  state.memoArchiveFilter = "";
  if ($("memoArchiveFilter")) $("memoArchiveFilter").value = "";
  renderMemoArchiveModal();
  const dlg = $("memoArchiveModal");
  if (dlg && !dlg.open) dlg.showModal();
  if (!(await loadSavedMemos())) showToast("메모 목록을 새로 불러오지 못했습니다.");
}

function renderChatAiControls(usageSnapshot = null) {
  const toggleEl = $("toggleAiChat");
  const modelSel = $("chatAiModelSelect");
  const memEl = $("toggleAiLifeMemories");
  const pill = $("chatAiStatusPill");
  if (toggleEl) toggleEl.checked = Boolean(state.aiChatEnabled);
  if (modelSel) {
    modelSel.value = state.aiDefaultProvider || "openai_api";
    modelSel.disabled = !state.aiChatEnabled;
    const gemOpt = modelSel.querySelector('option[value="gemini_paid_api"]');
    if (gemOpt) {
      gemOpt.textContent = state.geminiPaidAvailable
        ? "Gemini 2.5 Flash (유료)"
        : "Gemini (서비스 준비 중)";
    }
  }
  if (memEl) {
    memEl.checked = Boolean(state.aiUseAllLifeMemories);
    memEl.disabled = !state.aiChatEnabled;
  }
  if (!pill) return;
  if (!state.liveConnected) {
    pill.textContent = "오프라인 · ₩0";
    pill.className = "pill";
    return;
  }
  if (!state.aiServerAvailable) {
    pill.textContent = "서버 AI 잠금 · ₩0";
    pill.className = "pill";
    return;
  }
  if (!state.aiChatEnabled) {
    pill.textContent = "₩0 규칙 모드";
    pill.className = "pill";
    return;
  }
  const snap = usageSnapshot || state.aiUsageSnapshot;
  const used = Number(snap?.used ?? snap?.dailyCalls);
  const limit = Number(snap?.limit ?? snap?.dailyLimit ?? state.aiDailyLimit ?? 100);
  if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) {
    pill.textContent = `AI ON · 오늘 ${used}/${limit}회`;
  } else {
    pill.textContent = `AI ON · 월 $2 / 일 ${state.aiDailyLimit || 100}회`;
  }
  pill.className = "pill ok";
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
  const nowStr = new Date().toTimeString().slice(0, 5);
  state.chatHistory.push({ role: "user", time: nowStr, content: message });
  renderChat();

  if (state.liveConnected) {
    const wakeProvider = detectClientWakeProvider(message);
    const useAi = Boolean((state.aiChatEnabled || wakeProvider) && state.aiServerAvailable);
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
        time: nowStr,
        content: `✨ ${targetName}가 기억을 참고해 답변을 작성하고 있습니다...`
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
        const modelLabel =
          res.data?.ai_provider === "gemini_paid_api"
            ? "Gemini"
            : res.data?.ai_provider === "openai_api"
              ? "GPT"
              : "";
        state.chatHistory.push({
          role: "assistant",
          time: modelLabel ? `${nowStr} · ${modelLabel}` : nowStr,
          content: res.data.reply
        });
        renderChat();
        if (res.data?.data?.usage) {
          state.aiUsageSnapshot = res.data.data.usage;
          renderChatAiControls(state.aiUsageSnapshot);
        }
        await syncWithBackend();
        return;
      }
      state.chatHistory.push({
        role: "assistant",
        time: nowStr,
        content: `[요청 오류 · ${res.data?.code || res.status}] 메시지를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.`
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
        time: nowStr,
        content: "[응답 시간 초과] AI 응답이 지연되었습니다. 잠시 후 다시 시도하거나 상단 AI 스위치를 꺼서 ₩0 모드로 바로 사용할 수 있습니다."
      });
      renderChat();
      return;
    } finally {
      state.aiSending = false;
    }
  }
  state.chatHistory.push({
    role: "assistant",
    time: nowStr,
    content: `[오프라인 ₩0 응답] "${message}" 입력을 기록했습니다. 백엔드와 연결되면 D1에 실시간 저장됩니다.`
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

function updateTimerDisplays() {
  const txt = formatSec(Math.max(0, state.timerRemainingSec));
  $("timerDisplay").textContent = txt;
  if ($("dockTimerDisplay")) $("dockTimerDisplay").textContent = txt;
}

function startTimer(seconds) {
  clearInterval(state.timerHandle);
  state.lastTimerDurationSec = seconds;
  state.timerRemainingSec = seconds;
  updateTimerDisplays();
  state.timerHandle = setInterval(() => {
    state.timerRemainingSec -= 1;
    updateTimerDisplays();
    if (state.timerRemainingSec <= 0) {
      clearInterval(state.timerHandle);
      $("abortReasonBox").classList.add("hidden");
      $("recoveryModal").showModal();
    }
  }, 1000);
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
    listEl.innerHTML = `<div class="item-row">아직 타이머 기록이 없습니다. 5분(또는 3초 테스트)을 완료하면 자동으로 누적됩니다.</div>`;
    return;
  }
  const energyLabel = { normal: "일반", low: "저에너지", rest: "휴식" };
  for (const item of state.timerHistory.slice(0, 20)) {
    const row = document.createElement("div");
    row.className = "timer-hist-item";
    const isDone = item.outcome === "completed";
    const timeLabel = item.finished_at ? String(item.finished_at).slice(11, 16) : "방금";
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

async function recordTimerHistoryOutcome(outcome, abortReason = null) {
  const payload = {
    task_title: state.recovery?.title || "5분 첫 행동",
    duration_sec: state.lastTimerDurationSec || 300,
    outcome,
    abort_reason: abortReason,
    energy_mode: state.energyMode || "normal"
  };

  if (state.liveConnected) {
    const res = await apiFetch("/api/timer/history", {
      method: "POST",
      body: JSON.stringify(payload)
    });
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
    $("memoryEditMeta").textContent = `${catLabel} · v${mem.version || 1}${mem.key ? ` · ${mem.key}` : ""}`;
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
  const res = await apiFetch(`/api/memory/list?${params.toString()}`);
  if (res.ok && !res.data?.degraded) {
    state.memories = Array.isArray(res.data.items) ? res.data.items : [];
    state.memoryCategoryCounts = res.data.categories || {};
    state.memoryTotalCount = Number(res.data.total_count ?? state.memories.length);
    state.memorySearched = true;
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
  } else {
    showToast(`기억 불러오기 실패 (${res.data?.code || res.status})`);
  }
}

function createMemoryCardElement(m) {
  const card = document.createElement("div");
  card.className = "card";
  const catLabel = MEMORY_CATEGORY_LABEL_MAP[m.category] || m.category || "기타";
  const badgeText = m.stale ? "재확인 필요" : "확정";
  card.innerHTML = `
    <div class="mem-card-top">
      <div class="micro-label">${escapeHtml(catLabel)} · ${badgeText}</div>
      <div class="mem-card-actions">
        <button class="btn outline sm" data-mem-act="edit" type="button">수정</button>
        <button class="btn outline sm" data-mem-act="revoke" type="button">철회</button>
      </div>
    </div>
    <strong>${escapeHtml(m.value)}</strong>
    <div class="slot-meta">${m.key ? `${escapeHtml(m.key)} · ` : ""}v${escapeHtml(m.version || 1)}</div>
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
      $("memoryCatModalIcon").textContent = "🗂️";
      $("memoryCatModalTitle").textContent = "기타 기억";
      $("memoryCatModalSub").textContent = "분류되지 않은 확정 기억";
      baseItems = state.memories.filter((m) => !knownSet.has(m.category));
    } else {
      const meta = MEMORY_CATEGORY_MAP[modalCtx.categoryId] || { icon: "🗂️", label: modalCtx.categoryId, desc: "" };
      $("memoryCatModalIcon").textContent = meta.icon;
      $("memoryCatModalTitle").textContent = meta.label;
      $("memoryCatModalSub").textContent = meta.desc || "확정된 기억을 직접 열람하고 수정·철회할 수 있습니다.";
      baseItems = state.memories.filter((m) => m.category === modalCtx.categoryId);
    }
  } else {
    const q = modalCtx.query || "";
    $("memoryCatModalIcon").textContent = "🔍";
    $("memoryCatModalTitle").textContent = q ? `"${q}" 검색 결과` : "전체 확정 기억";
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
    listEl.innerHTML = `<div class="item-row">${inlineFilter ? `"${escapeHtml(state.memoryModalFilter)}"와 일치하는 기억이 없습니다.` : "이 카테고리에 확정된 기억이 아직 없습니다. 아래 승인 대기 후보에서 승인해 보세요."}</div>`;
    return;
  }

  if (modalCtx.mode === "search") {
    for (const cat of MEMORY_CATEGORIES_META) {
      const groupItems = filtered.filter((m) => m.category === cat.id);
      if (groupItems.length === 0) continue;
      const head = document.createElement("div");
      head.className = "mem-group-head";
      head.innerHTML = `<span>${escapeHtml(cat.icon)} ${escapeHtml(cat.label)}</span><span>${groupItems.length}건</span>`;
      listEl.appendChild(head);
      for (const m of groupItems) {
        listEl.appendChild(createMemoryCardElement(m));
      }
    }
    const otherItems = filtered.filter((m) => !knownSet.has(m.category));
    if (otherItems.length > 0) {
      const head = document.createElement("div");
      head.className = "mem-group-head";
      head.innerHTML = `<span>🗂️ 기타</span><span>${otherItems.length}건</span>`;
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
  if ($("memoryTotalCount")) {
    $("memoryTotalCount").textContent = `총 ${state.memoryTotalCount || state.memories.length}건 · 아이콘 눌러 열람`;
  }

  const gridBox = $("memoryCategoryGrid");
  if (gridBox) {
    gridBox.innerHTML = "";
    const knownSet = new Set(MEMORY_CATEGORIES_META.map((c) => c.id));
    const tiles = [...MEMORY_CATEGORIES_META];
    const otherItems = state.memories.filter((m) => !knownSet.has(m.category));
    if (otherItems.length > 0) {
      tiles.push({ id: "other", icon: "🗂️", label: "기타", shortLabel: "기타", desc: "기타 확정 기억" });
    }

    for (const cat of tiles) {
      const catItems =
        cat.id === "other" ? otherItems : state.memories.filter((m) => m.category === cat.id);
      const cnt = cat.id === "other" ? otherItems.length : Math.max(Number(state.memoryCategoryCounts?.[cat.id] || 0), catItems.length);
      const previewText = catItems.length > 0 ? catItems[0].value : cat.desc;

      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "mem-cat-tile";
      tile.setAttribute("role", "listitem");
      tile.innerHTML = `
        <div class="mem-cat-tile-top">
          <span class="mem-cat-icon-badge" aria-hidden="true">${escapeHtml(cat.icon)}</span>
          <span class="mem-cat-tile-count">${escapeHtml(cnt)}건</span>
        </div>
        <div class="mem-cat-tile-title">${escapeHtml(cat.label)}</div>
        <div class="mem-cat-tile-preview">${escapeHtml(previewText)}</div>
      `;
      tile.addEventListener("click", () => openMemoryCategoryModal(cat.id));
      gridBox.appendChild(tile);
    }
  }

  $("candidateCount").textContent = `PENDING: ${state.candidates.length}`;
  const candBox = $("candidateList");
  candBox.innerHTML = "";
  if (state.candidates.length === 0) {
    candBox.innerHTML = `<div class="item-row">검토 대기 중인 기억 후보가 없습니다.</div>`;
  } else {
    const visible = state.candidates.slice(0, state.candidateVisibleLimit);
    for (const c of visible) {
      const origCategory = MEMORY_CATEGORY_LABEL_MAP[c.category] ? c.category : "profile_preference";
      const origValue = String(c.value ?? "");
      const card = document.createElement("div");
      card.className = "candidate-card";
      card.innerHTML = `
        <div class="mem-card-top">
          <div class="micro-label accent-rose-text">승인 대기 후보${c.key ? ` · ${escapeHtml(c.key)}` : ""}</div>
          <span class="cand-edited-badge hidden">수정됨</span>
        </div>
        <div class="cand-edit-row">
          <select class="cand-cat-select" aria-label="후보 카테고리">${buildCategorySelectOptionsHtml(origCategory)}</select>
          <textarea class="cand-edit-input" rows="2" maxlength="1000" aria-label="후보 내용 수정"></textarea>
        </div>
        <div class="slot-meta">틀린 내용이나 카테고리를 고친 뒤 승인하면 수정된 내용 그대로 확정 기억에 반영됩니다.</div>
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
    badge.className = "pill";
  } else if (!configured) {
    badge.textContent = "시크릿 설정 대기";
    badge.className = "pill";
  } else if (!sendEnabled) {
    badge.textContent = "텔레그램 발송 OFF";
    badge.className = "pill";
  } else {
    badge.textContent = "텔레그램 발송 가능";
    badge.className = "pill ok";
  }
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
    listEl.innerHTML = `<div class="item-row">아직 승인·전송된 Context Package 이력이 없습니다.</div>`;
    return;
  }
  for (const pkg of state.m5PkgHistory.slice(0, 8)) {
    const appName = pkg.target_app === "gemini_app" ? "Gemini 공식 앱" : "ChatGPT 공식 앱";
    const at = pkg.approved_at ? String(pkg.approved_at).slice(0, 16).replace("T", " ") : "방금";
    const row = document.createElement("div");
    row.className = "timer-hist-item";
    row.innerHTML = `
      <div class="timer-hist-top">
        <strong>${escapeHtml(pkg.task_title)}</strong>
        <span class="timer-hist-badge done">${escapeHtml(appName)}</span>
      </div>
      <div class="slot-meta">포함: ${escapeHtml((pkg.included_fields || []).join(", ") || "없음")} · ${escapeHtml(pkg.char_count || 0)}자 · ${escapeHtml(at)}</div>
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

function openTaskEditModal(task) {
  if (!task) return;
  state.editingTask = task;
  if ($("taskEditTitleInput")) $("taskEditTitleInput").value = task.title || "";
  if ($("taskEditDateInput")) {
    const d = task.dueDate;
    $("taskEditDateInput").value =
      d && d !== "unscheduled" ? (d === "today" ? getTodayKstString() : String(d).slice(0, 10)) : "";
  }
  if ($("taskEditTimeInput")) {
    $("taskEditTimeInput").value = task.dueTime || "";
  }
  $("taskEditModal")?.showModal();
  $("taskEditTitleInput")?.focus();
}

function handleTimetableItemClick(evt) {
  if (evt?.isTask && evt.rawTask) {
    openTaskEditModal(evt.rawTask);
    return;
  }
  openEventModal(evt);
}

async function loadGoogleTasks() {
  if (!state.liveConnected) {
    if (state.googleTasks.length === 0) {
      state.googleTasks = [
        { id: "tsk_demo_1", title: "[합성] 16:00 물 1잔 마시고 스트레칭", dueDate: getTodayKstString(), dueTime: "16:00", status: "needsAction" },
        { id: "tsk_demo_2", title: "[합성] 이번 주 장보기 메모 정리", dueDate: "unscheduled", dueTime: null, status: "needsAction" }
      ];
    }
    state.googleTasksError = null;
    renderGoogleTasksBoard();
    renderCalendarViews();
    return;
  }
  try {
    const res = await apiFetch("/api/tasks");
    if (res.ok) {
      state.googleTasks = Array.isArray(res.data?.tasks) ? res.data.tasks : [];
      state.googleTasksError = res.data?.degraded ? res.data?.error_code || "GOOGLE_TASKS_READ_FAILED" : null;
    } else {
      state.googleTasksError = res.data?.code || `HTTP_${res.status}`;
    }
  } catch (err) {
    state.googleTasksError = err?.message || "GOOGLE_TASKS_FETCH_FAILED";
  }
  renderGoogleTasksBoard();
  renderCalendarViews();
}

async function completeGoogleTask(task, { skipConfirm = false } = {}) {
  if (!task) return;
  if (!skipConfirm && !window.confirm(`"${task.title}" 태스크를 완료 처리할까요?`)) return;
  if (!state.liveConnected) {
    state.googleTasks = state.googleTasks.filter((t) => t.id !== task.id);
    renderGoogleTasksBoard();
    renderCalendarViews();
    showToast("합성 데모: 태스크 완료 처리했습니다.");
    return;
  }
  const res = await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}/complete`, {
    method: "POST",
    body: JSON.stringify({ approval_confirmed: true })
  });
  if (res.ok) {
    showToast(`✅ "${task.title}" 완료 처리했습니다!`);
    await loadGoogleTasks();
  } else {
    showToast(`태스크 완료 실패 (${res.data?.code || res.status})`);
  }
}

function renderGoogleTasksBoard() {
  const listEl = $("googleTasksList");
  const countEl = $("googleTasksCount");
  const noticeEl = $("googleTasksNotice");
  if (!listEl) return;

  const today = getTodayKstString();
  const all = (state.googleTasks || []).filter((t) => t.status !== "completed");
  if (countEl) countEl.textContent = `${all.length}건`;

  if (noticeEl) {
    if (state.googleTasksError) {
      noticeEl.textContent = `구글 태스크 연결 점검 필요 (${state.googleTasksError}). Google Cloud에서 Google Tasks API 사용 설정과 OAuth 권한을 확인해 주세요.`;
      noticeEl.className = "cal-status-note warn";
    } else {
      noticeEl.className = "cal-status-note hidden";
    }
  }

  document.querySelectorAll("#googleTasksFilterRow [data-task-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.taskFilter === state.googleTasksFilter);
  });

  const filtered = all.filter((t) => {
    if (state.googleTasksFilter === "timed") return Boolean(t.dueTime);
    if (state.googleTasksFilter === "today") return t.dueDate === today || t.dueDate === "today";
    if (state.googleTasksFilter === "unscheduled") return !t.dueDate || t.dueDate === "unscheduled";
    return true;
  });

  listEl.innerHTML = "";
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="item-row">${state.googleTasksError ? "태스크를 불러오지 못했습니다." : "표시할 열린 구글 태스크가 없습니다. [+ 태스크 추가]로 바로 등록해 보세요."}</div>`;
    return;
  }

  for (const t of filtered) {
    const row = document.createElement("div");
    row.className = "task-item-row";
    const dueLabel =
      !t.dueDate || t.dueDate === "unscheduled"
        ? "기한 없음"
        : t.dueDate === today || t.dueDate === "today"
          ? "오늘"
          : t.dueDate;
    row.innerHTML = `
      <div class="task-item-left">
        <button class="task-check-btn" type="button" title="완료 처리" aria-label="태스크 완료">✓</button>
        <div class="task-item-body">
          <div class="task-item-title">${escapeHtml(t.title)}</div>
          <div class="task-item-badges">
            <span class="pill">${escapeHtml(dueLabel)}</span>
            ${t.dueTime ? `<span class="task-time-pill">⏰ ${escapeHtml(t.dueTime)} · 타임테이블 표시</span>` : ""}
          </div>
        </div>
      </div>
      <div class="mem-card-actions">
        <button class="btn outline sm" data-task-edit="true" type="button">수정</button>
      </div>
    `;
    row.querySelector(".task-check-btn").addEventListener("click", () => completeGoogleTask(t));
    row.querySelector('[data-task-edit="true"]').addEventListener("click", () => openTaskEditModal(t));
    listEl.appendChild(row);
  }
}

function renderStatus(healthData = null) {
  const g = healthData?.guardrails || {
    authEnforced: true,
    externalSendEnabled: false,
    freeGeminiPiiBlocked: true
  };
  const rows = [
    { label: "Cloudflare Access", val: g.authEnforced ? "OWNER ONLY" : "OFF", cls: "ok" },
    { label: "Worker ↔ D1 연결", val: state.liveConnected ? "LIVE · D1" : (state.lastSyncError || "DEMO"), cls: state.liveConnected ? "ok" : "" },
    { label: "Google Memory Core", val: healthData?.memoryBackend === "google_live_sheets" ? "LIVE · SHEETS" : "SYNTHETIC", cls: healthData?.memoryBackend === "google_live_sheets" ? "ok" : "" },
    { label: "Open-Meteo 날씨 API", val: "₩0 · FREE", cls: "ok" },
    { label: "OpenAI 선불 월 한도", val: g.externalSendEnabled ? "ACTIVE / $2 CAP" : "₩0 / ₩3,000", cls: "" },
    { label: "무료 Gemini PII 전송", val: g.freeGeminiPiiBlocked ? "LOCKED 🔒" : "WARN", cls: "locked" }
  ];
  $("statusGrid").innerHTML = rows
    .map(
      (r) =>
        `<div class="guardrail-row"><span>${escapeHtml(r.label)}</span><span class="guardrail-badge ${r.cls}">${escapeHtml(r.val)}</span></div>`
    )
    .join("");
}

async function loadWeather() {
  try {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.9780&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FSeoul&forecast_days=5";
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error("weather_http");
    const data = await res.json();
    const temp = Math.round(data.current?.temperature_2m ?? 12);
    const code = Number(data.current?.weather_code ?? 0);
    const isRain = code >= 51;
    const isCloudy = code >= 2 && code < 51;
    $("weatherIcon").textContent = isRain ? "비" : isCloudy ? "흐림" : "맑음";
    $("weatherTemp").textContent = `${temp}°C`;
    const days = (data.daily?.time || []).map(
      (d, i) => `<div class="item-row"><span>${escapeHtml(d)}</span><strong>${Math.round(data.daily.temperature_2m_min[i])}° / ${Math.round(data.daily.temperature_2m_max[i])}°</strong></div>`
    );
    $("weatherDetailBody").innerHTML =
      `<div class="item-row"><span>서울 현재 기온</span><strong>${temp}°C</strong></div>` + days.join("");
  } catch {
    $("weatherIcon").textContent = "맑음";
    $("weatherTemp").textContent = "12°C";
    $("weatherDetailBody").innerHTML = `<div class="item-row">오프라인/합성 폴백: 서울 맑음 12°C (Open-Meteo 무료 API)</div>`;
  }
}

async function syncWithBackend() {
  try {
    const health = await apiFetch("/api/health");
    if (!health.ok) {
      state.lastSyncError = `health ${health.status} ${health.data?.code || ""}`.trim();
      throw new Error("health_failed");
    }

    // Verify owner auth independently of Google API availability
    const readiness = await apiFetch("/api/m4/readiness");
    if (!readiness.ok) {
      state.lastSyncError = `auth ${readiness.status} ${readiness.data?.code || ""}`.trim();
      renderStatus(health.data);
      throw new Error("auth_failed");
    }

    state.liveConnected = true;
    hadLiveConnection = true;
    state.lastSyncError = null;
    for (const id of ["connectionBadge", "sidebarConnectionBadge"]) {
      const el = $(id);
      if (el) {
        el.textContent = "LIVE";
        el.className = "conn-badge live";
      }
    }
    updateTelegramNotifBadge({
      configured: Boolean(readiness.data?.checks?.live_telegram_configured),
      sendEnabled: Boolean(readiness.data?.checks?.telegram_send_enabled),
      killSwitch: Boolean(readiness.data?.checks?.emergency_kill_switch_active)
    });
    const externalOn = Boolean(health.data?.guardrails?.externalSendEnabled);
    const killActive = Boolean(readiness.data?.checks?.emergency_kill_switch_active);
    const openaiConfigured = Boolean(readiness.data?.checks?.openai_api_key_configured);
    const geminiPaidConfigured = Boolean(readiness.data?.checks?.gemini_paid_configured);
    const aiReady = externalOn && (openaiConfigured || geminiPaidConfigured) && !killActive;
    state.aiServerAvailable = aiReady;
    state.geminiPaidAvailable = externalOn && geminiPaidConfigured && !killActive;
    state.aiDailyLimit = Number(readiness.data?.checks?.ai_daily_limit ?? health.data?.aiDailyLimit ?? 100);
    if (!state.aiUserToggled) {
      state.aiChatEnabled = aiReady;
    }
    renderChatAiControls();

    const brief = await apiFetch("/api/briefing");
    if (brief.ok) {
      $("headerDate").textContent = `${brief.data.date_kst} · DAY ESSENCE`;
      $("heroHeadline").textContent = brief.data.headline;
      if (brief.data.goals?.[0]) {
        $("heroGoal").textContent = `본질 목표: ${brief.data.goals[0].title}`;
      }
      if (brief.data.paused_recovery) {
        state.recovery = brief.data.paused_recovery;
      }
    }

    const appr = await apiFetch("/api/approvals?status=pending");
    if (appr.ok) state.approvals = appr.data.items || [];
    const memosRes = await apiFetch("/api/memos");
    if (memosRes.ok && Array.isArray(memosRes.data?.items)) {
      state.savedMemos = memosRes.data.items;
    }
    const cands = await apiFetch("/api/memory/candidates");
    if (cands.ok) state.candidates = cands.data.candidates || [];
    const tHist = await apiFetch("/api/timer/history?limit=30");
    if (tHist.ok) {
      state.timerHistory = tHist.data.items || [];
      if (tHist.data.summary) state.timerSummary = tHist.data.summary;
    }
    const spLatest = await apiFetch("/api/m5/shared-profile");
    if (spLatest.ok && spLatest.data?.latest?.profile) {
      const p = spLatest.data.latest.profile;
      const box = $("m5ProfileSummary");
      if (box) {
        box.textContent =
          `최신 승인 버전: ${p.version} (총 ${spLatest.data.version_count}회 갱신)\n` +
          `접근 등급: ${p.access_tier} | 포함 기억: ${p.included_count}건 | 승인: ${String(p.approved_at || p.generated_at).slice(0, 16)}`;
        box.classList.remove("hidden");
      }
    }
    const pkgHist = await apiFetch("/api/m5/context-packages?limit=10");
    if (pkgHist.ok) {
      state.m5PkgHistory = pkgHist.data.items || [];
    }
    const nList = await apiFetch("/api/notifications?status=active");
    if (nList.ok) {
      state.notifications = nList.data.notifications || nList.data.items || [];
    }
    // M6-01: Automatically restore latest D1 web chat session after reload/reconnect
    if (!state.sessionId) {
      const latestSess = await apiFetch("/api/sessions/latest?channel=web");
      if (latestSess.ok && latestSess.data?.session) {
        state.sessionId = latestSess.data.session.id;
        if (Array.isArray(latestSess.data.messages) && latestSess.data.messages.length > 0) {
          state.chatHistory = latestSess.data.messages.map((m) => ({
            role: m.role === "user" ? "user" : "assistant",
            time: m.created_at ? String(m.created_at).slice(11, 16) : "기록",
            content: m.content
          }));
          renderChat();
        }
      }
    }
    $("networkBanner")?.classList.add("hidden");
    renderStatus(health.data);
    await loadScheduleForCurrentView();
    await loadGoogleTasks();
    renderApprovals();
    renderRecovery();
    renderTimerHistory();
    renderM5PkgHistory();
    renderNotifications();
    await loadMemoryList();
    return true;
  } catch (err) {
    if (!state.lastSyncError) state.lastSyncError = err?.message || "offline";
  }
  state.liveConnected = false;
  state.aiServerAvailable = false;
  state.geminiPaidAvailable = false;
  for (const id of ["connectionBadge", "sidebarConnectionBadge"]) {
    const el = $(id);
    if (el) {
      el.textContent = "합성";
      el.className = "conn-badge demo";
    }
  }
  renderChatAiControls();
  renderStatus(null);
  return false;
}

function triggerVoiceInput(targetInputId) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast("이 브라우저는 Web Speech API 음성인식을 지원하지 않습니다.");
    return;
  }
  const rec = new SpeechRec();
  rec.lang = "ko-KR";
  rec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript || "";
    if (transcript && $(targetInputId)) $(targetInputId).value = transcript;
  };
  rec.onerror = () => showToast("음성인식을 시작할 수 없습니다.");
  rec.start();
  showToast("🎤 듣고 있습니다...");
}

function wireEvents() {
  document.querySelectorAll(".nav-btn, .side-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("[data-theme-choice]").forEach((tile) => {
    tile.addEventListener("click", () => {
      applyTheme(tile.dataset.themeChoice);
      showToast(tile.dataset.themeChoice === "dark" ? "Purple Dark 테마 적용" : "Dust Mist Light 테마 적용");
    });
  });

  $("topThemeBtn")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });
  $("sidebarThemeToggle")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyEnergyMode(btn.dataset.energy));
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.closeModal).close());
  });

  $("weatherChip").addEventListener("click", () => $("weatherModal").showModal());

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
    renderTimetable();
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

  $("btnVoice").addEventListener("click", () => triggerVoiceInput("chatInput"));
  $("dockBtnVoice")?.addEventListener("click", () => triggerVoiceInput("dockChatInput"));

  $("btnStartTimer").addEventListener("click", () => startTimer(300));
  $("dockBtnStartTimer")?.addEventListener("click", () => startTimer(300));
  $("btnQuickTestTimer").addEventListener("click", () => startTimer(3));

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
  $("btnInlineDone")?.addEventListener("click", completeRecovery);

  $("btnRecoverySkip").addEventListener("click", () => {
    $("abortReasonBox").classList.remove("hidden");
  });
  $("btnInlineSkip")?.addEventListener("click", () => {
    $("abortReasonBox").classList.remove("hidden");
    $("recoveryModal").showModal();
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

  for (const modalId of ["taskEditModal", "memoArchiveModal", "memoryCategoryModal", "memoryAddModal", "memoryEditModal"]) {
    $(modalId)?.addEventListener("click", (e) => {
      if (e.target === $(modalId)) $(modalId).close();
    });
  }

  document.querySelectorAll("[data-dt-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.dtTarget;
      const val = btn.dataset.dtVal ?? "";
      const input = $(targetId);
      if (!input) return;
      if (val === "today") {
        input.value = getTodayKstString();
      } else if (val === "tomorrow") {
        input.value = addDaysKst(getTodayKstString(), 1);
      } else {
        input.value = val;
      }
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });

  $("taskEditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const task = state.editingTask;
    if (!task) return;
    const title = $("taskEditTitleInput")?.value.trim() || "";
    const dueDate = $("taskEditDateInput")?.value || "";
    const dueTime = $("taskEditTimeInput")?.value || "";
    if (!title) return;

    if (!state.liveConnected) {
      task.title = title;
      task.dueDate = dueDate || (dueTime ? getTodayKstString() : "unscheduled");
      task.dueTime = dueTime || null;
      $("taskEditModal")?.close();
      state.editingTask = null;
      renderGoogleTasksBoard();
      renderCalendarViews();
      showToast("합성 데모: 구글 태스크를 수정했습니다.");
      return;
    }

    const changes = {};
    const originalDate = task.dueDate === "today" ? getTodayKstString() : task.dueDate;
    if (title !== task.title) changes.title = title;
    if ((dueDate || "unscheduled") !== (originalDate || "unscheduled")) {
      changes.due_date = dueDate || "unscheduled";
    }
    if (dueTime !== (task.dueTime || "")) {
      changes.due_time = dueTime || null;
      if (dueTime && !dueDate) changes.due_date = getTodayKstString();
    }
    if (!Object.keys(changes).length) {
      $("taskEditModal")?.close();
      state.editingTask = null;
      return;
    }

    const submitBtn = $("btnSubmitTaskEdit");
    if (submitBtn) submitBtn.disabled = true;
    try {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}/update`, {
        method: "POST",
        body: JSON.stringify({
          ...changes,
          approval_confirmed: true
        })
      });
      if (res.ok) {
        $("taskEditModal")?.close();
        state.editingTask = null;
        await loadGoogleTasks();
        showToast("✅ 구글 태스크를 수정했습니다.");
      } else {
        showToast(`태스크 수정 실패 (${res.data?.code || res.status})`);
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  $("btnTaskEditComplete")?.addEventListener("click", async () => {
    const task = state.editingTask;
    if (!task) return;
    $("taskEditModal")?.close();
    state.editingTask = null;
    await completeGoogleTask(task);
  });

  $("btnToggleTaskAddForm")?.addEventListener("click", () => {
    const form = $("googleTaskAddForm");
    if (!form) return;
    const isHidden = form.classList.toggle("hidden");
    if (!isHidden) {
      if ($("googleTaskDateInput") && !$("googleTaskDateInput").value) {
        $("googleTaskDateInput").value = state.selectedDateKst || getTodayKstString();
      }
      $("googleTaskTitleInput")?.focus();
    }
  });

  $("btnCancelGoogleTask")?.addEventListener("click", () => {
    $("googleTaskAddForm")?.classList.add("hidden");
  });

  document.querySelectorAll("#googleTasksFilterRow [data-task-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.googleTasksFilter = btn.dataset.taskFilter || "all";
      renderGoogleTasksBoard();
    });
  });

  const taskAttempts = new WeakMap();
  $("googleTaskAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("googleTaskTitleInput")?.value.trim() || "";
    const dueDate = $("googleTaskDateInput")?.value || "";
    const dueTime = $("googleTaskTimeInput")?.value || "";
    if (!title) return;

    if (!state.liveConnected) {
      state.googleTasks.unshift({
        id: `tsk_demo_${Date.now()}`,
        title,
        dueDate: dueDate || (dueTime ? getTodayKstString() : "unscheduled"),
        dueTime: dueTime || null,
        status: "needsAction"
      });
      $("googleTaskTitleInput").value = "";
      $("googleTaskTimeInput").value = "";
      $("googleTaskAddForm")?.classList.add("hidden");
      renderGoogleTasksBoard();
      renderCalendarViews();
      showToast("합성 데모: 구글 태스크가 추가되었습니다.");
      return;
    }

    const form = e.currentTarget;
    const previous = taskAttempts.get(form);
    if (previous?.pending) return;
    const signature = JSON.stringify([title, dueDate, dueTime]);
    const attempt = previous?.signature === signature ? previous : {
      signature, key: crypto.randomUUID(),
      date: dueDate || (dueTime ? state.selectedDateKst || getTodayKstString() : "")
    };
    taskAttempts.set(form, attempt);
    attempt.pending = true;
    const submitBtn = $("btnSubmitGoogleTask");
    if (submitBtn) submitBtn.disabled = true;
    try {
      const res = await apiFetch("/api/tasks", {
        method: "POST",
        headers: { "Idempotency-Key": attempt.key },
        timeoutMs: 30000,
        body: JSON.stringify({
          title, due_date: attempt.date, due_time: dueTime || null, approval_confirmed: true
        })
      });
      if (res.ok && res.data?.ok === true) {
        taskAttempts.delete(form);
        $("googleTaskTitleInput").value = "";
        $("googleTaskTimeInput").value = "";
        $("googleTaskAddForm")?.classList.add("hidden");
        try {
          await loadGoogleTasks();
        } catch {
          showToast("저장했지만 목록을 새로 불러오지 못했습니다.");
          return;
        }
        showToast(dueTime ? `✅ 태스크 등록 완료! (${dueTime} 타임테이블에 표시됨)` : "✅ 구글 태스크가 등록되었습니다.");
      } else if (!res.data?.code || res.status >= 500 || res.data.code === "PROVIDER_WRITE_UNCERTAIN_NO_RETRY") {
        throw Error();
      } else {
        showToast(`태스크 등록 실패 (${res.data?.code || res.status})`);
      }
    } catch {
      showToast("저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.");
    } finally {
      attempt.pending = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  $("btnOpenMemoArchive")?.addEventListener("click", () => openMemoArchiveModal());
  $("btnOpenMemoArchiveInline")?.addEventListener("click", () => openMemoArchiveModal());
  $("memoArchiveFilter")?.addEventListener("input", (e) => {
    state.memoArchiveFilter = e.target.value || "";
    renderMemoArchiveModal();
  });
  $("memoArchiveAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await submitMemo($("memoArchiveAddInput"));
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

  $("toggleAiChat")?.addEventListener("change", (e) => {
    state.aiUserToggled = true;
    state.aiChatEnabled = Boolean(e.target.checked);
    renderChatAiControls();
    if (state.aiChatEnabled && !state.aiServerAvailable) {
      showToast("현재 서버에서 외부 AI 전송이 잠겨 있어 ₩0 모드로 동작합니다.");
    } else {
      showToast(state.aiChatEnabled ? "AI 대화가 켜졌습니다." : "₩0 규칙 기반 모드로 전환했습니다.");
    }
  });

  $("chatAiModelSelect")?.addEventListener("change", (e) => {
    state.aiDefaultProvider = e.target.value || "openai_api";
    if (state.aiDefaultProvider === "gemini_paid_api" && !state.geminiPaidAvailable) {
      showToast("아직 제미나이 서비스 준비 중이에요! (돈 벌어라 💸)");
    } else {
      showToast(
        state.aiDefaultProvider === "gemini_paid_api"
          ? "기본 답변 모델을 Gemini 2.5 Flash(유료)로 변경했습니다."
          : "기본 답변 모델을 GPT-4o-mini로 변경했습니다."
      );
    }
  });

  $("toggleAiLifeMemories")?.addEventListener("change", (e) => {
    state.aiUseAllLifeMemories = Boolean(e.target.checked);
    showToast(
      state.aiUseAllLifeMemories
        ? "AI가 6개 생활 카테고리 기억을 참고합니다. (보안정보 자동 차단)"
        : "AI가 기본 비민감 기억만 참고합니다."
    );
  });

  $("backendConfigForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.apiBase = $("apiBaseInput").value.trim().replace(/\/+$/, "");
    state.devJwt = $("devJwtInput").value.trim();
    const ok = await syncWithBackend();
    showToast(ok ? "Worker 백엔드와 실시간 연결되었습니다!" : "연결 실패: 주소 또는 JWT를 확인하세요.");
  });

  // M5 Test Schedule Add Button (creates 1-time approval card in LIVE mode, or adds test slot locally)
  $("btnAddM5Schedule")?.addEventListener("click", async () => {
    const m5Payload = {
      summary: "[M5 테스트] 공식 AI 앱 맥락 공유 시나리오 점검",
      start: "15:00",
      end: "16:00",
      category: "focus"
    };
    if (state.liveConnected) {
      const res = await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({ action_type: "calendar_create", payload: m5Payload })
      });
      if (res.ok) {
        await syncWithBackend();
        showToast("M5 테스트 일정 승인 카드가 생성되었습니다! 아래에서 [승인]을 눌러보세요.");
        return;
      }
    }
    if (!state.events.some((ev) => ev.id === "evt_m5_test")) {
      state.events.push({ id: "evt_m5_test", ...m5Payload, isFocus: true, location: null });
      renderTimetable();
    }
    showToast("M5 테스트 일정이 타임테이블에 준비되었습니다. 눌러서 세부 투두를 확인하세요!");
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
          `버전: ${p.version} | 범위: 소유자 선택 카테고리\n` +
          `포함 카테고리: ${catLabels}\n` +
          `포함 승인 기억: ${p.included_count}건 | 활성 목표: ${(p.goals || []).length}건\n` +
          `자동 차단: 비밀번호·계좌번호·카드번호·API키·미승인·철회 기억\n` +
          `정책: ${p.sync_policy}`;
        box.classList.remove("hidden");
        showToast("선택한 카테고리 기준으로 최신 Shared Profile을 생성했습니다.");
        return;
      }
      showToast(`Shared Profile 생성 실패 (${res.data?.code || res.status})`);
      return;
    }
    box.textContent =
      `[합성 테스트] 버전: sp_demo_v1 | 포함 카테고리: ${catLabels}\n` +
      `자동 차단: 비밀번호·계좌번호·카드번호·API키·미승인·철회 기억\n` +
      `정책: 공식 앱 자동 동기화 미지원 · 소유자 승인 수동 전달 전용`;
    box.classList.remove("hidden");
    showToast("테스트 Shared Profile이 생성되었습니다.");
  });

  async function runM5ContextPackage(approved) {
    const targetApp = $("m5TargetApp")?.value || "chatgpt_app";
    const taskTitle = $("m5TaskTitle")?.value.trim() || "M5 공식 AI 앱 맥락 공유 시나리오 테스트";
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
          `상태: ${approved ? "✅ 소유자 승인 완료" : "👀 미리보기 (승인 전)"}\n` +
          `포함 카테고리: ${catNames}\n` +
          `자동 차단: 비밀번호·계좌번호·카드번호·API키·미승인·철회 기억\n` +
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
        `${includeMemories ? "- [카테고리별 승인 기억] Dust Mist UI(Light+Purple Dark) + 생활 지원 카테고리 반영\n" : ""}` +
        `\n[요청]\n위 승인된 카테고리별 맥락을 참고해서 작업을 이어서 도와줘. 끝나면 핵심 결정 사항 2~3줄로 요약해 줘.`;
      box.textContent = `${approved ? "✅ 소유자 승인 완료 (테스트)" : "👀 미리보기 (승인 전)"}\n────────────────────\n${copyText}`;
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
        showToast("승인 완료! Context Package가 클립보드에 복사되었습니다. 공식 앱에 붙여넣으세요.");
      } catch {
        showToast("승인 완료! 아래 미리보기 텍스트를 복사해 공식 앱에 붙여넣으세요.");
      }
    } else {
      showToast("포함/제외 필드 미리보기를 확인해 주세요.");
    }
  }

  $("btnM5PreviewPkg")?.addEventListener("click", () => runM5ContextPackage(false));
  $("btnM5ApproveCopy")?.addEventListener("click", () => runM5ContextPackage(true));

  // M5-05: Feedback from official AI app -> CANDIDATES(pending)
  $("m5FeedbackForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const summary = $("m5FeedbackText").value.trim();
    if (!summary) {
      showToast("공식 앱에서 받은 작업 결과 요약을 먼저 입력해 주세요.");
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
        showToast("작업 결과가 기억 후보(pending)로 안전하게 환류되었습니다! 위 후보함에서 승인할 수 있어요.");
        return;
      }
      showToast(`환류 실패: ${res.data?.code || res.status}`);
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
    showToast("테스트 환류 완료! 위 '승인 대기 후보'에 추가되었습니다.");
  });

  // 24h Timetable, Day/Week/Month Toggle & Date Navigation handlers
  $("btnScrollNow")?.addEventListener("click", () => {
    state.selectedDateKst = getTodayKstString();
    if (state.calendarView !== "day") {
      state.calendarView = "day";
    }
    loadScheduleForCurrentView().then(() => scrollTimetableToNow(true));
  });

  document.querySelectorAll("#calendarViewToggle [data-cal-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextView = btn.dataset.calView;
      if (!["day", "week", "month"].includes(nextView)) return;
      state.calendarView = nextView;
      loadScheduleForCurrentView();
    });
  });

  $("btnCalPrev")?.addEventListener("click", () => {
    if (state.calendarView === "month") {
      state.selectedDateKst = addMonthsKst(state.selectedDateKst, -1);
    } else if (state.calendarView === "week") {
      state.selectedDateKst = addDaysKst(state.selectedDateKst, -7);
    } else {
      state.selectedDateKst = addDaysKst(state.selectedDateKst, -1);
    }
    loadScheduleForCurrentView();
  });

  $("btnCalNext")?.addEventListener("click", () => {
    if (state.calendarView === "month") {
      state.selectedDateKst = addMonthsKst(state.selectedDateKst, 1);
    } else if (state.calendarView === "week") {
      state.selectedDateKst = addDaysKst(state.selectedDateKst, 7);
    } else {
      state.selectedDateKst = addDaysKst(state.selectedDateKst, 1);
    }
    loadScheduleForCurrentView();
  });

  $("btnCalToday")?.addEventListener("click", () => {
    state.selectedDateKst = getTodayKstString();
    loadScheduleForCurrentView().then(() => {
      if (state.calendarView === "day") scrollTimetableToNow(true);
    });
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
      setTgNotifStatusMsg("✅ 텔레그램으로 고정 안내 테스트 알림을 발송했습니다! 스마트폰/PC 텔레그램을 확인해 보세요.");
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
      setTgNotifStatusMsg("☀️ 텔레그램으로 브리핑 확인 안내 알림을 발송했습니다!");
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
        setTgNotifStatusMsg(`✅ ${delayMin}분 뒤 텔레그램 알림을 예약했습니다. (발송 정책 허용 시 자동 발송)`);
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
      const tables = [
        "sessions", "messages", "memos", "goals", "recovery_tasks", "recovery_sessions",
        "timer_sessions", "shared_profiles", "context_packages", "notifications", "proactive_prefs",
        "daily_cycles", "daily_core_tasks", "daily_reviews", "proactive_events", "proactive_candidates"
      ];
      const { data, counts, checksum_sha256 } = file;
      if (Object.keys(data).length !== tables.length || Object.keys(counts).length !== tables.length ||
          !tables.every(t => Array.isArray(data[t]) && counts[t] === data[t].length &&
            data[t].every(row => row && typeof row === "object" && !Array.isArray(row)))) throw Error();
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
        a.download = `sonseo-os-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      showToast("운영 백업 검증을 마치고 다운로드를 시작했습니다.");
    } catch {
      showToast("운영 백업 다운로드에 실패했습니다. 연결 상태와 백업 응답을 확인하세요.");
    }
  });

  function setNowMinimized(minimized) {
    const panel = $("nowEventPanel");
    const toggleBtn = $("btnNowToggleMin");
    if (!panel) return;
    panel.classList.toggle("minimized", minimized);
    if (toggleBtn) toggleBtn.textContent = minimized ? "⌃" : "⌄";
  }

  $("btnNowToggleMin")?.addEventListener("click", () => {
    const isMin = $("nowEventPanel")?.classList.contains("minimized");
    setNowMinimized(!isMin);
  });

  $("nowDragHandle")?.addEventListener("click", () => {
    const isMin = $("nowEventPanel")?.classList.contains("minimized");
    setNowMinimized(!isMin);
  });

  // Drag down on NOW sheet handle/header to minimize, drag up to expand
  const nowPanelEl = $("nowEventPanel");
  if (nowPanelEl) {
    let nowTouchY = 0;
    nowPanelEl.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) return;
        nowTouchY = e.touches[0].clientY;
      },
      { passive: true }
    );
    nowPanelEl.addEventListener(
      "touchend",
      (e) => {
        if (e.changedTouches.length !== 1) return;
        const dy = e.changedTouches[0].clientY - nowTouchY;
        if (dy > 36) setNowMinimized(true);
        else if (dy < -36) setNowMinimized(false);
      },
      { passive: true }
    );
  }

  $("btnNowOpenDetail")?.addEventListener("click", () => {
    const active = state.events.find((e) => e.id === state.nowActiveEventId);
    if (active) openEventModal(active);
  });

  $("nowTodoForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const activeId = state.nowActiveEventId;
    if (!activeId) return;
    const text = $("nowTodoInput").value.trim();
    if (!text) return;
    const list = (state.subTodosByEvent[activeId] ||= []);
    if (list.length >= 5) {
      showToast("하위 태스크는 최대 5개까지 추가할 수 있습니다.");
      return;
    }
    list.push({ text, done: false });
    $("nowTodoInput").value = "";
    renderTimetable();
  });

  $("nowMemoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const active = state.events.find((ev) => ev.id === state.nowActiveEventId);
    if (!active) return;
    await submitMemo($("nowMemoInput"), active);
  });

  $("btnAddNowTestEvent")?.addEventListener("click", () => {
    const nowMin = getCurrentKstMinutes();
    const startMin = Math.floor(nowMin / 30) * 30;
    const endMin = Math.min(1439, startMin + 60);
    const id = `evt_now_${Date.now()}`;
    state.events.push({
      id,
      start: formatHHMMFromMinutes(startMin),
      end: formatHHMMFromMinutes(endMin),
      summary: "디자인 수정 & SONSEO OS 점검",
      category: "work",
      isFocus: false,
      location: null
    });
    state.subTodosByEvent[id] = [
      { text: "24시간 타임테이블 보라색 NOW 글로우 확인", done: false },
      { text: "모바일 좌우 스와이프 탭 전환 확인", done: false }
    ];
    renderTimetable();
    scrollTimetableToNow(true);
    showToast("현재 시각 테스트 일정을 추가했습니다!");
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
        if (e.touches.length !== 1) return;
        const tag = String(e.target?.tagName || "").toUpperCase();
        if (["INPUT", "TEXTAREA", "SELECT", "DIALOG"].includes(tag)) return;
        if (e.target?.closest?.('[data-no-swipe="true"]')) return;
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
  lost_purpose: "🧭 목적 상실",
  confidence_drop: "🌧 실패·자신감 저하",
  overwhelmed: "🌫 막막함",
  execution_barrier: "🧱 실행 장벽",
  low_energy: "🪫 에너지 부족",
  other: "💬 기타"
};

const M3_ACTION_LABELS = {
  tiny_step: "🌱 아주 작은 첫 행동",
  reduce_scope: "✂️ 범위 축소",
  rest: "🛌 오늘은 휴식 선택",
  reschedule_candidate: "📅 일정 조정 후보",
  save_checkpoint: "📌 중단 지점 저장",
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
    title.textContent = `🎯 ${item.title || "목표"}`;
    badge.textContent = item.status === "completed" ? "완료 목표" : "Goal Compass 정본";
    body.textContent = `시작 이유: ${item.reason || "-"} · 완료 기준: ${item.done_criteria || "-"}`;
  } else if (item.source_type === "memo") {
    title.textContent = `💡 ${item.content || ""}`;
    badge.textContent = "메모함 정본";
    body.textContent = Array.isArray(item.tags) && item.tags.length ? item.tags.map((t) => `#${t}`).join(" ") : item.created_at || "";
  } else if (item.source_type === "recovery_session") {
    title.textContent = `${M3_STALL_LABELS[item.stall_type] || item.stall_type} → ${M3_ACTION_LABELS[item.chosen_action_type] || item.chosen_action_type}`;
    badge.textContent = item.used_timer ? "타이머 사용" : "타이머 생략";
    body.textContent = [item.chosen_action_text, item.feedback ? `피드백: ${item.feedback}` : "", item.created_at ? item.created_at.slice(0, 10) : ""].filter(Boolean).join(" · ");
  } else if (item.source_type === "recovery_task") {
    title.textContent = `📌 ${item.title || "중단 지점"}`;
    badge.textContent = "중단 지점 정본";
    body.textContent = `위치: ${item.last_checkpoint || "-"} · 첫 행동: ${item.first_tiny_step || "-"}`;
  } else if (item.source_type === "timer_session") {
    title.textContent = `⏱ ${item.title || "타이머"}`;
    badge.textContent = item.outcome === "completed" ? "완료" : "미완료";
    body.textContent = `${Math.round((item.duration_sec || 0) / 60)}분${item.abort_reason ? ` · ${item.abort_reason}` : ""}`;
  } else if (item.source_type === "energy_report") {
    title.textContent = `🩺 ${item.title || "컨디션 보고"}`;
    badge.textContent = "사용자 보고";
    body.textContent = item.value || "";
  } else if (item.source_type === "recovery_pattern") {
    title.textContent = `🔍 ${item.title || "도움이 된 대처"}`;
    badge.textContent = "확정 대처 피드백";
    body.textContent = item.value || "";
  } else {
    title.textContent = item.value || item.key || "";
    badge.textContent = item.has_conflict ? "⚠️ 충돌 확인 필요" : item.sensitivity_level === "sensitive_personal" ? "민감 보호 · 본인 전용" : `v${item.version || 1} 확정`;
    if (item.has_conflict) badge.classList.add("warn");
    body.textContent = [item.category, item.attribute, item.source_label].filter(Boolean).join(" · ");
  }

  head.appendChild(title);
  head.appendChild(badge);
  row.appendChild(head);
  if (body.textContent) row.appendChild(body);
  return row;
}

async function loadMemoryPurposeView(viewKey = M3_STATE.purposeView) {
  const grid = $("memoryPurposeGrid");
  if (!grid) return;
  M3_STATE.purposeView = viewKey;
  const res = await apiFetch(`/api/memory/views?view=${encodeURIComponent(viewKey)}`);
  if (!res.ok || !res.data?.ok) return;
  const data = res.data;

  const conflictBadge = $("memoryPurposeConflictBadge");
  if (conflictBadge) {
    if ((data.open_conflicts_count || 0) > 0) {
      conflictBadge.textContent = `⚠️ 미해결 충돌 ${data.open_conflicts_count}건`;
      conflictBadge.className = "pill warn";
    } else {
      conflictBadge.textContent = "단일 정본 · 중복 저장 0건";
      conflictBadge.className = "pill ok";
    }
  }

  grid.innerHTML = "";
  for (const v of data.views || []) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `purpose-tile${v.key === data.view ? " active" : ""}`;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", v.key === data.view ? "true" : "false");
    const cnt = data.view_counts?.[v.key] ?? 0;
    const headDiv = document.createElement("div");
    headDiv.className = "purpose-tile-head";
    const titleSpan = document.createElement("span");
    titleSpan.className = "purpose-tile-title";
    titleSpan.textContent = `${v.icon || ""} ${v.title || ""}`.trim();
    const countPill = document.createElement("span");
    countPill.className = "pill";
    countPill.textContent = String(cnt);
    headDiv.appendChild(titleSpan);
    headDiv.appendChild(countPill);
    const subSpan = document.createElement("span");
    subSpan.className = "purpose-tile-sub";
    subSpan.textContent = String(v.subtitle || "");
    btn.appendChild(headDiv);
    btn.appendChild(subSpan);
    btn.addEventListener("click", () => loadMemoryPurposeView(v.key));
    grid.appendChild(btn);
  }

  if ($("memoryPurposeTitle") && data.meta) $("memoryPurposeTitle").textContent = `${data.meta.icon} ${data.meta.title}`;
  if ($("memoryPurposeSourcePill") && data.meta) $("memoryPurposeSourcePill").textContent = `정본: ${data.meta.source_label}`;
  if ($("memoryPurposeDesc") && data.meta) $("memoryPurposeDesc").textContent = data.meta.description;

  const listEl = $("memoryPurposeItems");
  if (listEl) {
    listEl.innerHTML = "";
    if (!data.items || data.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "list-item";
      empty.innerHTML = `<p class="body-muted" style="margin:0;">아직 이 보기에 연결된 확정 항목이 없어요. 허위 예시를 채우지 않으며, 아래 <strong>+ 기억 추가</strong>나 목표·메모에서 추가하면 바로 나타납니다.</p>`;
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
      infSum.textContent = `⚠️ 미확정 추정 ${data.inferred_count}건 (승인 전 개인화·재시작 미사용)`;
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
        modePill.textContent = "🛡 안전 우선 안내";
        gBox.classList.add("safety");
      } else if (data.response_mode === "cloud_ai") {
        modePill.textContent = `✨ 클라우드 AI (${data.ai_provider || "cloud"})`;
      } else {
        modePill.textContent = "🛡 ₩0 AI 미사용 폴백";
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
        recalledEl.innerHTML = `<div class="list-item"><strong>📭 아직 연결된 승인 기억이 없어요</strong><p class="body-muted" style="margin:4px 0 0;">없는 기억을 지어내지 않고 지금 입력해 주신 상황 기준으로만 안내합니다.</p></div>`;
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
        ? `✅ 선택 저장 완료: ${M3_ACTION_LABELS[actionType]} (승인 대기 카드에 후보가 생성되었습니다 · 자동 일정 변경 없음)`
        : `✅ 선택 저장 완료: ${M3_ACTION_LABELS[actionType]} (타이머 없이도 정상 완료 처리됨)`;
  }
  showToast(`선택 기록 완료: ${M3_ACTION_LABELS[actionType]}`);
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
      ? "✅ 기억 후보(pending)로 안전하게 환류되었습니다. [기억] 탭에서 승인 후 반영됩니다."
      : `✅ 선택 피드백이 기록되었습니다. (${feedback || "저장됨"})`;
  }
  showToast(saveAsCandidate ? "기억 후보(pending)로 저장되었습니다!" : "피드백이 기록되었습니다.");
  loadRecoverySessions();
  loadMemoryPurposeView(M3_STATE.purposeView);
}

function wireM3PurposeAndRecovery() {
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
  subTab: "morning",
  cycle: null,
  coreTasks: [],
  prefs: null,
  proposal: null,
  prevRef: null,
  dismissedChargeSuggest: false,
  eveningComparison: null,
  eveningUserMap: {},
  eveningLoadedReviewId: null,
  inboxCandidates: [],
  deliveryStatus: null
};

function s2CreateMetricTile(label, value) {
  const box = document.createElement("div");
  box.className = "s2-metric-tile";
  const k = document.createElement("span");
  k.className = "micro-label";
  k.textContent = label;
  const v = document.createElement("strong");
  v.textContent = String(value ?? "-");
  box.appendChild(k);
  box.appendChild(v);
  return box;
}

function renderS2Morning() {
  const beforeBox = $("s2BeforeStartBox");
  const afterBox = $("s2AfterStartBox");
  const meterBox = $("s2MeterBox");
  const prevBanner = $("s2PrevRefBanner");
  if (!beforeBox || !afterBox) return;

  const prev = S2_STATE.prevRef;
  if (prevBanner) {
    const handoffText = String(prev?.next_day_handoff_note || "").trim();
    const fallbackNote = String(prev?.incomplete_reason || "").trim();
    if (prev && !prev.already_skipped && (handoffText || fallbackNote)) {
      prevBanner.classList.remove("hidden");
      if ($("s2PrevRefTitle")) {
        $("s2PrevRefTitle").textContent = handoffText
          ? `📌 전날(${prev.kst_date}) 남긴 내일 첫 행동`
          : `📌 이전 리뷰(${prev.kst_date}) 참고 메모`;
      }
      if ($("s2PrevRefBadge")) {
        $("s2PrevRefBadge").textContent = prev.already_imported ? "✓ 오늘 후보로 가져옴" : "자동 이월 아님";
      }
      if ($("s2PrevRefText")) {
        $("s2PrevRefText").textContent = handoffText || fallbackNote;
      }
      if ($("s2PrevRefActions")) {
        $("s2PrevRefActions").classList.toggle("hidden", !handoffText || Boolean(prev.already_imported));
      }
    } else {
      prevBanner.classList.add("hidden");
    }
  }

  const cycle = S2_STATE.cycle;
  const isStarted = Boolean(cycle && cycle.status === "started");
  const hasCoreCandidate = Array.isArray(S2_STATE.coreTasks) && S2_STATE.coreTasks.length > 0;
  beforeBox.classList.toggle("hidden", isStarted);
  afterBox.classList.toggle("hidden", !isStarted && !hasCoreCandidate);
  if (meterBox) meterBox.classList.toggle("hidden", !isStarted);
  if ($("s2MotivationStrip")) $("s2MotivationStrip").classList.toggle("hidden", !isStarted);
  if (!isStarted && !hasCoreCandidate) return;

  if (isStarted) {
    const startHhmm = cycle.morning_started_at
      ? new Date(Date.parse(cycle.morning_started_at) + 9 * 3600 * 1000).toISOString().slice(11, 16)
      : "06:30";
    if ($("s2StartedAtLabel")) {
      $("s2StartedAtLabel").textContent = cycle.is_late_start
        ? `🕑 ${startHhmm} 기점으로 시작됨`
        : `☀️ ${startHhmm} 정시 출발`;
    }
    const avail = Number(cycle.available_minutes || 0);
    const h = Math.floor(avail / 60);
    const m = avail % 60;
    if ($("s2RemainTimeLabel")) {
      $("s2RemainTimeLabel").textContent = `가용 여유 ${h > 0 ? `${h}시간 ` : ""}${m}분`;
    }

    const [sh, sm] = startHhmm.split(":").map(Number);
    const startMin = (Number.isFinite(sh) ? sh : 6) * 60 + (Number.isFinite(sm) ? sm : 30);
    const passedPct = Math.max(0, Math.min(100, Math.round(((startMin - 390) / 900) * 100)));
    if ($("s2MeterPassed")) $("s2MeterPassed").style.width = `${passedPct}%`;
    if ($("s2MeterAvail")) $("s2MeterAvail").style.width = `${100 - passedPct}%`;

    const chipsEl = $("s2MorningChips");
    if (chipsEl) {
      chipsEl.innerHTML = "";
      const chipTexts = [
        cycle.morning_analysis_mode === "cloud_ai" ? "✨ 클라우드 AI (일 1회)" : "🛡 ₩0 규칙 폴백",
        `⚡ 충돌 ${(cycle.conflicts || []).length}건`,
        cycle.data_freshness?.health_status?.note ? `🩺 ${cycle.data_freshness.health_status.note}` : null
      ].filter(Boolean);
      for (const txt of chipTexts) {
        const p = document.createElement("span");
        p.className = "pill";
        p.textContent = txt;
        chipsEl.appendChild(p);
      }
    }
    if ($("s2MotivationStrip")) {
      $("s2MotivationStrip").textContent = cycle.motivation_note || "";
      $("s2MotivationStrip").classList.toggle("fallback", cycle.morning_analysis_mode !== "cloud_ai");
    }
  }

  const ct = S2_STATE.coreTasks[0] || null;
  if (ct) {
    if ($("s2CoreTitle")) $("s2CoreTitle").textContent = ct.title || "오늘의 핵심 행동";
    if ($("s2CoreSourceBadge")) {
      const apprLabel = ct.approval_status === "approved" ? "✓ 승인됨" : ct.approval_status === "deferred" ? "⏸ 보류됨" : "승인 대기";
      $("s2CoreSourceBadge").textContent = `🔗 ${ct.source_kind || "candidate"} · ${apprLabel}`;
    }
    if ($("s2CoreWhyBanner")) $("s2CoreWhyBanner").textContent = `🧭 ${ct.selection_reason || "오늘 가장 중요한 1단계"}`;
    if ($("s2CoreSlot")) $("s2CoreSlot").textContent = ct.start_time_kst || "-";
    if ($("s2CoreDur")) $("s2CoreDur").textContent = `${ct.estimated_minutes || 30}분${ct.is_lite_mode ? " (초경량)" : ""}`;
    if ($("s2CoreDone")) $("s2CoreDone").textContent = ct.done_criteria || "사용자 직접 확인";

    const stepsEl = $("s2CoreStepsList");
    if (stepsEl) {
      stepsEl.innerHTML = "";
      (ct.steps || []).forEach((stItem, idx) => {
        const row = document.createElement("div");
        row.className = "list-item";
        const head = document.createElement("div");
        head.className = "card-head";
        const t = document.createElement("span");
        t.textContent = `${idx + 1}. ${stItem.text || ""}`;
        const d = document.createElement("span");
        d.className = "pill";
        d.textContent = `${stItem.minutes || 10}분`;
        head.appendChild(t);
        head.appendChild(d);
        row.appendChild(head);
        stepsEl.appendChild(row);
      });
    }
    if ($("s2ExecStatusBadge")) $("s2ExecStatusBadge").textContent = ct.execution_status || "pending";
  }
}

async function decideS2Handoff(decision) {
  const res = await apiFetch("/api/daily/handoff/decision", {
    method: "POST",
    body: JSON.stringify({ decision })
  });
  if (!res.ok || !res.data?.ok) {
    return showToast("전날 첫 행동 처리에 실패했습니다.");
  }
  await loadS2Today();
  if (decision === "import") {
    showToast(res.data.reused ? "이미 오늘 후보로 가져온 항목입니다." : "📥 오늘 핵심 행동 후보로 가져왔습니다! 승인 버튼을 눌러 확정해 보세요.");
  } else {
    showToast("⏭ 전날 첫 행동을 오늘은 건너뛰었습니다.");
  }
}

function renderS2Daytime() {
  const prop = S2_STATE.proposal || {
    energy_mode: "normal",
    workload_pct: 100,
    rest_buffer_minutes: 10,
    strategy: "핵심 1개 유지",
    banner: "오늘의 기본 페이스 · 예정된 Core Task와 휴식 여유를 그대로 유지합니다.",
    suggest_charge_day: false
  };

  document.querySelectorAll("#s2PaceSegs .s2-seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.s2Energy === prop.energy_mode);
  });

  const suggestCard = $("s2ChargeSuggestCard");
  if (suggestCard) {
    suggestCard.classList.toggle(
      "hidden",
      !(prop.suggest_charge_day && prop.energy_mode !== "recovery" && !S2_STATE.dismissedChargeSuggest)
    );
  }

  const metricsEl = $("s2DaytimeMetrics");
  if (metricsEl) {
    metricsEl.innerHTML = "";
    metricsEl.appendChild(s2CreateMetricTile("📊 제안 업무량", `${prop.workload_pct ?? 100}%`));
    metricsEl.appendChild(s2CreateMetricTile("☕ 휴식 버퍼", `+${prop.rest_buffer_minutes ?? 10}분`));
    metricsEl.appendChild(s2CreateMetricTile("🎯 적용 전략", prop.strategy || "핵심 1개 유지"));
  }

  if ($("s2DaytimeBanner")) $("s2DaytimeBanner").textContent = prop.banner || "";

  const step2Box = $("s2ChargeStep2Box");
  if (step2Box) {
    step2Box.innerHTML = "";
    if (prop.energy_mode === "low") {
      step2Box.classList.remove("hidden");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "s2-charge-link";
      const s1 = document.createElement("span");
      s1.textContent = "🔋 오늘은 에너지를 더 아끼고 싶다면 (충전 데이)";
      const s2 = document.createElement("span");
      s2.textContent = "›";
      btn.appendChild(s1);
      btn.appendChild(s2);
      btn.addEventListener("click", () => updateS2Condition("recovery"));
      step2Box.appendChild(btn);
    } else if (prop.energy_mode === "recovery") {
      step2Box.classList.remove("hidden");
      const row = document.createElement("div");
      row.className = "card-head";
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = "🔋 충전 데이 사용 중 (무승인 일정 변경 0건)";
      const back = document.createElement("button");
      back.type = "button";
      back.className = "btn outline sm";
      back.textContent = "☀️ 기본 페이스로 복귀";
      back.addEventListener("click", () => updateS2Condition("normal"));
      row.appendChild(pill);
      row.appendChild(back);
      step2Box.appendChild(row);
    } else {
      step2Box.classList.add("hidden");
    }
  }
}

async function loadS2Evening() {
  const res = await apiFetch("/api/daily/evening");
  if (!res.ok || !res.data?.ok) return;
  S2_STATE.eveningComparison = res.data.comparison || { items: [], summary: { completed: 0, deferred_or_paused: 0, unverified: 0 } };
  const review = res.data.review;
  renderS2Evening(review, true);
}

function renderS2Evening(review = null, syncInputs = false) {
  const comp = S2_STATE.eveningComparison || { items: [], summary: { completed: 0, deferred_or_paused: 0, unverified: 0 } };
  const sumEl = $("s2EveningSummaryGrid");
  if (sumEl) {
    sumEl.innerHTML = "";
    sumEl.appendChild(s2CreateMetricTile("✅ 확인 완료", `${comp.summary.completed || 0}건`));
    sumEl.appendChild(s2CreateMetricTile("⏸ 보류·중단", `${comp.summary.deferred_or_paused || 0}건`));
    sumEl.appendChild(s2CreateMetricTile("❔ 미확인", `${comp.summary.unverified || 0}건`));
  }

  if (syncInputs && review) {
    if ($("s2EveningAchieve")) $("s2EveningAchieve").value = review.achievements_text || "";
    if ($("s2EveningNextAction")) $("s2EveningNextAction").value = review.next_day_handoff_note || "";
  }

  const listEl = $("s2EveningItemsList");
  if (listEl) {
    listEl.innerHTML = "";
    const order = ["completed", "deferred", "unverified"];
    const labels = { completed: "확인 완료 ✓", deferred: "보류 ⏸", paused: "중단 ⏸", unverified: "미확인 ?" };
    for (const item of comp.items || []) {
      const curStatus = S2_STATE.eveningUserMap[item.id] || item.status || "unverified";
      const row = document.createElement("div");
      row.className = "list-item";
      row.style.cursor = "pointer";
      const head = document.createElement("div");
      head.className = "card-head";
      const t = document.createElement("span");
      t.textContent = item.title || "";
      const b = document.createElement("span");
      b.className = "pill";
      b.textContent = labels[curStatus] || curStatus;
      head.appendChild(t);
      head.appendChild(b);
      row.appendChild(head);
      row.addEventListener("click", () => {
        const next = order[(order.indexOf(curStatus) + 1) % order.length];
        S2_STATE.eveningUserMap[item.id] = next;
        item.status = next;
        comp.summary = {
          completed: comp.items.filter((i) => i.status === "completed").length,
          deferred_or_paused: comp.items.filter((i) => i.status === "deferred" || i.status === "paused").length,
          unverified: comp.items.filter((i) => i.status === "unverified").length
        };
        renderS2Evening(review, false);
      });
      listEl.appendChild(row);
    }
  }

  const strip = $("s2GoodnightStrip");
  if (strip && review?.goodnight_message) {
    strip.classList.remove("hidden");
    strip.textContent = review.goodnight_message;
    strip.classList.toggle("fallback", review.goodnight_mode !== "cloud_ai");
  }
}

async function loadS2Today() {
  if (!$("s2DailyLifecycleCard")) return;
  const res = await apiFetch("/api/daily/today");
  if (!res.ok || !res.data?.ok) return;
  S2_STATE.prefs = res.data.prefs || null;
  S2_STATE.cycle = res.data.cycle || null;
  S2_STATE.coreTasks = res.data.core_tasks || [];
  S2_STATE.proposal = res.data.adaptive_proposal || null;
  S2_STATE.prevRef = res.data.previous_review_reference || null;

  if (S2_STATE.prefs) {
    if ($("s2LifecycleModePill")) $("s2LifecycleModePill").textContent = `${S2_STATE.prefs.morning_time_kst || "06:30"} 기준`;
    if ($("s2PrefMorning")) $("s2PrefMorning").value = S2_STATE.prefs.morning_time_kst || "06:30";
    if ($("s2PrefEvening")) $("s2PrefEvening").value = S2_STATE.prefs.evening_time_kst || "21:30";
    if ($("s2PrefDndStart")) $("s2PrefDndStart").value = S2_STATE.prefs.dnd_start_kst || "22:30";
    if ($("s2PrefDndEnd")) $("s2PrefDndEnd").value = S2_STATE.prefs.dnd_end_kst || "06:30";
    const emailOn = Boolean(S2_STATE.prefs.channel_prefs?.email_extraction_enabled);
    if ($("s2PrefEmailScope")) $("s2PrefEmailScope").checked = emailOn;
    if ($("s2InboxEmailScopeBadge")) {
      $("s2InboxEmailScopeBadge").textContent = emailOn ? "✉️ 메일 범위 켜짐" : "메일 기본 꺼짐";
    }
  }

  renderS2Morning();
  renderS2Daytime();
}

async function startS2Morning(useAi = true) {
  const res = await apiFetch("/api/daily/morning/start", {
    method: "POST",
    body: JSON.stringify({ use_ai: useAi })
  });
  if (!res.ok || !res.data?.ok) {
    showToast("아침 시작 계획을 불러오지 못했습니다.");
    return;
  }
  S2_STATE.cycle = res.data.cycle;
  S2_STATE.coreTasks = res.data.core_tasks || [];
  renderS2Morning();
  showToast(res.data.reused ? "오늘 이미 시작된 계획을 불러왔습니다." : "☀️ 오늘 하루 시작 계획이 준비되었습니다!");
}

async function decideS2CoreTask(decision) {
  const ct = S2_STATE.coreTasks[0];
  if (!ct?.id) return showToast("먼저 [오늘 하루 시작!] 또는 [후보 가져오기]를 눌러주세요.");
  const res = await apiFetch(`/api/daily/core-task/${ct.id}/decision`, {
    method: "POST",
    body: JSON.stringify({ decision, expected_updated_at: ct.updated_at })
  });
  if (res.status === 409) {
    showToast("다른 기기에서 변경한 내용이 있습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.");
    return loadS2Today();
  }
  if (!res.ok || !res.data?.ok) return showToast("처리에 실패했습니다.");
  S2_STATE.coreTasks[0] = res.data.task;
  renderS2Morning();
  showToast(decision === "reduce" ? "🪶 10분 초경량 버전으로 축소했습니다!" : decision === "approve" ? "✅ 핵심 행동으로 승인되었습니다!" : "⏸ 오늘 핵심 행동을 보류했습니다.");
}

async function updateS2CoreStatus(executionStatus) {
  const ct = S2_STATE.coreTasks[0];
  if (!ct?.id) return showToast("먼저 [오늘 하루 시작!]을 눌러주세요.");
  const res = await apiFetch(`/api/daily/core-task/${ct.id}/status`, {
    method: "POST",
    body: JSON.stringify({ execution_status: executionStatus, user_confirmed: true, expected_updated_at: ct.updated_at })
  });
  if (res.status === 409) {
    showToast("다른 기기에서 변경한 내용이 있습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.");
    return loadS2Today();
  }
  if (!res.ok || !res.data?.ok) return showToast("상태 저장에 실패했습니다.");
  S2_STATE.coreTasks[0] = res.data.task;
  renderS2Morning();
  showToast(`수행 상태 확인됨: ${executionStatus}`);
}

async function updateS2Condition(energyMode) {
  const res = await apiFetch("/api/daily/condition", {
    method: "POST",
    body: JSON.stringify({ energy_mode: energyMode })
  });
  if (!res.ok || !res.data?.ok) return showToast("컨디션 변경에 실패했습니다.");
  S2_STATE.cycle = res.data.cycle;
  S2_STATE.proposal = res.data.proposal;
  renderS2Daytime();
  showToast(`페이스 전환: ${res.data.proposal?.ui_label || energyMode}`);
}

async function runS2GoalCheck(saveAsIdea = false) {
  const activity = String($("s2GoalCheckInput")?.value || "").trim();
  if (!activity) return showToast("지금 활동이나 관심사를 입력해 주세요.");
  const res = await apiFetch("/api/daily/goal-check", {
    method: "POST",
    body: JSON.stringify({ current_activity: activity, save_as_idea: saveAsIdea })
  });
  if (!res.ok || !res.data?.ok) return showToast("목표 점검에 실패했습니다.");
  if ($("s2GoalCheckResult")) {
    $("s2GoalCheckResult").textContent = saveAsIdea
      ? `💡 아이디어 보관함에 저장했습니다! · ${res.data.check?.guidance || ""}`
      : res.data.check?.guidance || "";
  }
  if (saveAsIdea) showToast("💡 D1 메모함에 아이디어를 안전 보관했습니다!");
}

async function submitS2EveningReview(status = "completed") {
  const achEl = $("s2EveningAchieve");
  const nextEl = $("s2EveningNextAction");
  const candEl = $("s2EveningCandidateInput");
  const payload = {
    status,
    user_confirmed_map: S2_STATE.eveningUserMap,
    use_ai: status === "completed"
  };
  if (achEl) payload.achievements_text = String(achEl.value || "").trim();
  if (nextEl) payload.next_day_handoff_note = String(nextEl.value || "").trim();
  if (candEl && String(candEl.value || "").trim()) {
    payload.memory_candidate_text = String(candEl.value || "").trim();
  }

  const res = await apiFetch("/api/daily/evening/review", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  if (!res.ok || !res.data?.ok) return showToast("저녁 리뷰 저장에 실패했습니다.");
  if (res.data.safety_override) {
    if ($("s2GoodnightStrip")) {
      $("s2GoodnightStrip").classList.remove("hidden");
      $("s2GoodnightStrip").textContent = res.data.guidance_text || "";
    }
    return;
  }
  renderS2Evening(res.data.review, true);
  showToast(status === "skipped" ? "⏭ 오늘 리뷰를 건너뛰었습니다 (정상 처리)." : "🌙 오늘 해낸 일과 내일 첫 행동이 저장되었습니다!");
  if (payload.memory_candidate_text) loadMemoryPurposeView(M3_STATE.purposeView);
}

async function loadS2PatternSummary(period = "weekly") {
  const res = await apiFetch(`/api/daily/patterns?period=${encodeURIComponent(period)}`);
  if (!res.ok || !res.data?.ok || !res.data.pattern) {
    showToast("패턴 요약을 불러오지 못했습니다.");
    return;
  }
  const p = res.data.pattern;
  const grid = $("s2PatternMetrics");
  if (grid) {
    grid.innerHTML = "";
    grid.appendChild(s2CreateMetricTile("📅 기록 일수", `${p.metrics?.recorded_days ?? 0}/${p.window_days}일`));
    grid.appendChild(s2CreateMetricTile("☀️ 아침 시작", `${p.metrics?.morning_started_days ?? 0}일`));
    grid.appendChild(s2CreateMetricTile("🌙 저녁 리뷰", `${p.metrics?.evening_completed_days ?? 0}일`));
  }
  if ($("s2PatternInsight")) {
    $("s2PatternInsight").textContent = `${p.gentle_insight || ""} · ${p.non_diagnostic_notice || ""}`;
  }
}

/* --- Feature B: 상담 후 할 일 검토함 (통화/메일 추출 -> 수정 -> 승인 카드 -> 실제 등록) --- */
async function loadS2InboxCandidates() {
  const [candRes, apprRes] = await Promise.all([
    apiFetch("/api/proactive/candidates"),
    apiFetch("/api/approvals?status=pending")
  ]);
  if (apprRes.ok && Array.isArray(apprRes.data?.items)) {
    state.approvals = apprRes.data.items;
    renderApprovals();
  }
  if (!candRes.ok || !candRes.data?.ok) return;
  S2_STATE.inboxCandidates = candRes.data.candidates || [];
  renderS2InboxCandidates();
}

function renderS2InboxCandidates() {
  const listEl = $("s2InboxCandidatesList");
  const countBadge = $("s2InboxCountBadge");
  if (!listEl) return;
  const items = S2_STATE.inboxCandidates || [];
  const pendingCount = items.filter((c) => c.review_status === "pending").length;
  if (countBadge) countBadge.textContent = `대기 ${pendingCount}건 / 전체 ${items.length}건`;

  listEl.innerHTML = "";
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "item-row";
    empty.textContent = "검토 중인 상담 후보가 없습니다. 위 입력란에 통화·메일 문장을 넣고 [후보 추출하기]를 눌러보세요.";
    listEl.appendChild(empty);
    return;
  }

  const pendingApprovalIds = new Set((state.approvals || []).map((a) => a.id));

  for (const c of items.slice(0, 20)) {
    const card = document.createElement("div");
    card.className = "list-item";
    card.style.display = "flex";
    card.style.flexDirection = "column";
    card.style.gap = "6px";

    const head = document.createElement("div");
    head.className = "card-head";
    const badgesWrap = document.createElement("div");
    badgesWrap.className = "s2-chips-row";

    const srcPill = document.createElement("span");
    srcPill.className = "pill";
    srcPill.textContent = c.source_kind === "email_readonly" ? "✉️ 메일" : "📞 통화";
    badgesWrap.appendChild(srcPill);

    const typePill = document.createElement("span");
    typePill.className = "pill";
    typePill.textContent = c.candidate_type === "schedule_candidate" ? "📅 일정 후보" : "✅ 할 일 후보";
    badgesWrap.appendChild(typePill);

    if (c.date_needs_confirmation && c.review_status === "pending") {
      const warnPill = document.createElement("span");
      warnPill.className = "pill warn";
      warnPill.textContent = "⚠️ 제안 날짜 확인 필요";
      badgesWrap.appendChild(warnPill);
    }

    const stPill = document.createElement("span");
    stPill.className = c.review_status === "approved" ? "pill ok" : "pill";
    stPill.textContent =
      c.review_status === "pending"
        ? "검토 대기"
        : c.review_status === "approved"
          ? "승인 카드 연결됨"
          : "거절됨";

    head.appendChild(badgesWrap);
    head.appendChild(stPill);
    card.appendChild(head);

    if (c.review_status === "pending") {
      const titleIn = document.createElement("input");
      titleIn.type = "text";
      titleIn.maxLength = 160;
      titleIn.value = c.title || "";
      titleIn.setAttribute("aria-label", "후보 제목 수정");
      card.appendChild(titleIn);

      const editGrid = document.createElement("div");
      editGrid.className = "s2-cand-edit-grid";

      const typeSel = document.createElement("select");
      const optTask = document.createElement("option");
      optTask.value = "task_candidate";
      optTask.textContent = "✅ 할 일(Task)";
      const optSched = document.createElement("option");
      optSched.value = "schedule_candidate";
      optSched.textContent = "📅 일정(Calendar)";
      typeSel.appendChild(optTask);
      typeSel.appendChild(optSched);
      typeSel.value = c.candidate_type === "schedule_candidate" ? "schedule_candidate" : "task_candidate";

      const dateIn = document.createElement("input");
      dateIn.type = "date";
      dateIn.value = c.due_date_kst || "";
      dateIn.setAttribute("aria-label", "예정일 확정");

      const timeIn = document.createElement("input");
      timeIn.type = "time";
      timeIn.value = c.due_time_kst || "";
      timeIn.setAttribute("aria-label", "예정 시각 확정");

      editGrid.appendChild(typeSel);
      editGrid.appendChild(dateIn);
      editGrid.appendChild(timeIn);
      card.appendChild(editGrid);

      const btnRow = document.createElement("div");
      btnRow.className = "btn-row";
      btnRow.style.flexWrap = "wrap";

      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "btn primary sm";
      approveBtn.textContent = "✓ 수정 확정 · 승인 카드 만들기";
      approveBtn.addEventListener("click", async () => {
        approveBtn.disabled = true;
        await reviewS2InboxCandidate(c.id, "approve", {
          title: titleIn.value,
          candidate_type: typeSel.value,
          due_date_kst: dateIn.value,
          due_time_kst: timeIn.value
        });
        approveBtn.disabled = false;
      });

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "btn outline sm";
      rejectBtn.textContent = "✕ 거절";
      rejectBtn.addEventListener("click", async () => {
        rejectBtn.disabled = true;
        await reviewS2InboxCandidate(c.id, "reject", {});
        rejectBtn.disabled = false;
      });

      btnRow.appendChild(approveBtn);
      btnRow.appendChild(rejectBtn);
      card.appendChild(btnRow);
    } else {
      const summaryLine = document.createElement("div");
      summaryLine.style.fontSize = "12.5px";
      const dateLabel = c.due_date_kst ? ` · ${c.due_date_kst}${c.due_time_kst ? ` ${c.due_time_kst}` : ""}` : " · 기한 미지정";
      summaryLine.textContent = `${c.title || ""}${dateLabel}`;
      card.appendChild(summaryLine);

      if (c.review_status === "approved" && c.approved_approval_id) {
        const execRow = document.createElement("div");
        execRow.className = "btn-row";
        if (pendingApprovalIds.has(c.approved_approval_id)) {
          const finalBtn = document.createElement("button");
          finalBtn.type = "button";
          finalBtn.className = "btn secondary sm";
          finalBtn.textContent = "🚀 승인 카드 확정 → 실제 일정·할 일에 등록";
          finalBtn.addEventListener("click", async () => {
            finalBtn.disabled = true;
            const execRes = await apiFetch(`/api/approvals/${encodeURIComponent(c.approved_approval_id)}/approve`, {
              method: "POST"
            });
            if (execRes.ok && execRes.data?.ok) {
              showToast("✅ 실제 일정·할 일에 안전하게 등록되었습니다!");
              await syncWithBackend();
              await loadS2InboxCandidates();
            } else {
              showToast(`등록 실패 (${execRes.data?.code || execRes.status})`);
              finalBtn.disabled = false;
            }
          });
          execRow.appendChild(finalBtn);
        } else {
          const doneTag = document.createElement("span");
          doneTag.className = "pill ok";
          doneTag.textContent = "✅ 일정·할 일 최종 등록 완료";
          execRow.appendChild(doneTag);
        }
        card.appendChild(execRow);
      }
    }

    listEl.appendChild(card);
  }
}

async function extractS2InboxCandidates() {
  const source = $("s2InboxSource")?.value === "email" ? "email" : "call";
  const text = String($("s2InboxText")?.value || "").trim();
  const counterpart = String($("s2InboxCounterpart")?.value || "").trim();
  const approved = Boolean($("s2InboxAccessApproved")?.checked);

  if (!text) return showToast("추출할 상담 문장을 입력해 주세요.");

  const endpoint = source === "email" ? "/api/proactive/extract/email" : "/api/proactive/extract/call";
  const body =
    source === "email"
      ? {
          source_access_approved: approved,
          email: {
            subject: counterpart || "직접 선택한 메일 메모",
            snippet: text
          }
        }
      : {
          source_access_approved: approved,
          call_meta: { counterpart_label: counterpart || null },
          transcript: text
        };

  const res = await apiFetch(endpoint, {
    method: "POST",
    body: JSON.stringify(body)
  });

  if (!res.ok || !res.data?.ok) {
    const msg =
      res.data?.code === "EMAIL_SCOPE_DISABLED"
        ? "메일 추출 범위가 꺼져 있어요. [🔔 알림·DND] 탭에서 최소 읽기 범위를 먼저 켜주세요."
        : res.data?.code === "SOURCE_ACCESS_NOT_APPROVED"
          ? "출처 접근 승인 체크박스를 먼저 선택해 주세요."
          : res.data?.message || `추출 차단됨 (${res.data?.code || res.status})`;
    return showToast(msg);
  }

  const count = (res.data.candidates || []).length;
  if (count === 0) {
    showToast("추출된 약속·할 일 문장이 없어요. 연락/미팅/확인/예약 같은 행동 표현을 포함해 보세요.");
  } else {
    if ($("s2InboxText")) $("s2InboxText").value = "";
    showToast(`📋 후보 ${count}건을 검토함에 담았습니다! (승인 전 실제 등록 0건)`);
  }
  await loadS2InboxCandidates();
}

async function reviewS2InboxCandidate(candidateId, decision, patch = {}) {
  const res = await apiFetch(`/api/proactive/candidates/${encodeURIComponent(candidateId)}/review`, {
    method: "POST",
    body: JSON.stringify({
      decision,
      ...patch
    })
  });
  if (!res.ok || !res.data?.ok) {
    return showToast(`처리 실패 (${res.data?.code || res.status})`);
  }
  if (decision === "approve") {
    showToast("🪪 1회용 승인 카드가 생성되었습니다! [🚀 실제 일정·할 일에 등록]을 눌러 확정하세요.");
  } else {
    showToast("거절 처리했습니다 (등록 0건).");
  }
  await loadS2InboxCandidates();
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
    $("s2DelivNextTime").textContent = `☀️ ${m} / 🌙 ${e}`;
  }

  if ($("s2DelivLastSent")) {
    if (!ds.has_records || !ds.last_delivery) {
      $("s2DelivLastSent").textContent = "아직 발송 기록이 없어요";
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
      $("s2DelivLastSkipped").textContent = "건너뛴 기록 없음";
    } else {
      $("s2DelivLastSkipped").textContent = `${ds.last_skipped.label_ko} · ${ds.last_skipped.ts_kst}`;
    }
  }

  const listEl = $("s2DelivRecentList");
  if (listEl) {
    listEl.innerHTML = "";
    const recent = ds.recent_diagnostics || [];
    if (recent.length === 0) {
      const empty = document.createElement("div");
      empty.className = "item-row";
      empty.textContent = "아직 발송 기록이 없어요";
      listEl.appendChild(empty);
      return;
    }
    for (const r of recent.slice(0, 6)) {
      const row = document.createElement("div");
      row.className = "list-item";
      const head = document.createElement("div");
      head.className = "card-head";
      const left = document.createElement("span");
      const typeKo = r.event_type === "scheduled_morning"
        ? "☀️ 아침 정시 알림"
        : r.event_type === "scheduled_evening"
          ? "🌙 저녁 정시 알림"
          : `🔔 ${r.event_type}`;
      left.textContent = `${typeKo} · ${r.ts_kst}`;
      const right = document.createElement("span");
      right.className = r.status === "sent" ? "pill ok" : "pill";
      right.textContent = r.label_ko;
      head.appendChild(left);
      head.appendChild(right);
      row.appendChild(head);
      listEl.appendChild(row);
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
  const emailOn = Boolean($("s2PrefEmailScope")?.checked);
  const res = await apiFetch("/api/proactive/prefs", {
    method: "PATCH",
    body: JSON.stringify({
      morning_time_kst: $("s2PrefMorning")?.value || "06:30",
      evening_time_kst: $("s2PrefEvening")?.value || "21:30",
      dnd_start_kst: $("s2PrefDndStart")?.value || "22:30",
      dnd_end_kst: $("s2PrefDndEnd")?.value || "06:30",
      channel_prefs: {
        email_extraction_enabled: emailOn
      }
    })
  });
  if (!res.ok || !res.data?.ok) return showToast("설정 저장에 실패했습니다.");
  S2_STATE.prefs = res.data.prefs;
  if ($("s2LifecycleModePill")) $("s2LifecycleModePill").textContent = `${S2_STATE.prefs.morning_time_kst} 기준`;
  if ($("s2InboxEmailScopeBadge")) {
    $("s2InboxEmailScopeBadge").textContent = emailOn ? "✉️ 메일 범위 켜짐" : "메일 기본 꺼짐";
  }
  showToast("✅ 알림·DND 설정이 저장되었습니다!");
  await loadS2DeliveryStatus();
}

function wireS2DailyLifecycle() {
  const panelMap = {
    morning: ["s2PanelMorning", "☀️ 오늘 하루 시작"],
    daytime: ["s2PanelDaytime", "⚡ 일상 지원 (안 A)"],
    evening: ["s2PanelEvening", "🌙 수고했어, 오늘도"],
    inbox: ["s2PanelInbox", "📋 상담 후 할 일 검토함"],
    prefs: ["s2PanelPrefs", "🔔 알림·DND · 발송 상태"]
  };
  document.querySelectorAll("#s2SubTabs .s2-subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.s2Tab || "morning";
      S2_STATE.subTab = t;
      document.querySelectorAll("#s2SubTabs .s2-subtab").forEach((b) => {
        b.classList.toggle("active", b.dataset.s2Tab === t);
        b.setAttribute("aria-selected", b.dataset.s2Tab === t ? "true" : "false");
      });
      for (const [k, [id, heading]] of Object.entries(panelMap)) {
        $(id)?.classList.toggle("hidden", k !== t);
        if (k === t && $("s2PanelHeading")) $("s2PanelHeading").textContent = heading;
      }
      if (t === "evening") loadS2Evening();
      if (t === "inbox") loadS2InboxCandidates();
      if (t === "prefs") loadS2DeliveryStatus();
    });
  });

  $("btnS2StartMorning")?.addEventListener("click", () => startS2Morning(true));
  $("btnS2StartMorningFallback")?.addEventListener("click", () => startS2Morning(false));
  $("btnS2ImportHandoff")?.addEventListener("click", () => decideS2Handoff("import"));
  $("btnS2SkipHandoff")?.addEventListener("click", () => decideS2Handoff("skip"));
  $("btnS2ApproveCore")?.addEventListener("click", () => decideS2CoreTask("approve"));
  $("btnS2ReduceCore")?.addEventListener("click", () => decideS2CoreTask("reduce"));
  $("btnS2DeferCore")?.addEventListener("click", () => decideS2CoreTask("defer"));
  $("btnS2ExecDone")?.addEventListener("click", () => updateS2CoreStatus("completed"));
  $("btnS2ExecPause")?.addEventListener("click", () => updateS2CoreStatus("paused"));
  $("btnS2GoRecovery")?.addEventListener("click", () => switchTab("recovery"));

  document.querySelectorAll("#s2PaceSegs .s2-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => updateS2Condition(btn.dataset.s2Energy || "normal"));
  });
  $("btnS2AcceptCharge")?.addEventListener("click", () => updateS2Condition("recovery"));
  $("btnS2DismissCharge")?.addEventListener("click", () => {
    S2_STATE.dismissedChargeSuggest = true;
    renderS2Daytime();
  });

  $("btnS2GoalCheck")?.addEventListener("click", () => runS2GoalCheck(false));
  $("btnS2GoalSaveIdea")?.addEventListener("click", () => runS2GoalCheck(true));
  $("btnS2SaveEvening")?.addEventListener("click", () => submitS2EveningReview("completed"));
  $("btnS2SkipEvening")?.addEventListener("click", () => submitS2EveningReview("skipped"));
  $("btnS2PatternWeekly")?.addEventListener("click", () => loadS2PatternSummary("weekly"));
  $("btnS2PatternMonthly")?.addEventListener("click", () => loadS2PatternSummary("monthly"));

  $("btnS2ExtractInbox")?.addEventListener("click", extractS2InboxCandidates);
  $("btnS2RefreshInbox")?.addEventListener("click", loadS2InboxCandidates);

  $("btnS2SavePrefs")?.addEventListener("click", saveS2Prefs);
  $("btnS2RefreshDelivery")?.addEventListener("click", loadS2DeliveryStatus);
  $("btnS2SnoozeMorningSlot")?.addEventListener("click", () => actS2ScheduledSlot("morning", "snooze"));
  $("btnS2DismissMorningSlot")?.addEventListener("click", () => actS2ScheduledSlot("morning", "dismiss"));
  $("btnS2SnoozeEveningSlot")?.addEventListener("click", () => actS2ScheduledSlot("evening", "snooze"));
  $("btnS2DismissEveningSlot")?.addEventListener("click", () => actS2ScheduledSlot("evening", "dismiss"));
}

applyTheme("light");
wireEvents();
wireM3PurposeAndRecovery();
wireS2DailyLifecycle();
renderCalendarViews();
renderGoogleTasksBoard();
scrollTimetableToNow(false);
renderApprovals();
renderChat();
renderRecovery();
renderTimerHistory();
renderM5PkgHistory();
renderNotifications();
updateTelegramNotifBadge(false);
renderMemoryTab();
renderStatus(null);
loadWeather();
syncWithBackend().then(() => {
  loadMemoryPurposeView("direction");
  loadRecoverySessions();
  loadS2Today();
});
setInterval(() => {
  if (state.calendarView === "day") renderTimetable();
}, 60_000);
