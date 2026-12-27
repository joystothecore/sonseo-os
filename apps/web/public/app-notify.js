// Notifications: Telegram, the ones to come, and the morning and evening times.
import { $, apiFetch, escapeHtml, readOr, showToast, state } from "./app-base.js";
import { switchTab } from "./app-tabs.js";
import { syncWithBackend } from "./app.js";

export function updateTelegramNotifBadge({ configured = false, sendEnabled = false, killSwitch = false } = {}) {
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

export function renderNotifications() {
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
export async function readNotifications() {
  const nList = await readOr("/api/notifications?status=active");
  if (nList.ok) state.notifications = nList.data.notifications || nList.data.items || [];
  renderNotifications();
}

/* ==================== Stage 2 Daily Life Cycle UI (S2-M1~M3 + Option A) ==================== */
const S2_STATE = {
  prefs: null,
  prefsRead: false,
  deliveryStatus: null
};

export async function loadS2Prefs() {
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

export function wireS2DailyLifecycle() {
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

export function wireNotifications() {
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
}
