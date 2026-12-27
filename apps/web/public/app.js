import { mountTasks } from "./tasks-board.js";
import { mountNow } from "./now-board.js";
import { readWeather, weatherHtml } from "./weather.js";
import { mountCalendar } from "./calendar-board.js";
import { mountMemos } from "./memo-board.js";
import {
  $, apiFetch, boards, escapeHtml, formatMemoTimestampKst, getTodayKstString, MEMORY_CATEGORY_LABEL_MAP,
  readOr, showToast, state
} from "./app-base.js";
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

function getSelectedM5Categories() {
  return Array.from(document.querySelectorAll("#m5CategoryChecks input[data-m5-cat]:checked"))
    .map((el) => el.dataset.m5Cat)
    .filter(Boolean);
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
export async function loadS2DeliveryStatus() {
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
