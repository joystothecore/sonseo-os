import { mountTasks } from "./tasks-board.js";
import { mountNow } from "./now-board.js";
import { readWeather, weatherHtml } from "./weather.js";
import { mountCalendar } from "./calendar-board.js";
import { mountMemos } from "./memo-board.js";
import { $, apiFetch, boards, escapeHtml, getTodayKstString, showToast, state } from "./app-base.js";
import { switchTab, wireTabs } from "./app-tabs.js";
import { eventMemos, openEventModal, wireEventWindow } from "./app-event.js";
import {
  loadAiCost, readApprovals, renderApprovals, renderChat, renderChatAiControls, restoreChat, wireChat
} from "./app-chat.js";
import {
  loadRecoverySessions, readBriefing, readTimerHistory, recordTimerHistoryOutcome, renderRecovery,
  renderTimerHistory, wireM3PurposeAndRecovery, wireRecovery
} from "./app-recovery.js";
import { loadMemoryPurposeView, wirePurpose } from "./app-purpose.js";
import { readMemories, renderMemoryTab, wireMemory } from "./app-memory.js";
import { wireMemoryEdit } from "./app-memory-edit.js";
import { readSharing, renderM5PkgHistory, wireSharing } from "./app-share.js";
import {
  loadS2Prefs, readNotifications, renderNotifications, updateTelegramNotifBadge, wireNotifications,
  wireS2DailyLifecycle
} from "./app-notify.js";

/**
 * SONSEO OS mobile and PC PWA client
 * Same-origin `/api/*` via Cloudflare Pages Functions Service Binding on *.pages.dev,
 * with clean synthetic offline fallback. Memory-only state (never uses browser storage).
 */

function applyEnergyMode(mode) {
  state.energyMode = mode;
  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.energy === mode);
  });
  boards.tasks.setEnergy(mode);
  boards.calendar?.render();
}

function formatHHMMFromMinutes(totalMin) {
  const clamped = Math.max(0, Math.min(1439, Math.floor(totalMin)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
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
  boards.nowCard?.setWeather(w.now.art);
  body.innerHTML = weatherHtml(w);
  return w.from;
}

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
    boards.nowCard?.refresh();
    return uncover();
  }
  $("boot").dataset.failed = "";
  $("bootText").textContent = navigator.onLine === false
    ? "인터넷이 끊겨 있어요. 연결되면 바로 열어 줄게요."
    : "서버에 연결하지 못했어요.";
}

function setBadge(text, live) {
  for (const id of ["connectionBadge", "sidebarConnectionBadge"]) {
    const el = $(id);
    if (!el) continue;
    el.textContent = text;
    el.className = `conn-badge ${live ? "live" : "demo"}`;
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
export async function readForTab(tab) {
  if (!state.liveConnected || !unread.delete(tab)) return;
  const results = await Promise.allSettled(FOR_TAB[tab]());
  if (results.some((r) => r.status === "rejected")) unread.add(tab);
}

export async function syncWithBackend() {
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
    state.hadLiveConnection = true;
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
    const first = Promise.allSettled([boards.tasks.load(), boards.nowCard?.refresh()]);
    first.then(() => {
      uncover();
      // Read ahead, so the calendar is there when its tab is opened.
      if (state.activeTab !== "calendar") boards.calendar?.load();
    });
    // The list says itself when it is still being read, so a slow Google does not hold the app.
    setTimeout(uncover, 2500);
    if (state.activeTab === "calendar") boards.calendar?.load();
    await Promise.allSettled([
      first,
      readApprovals(),
      boards.memoBoard?.load(),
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
  if (!state.hadLiveConnection) boards.tasks.connectionChecked();
  setBadge(state.hadLiveConnection ? "연결 끊김" : DEMO_HOST ? "합성" : "연결 안 됨", false);
  state.aiServerAvailable = false;
  state.geminiPaidAvailable = false;
  renderChatAiControls();
  renderStatus(null);
  bootFailed();
  return false;
}

function wireEvents() {
  document.querySelectorAll("[data-open-modal]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.openModal).showModal());
  });
  $("btnGarden").addEventListener("click", () => boards.nowCard?.openGarden());
  $("btnWishes").addEventListener("click", () => boards.nowCard?.openWishes());

  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.energy !== state.energyMode) switchTab("today");
      boards.nowCard.askEnergy(btn.dataset.energy);
    });
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.closeModal).close());
  });

  $("btnStartNowFive")?.addEventListener("click", () => boards.nowCard?.startFiveMin());
  $("dockBtnStartNowFive")?.addEventListener("click", () => boards.nowCard?.startFiveMin());

  document.querySelectorAll("dialog.modal").forEach((dlg) => {
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  $("backendConfigForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.apiBase = $("apiBaseInput").value.trim().replace(/\/+$/, "");
    state.devJwt = $("devJwtInput").value.trim();
    const ok = await syncWithBackend();
    if (ok) $("connectModal").close();
    showToast(ok ? "연결했어요" : "연결하지 못했어요. 주소와 JWT를 확인해 주세요");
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
}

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
  $("weatherDetailBody").addEventListener("click", async (e) => {
    const button = e.target.closest("[data-locate]");
    if (!button) return;
    button.disabled = true;
    const from = await loadWeather(true);
    if (from === "seoul")
      $("weatherDetailBody").querySelector("[data-locate]").insertAdjacentHTML("afterend", `<p class="wx-note" role="status">위치를 읽지 못했어요. 폰 설정에서 이 앱의 위치를 허용해 주세요.</p>`);
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  boards.tasks = mountTasks(
    $("googleTasksCard"),
    apiFetch,
    () => state.liveConnected,
    () => {},
    info => boards.nowCard?.onTasksComplete(info)
  );
  boards.nowCard = mountNow({
    cardHost: $("nowFocusCard"),
    overlayHost: $("nowOverlays"),
    tasks: boards.tasks,
    api: apiFetch,
    connected: () => state.liveConnected,
    onNavigateChat: () => switchTab("chat", "right"),
    onNavigateToday: () => switchTab("today"),
    onNavigateTasks: () => switchTab("tasks"),
    onNavigateRecovery: () => switchTab("recovery"),
    onNavigateCalendar: () => {
      boards.calendar.aim(boards.calendar.today());
      switchTab("calendar");
    },
    onNavigateMemo: () => {
      switchTab("memo");
      boards.memoBoard.compose();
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
  boards.calendar = mountCalendar($("calendarCard"), {
    api: apiFetch,
    connected: () => state.liveConnected,
    tasks: boards.tasks,
    day: { stats: boards.nowCard.dayStats, task: boards.nowCard.currentTask, garden: boards.nowCard.openGarden },
    energy: () => state.energyMode,
    onOpenEvent: (evt) => openEventModal(evt),
    demoEvents: () => (demoOn ? state.events : []),
    onEventsChanged: () => boards.nowCard.refresh()
  });
  boards.memoBoard = mountMemos($("memoCard"), {
    api: apiFetch,
    base: () => state.apiBase,
    auth: () => (state.devJwt ? { "cf-access-jwt-assertion": state.devJwt } : {}),
    connected: () => state.liveConnected,
    demo: () => demoOn && !state.liveConnected,
    onChange: (memos) => { state.savedMemos = memos; },
    onRegistered: async () => {
      await boards.tasks.load();
      boards.nowCard.refresh();
    }
  });
  $("dayStartForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = e.submitter || e.target.querySelector("button");
    const [h, m] = $("dayStartInput").value.split(":").map(Number);
    button.disabled = true;
    try {
      const result = await boards.nowCard.saveDayStart(h * 60 + m);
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
  wireTabs();
  wireEventWindow();
  wireChat();
  wireRecovery();
  wirePurpose();
  wireMemory();
  wireMemoryEdit();
  wireSharing();
  wireNotifications();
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
