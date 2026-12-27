// Moving between the tabs: the menus, a swipe, and the name at the top.
import { $, boards, showToast, state } from "./app-base.js";
import { loadS2DeliveryStatus } from "./app-notify.js";
import { readForTab } from "./app.js";

const TAB_ORDER = ["today", "tasks", "calendar", "memo", "status"];
// Screens without their own place in the menu light up the tab they open from.
const TAB_PARENT = { chat: "today", recovery: "today", memory: "status", share: "status", notify: "status" };

export function switchTab(tabName, direction = null) {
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
  if (tabName === "today") boards.nowCard?.showToday();
  if (tabName !== "tasks") boards.tasks.setEnergy(state.energyMode);
  if (tabName === "calendar") boards.calendar?.show();
  if (tabName === "memo") boards.memoBoard?.show();
  if (tabName === "notify") loadS2DeliveryStatus();
  readForTab(tabName);
  if (tabName === "chat") $("chatMessages").scrollTop = $("chatMessages").scrollHeight;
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

export function wireTabs() {
  document.querySelectorAll(".nav-btn, .side-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll("[data-go-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.goTab));
  });
  for (const logo of document.querySelectorAll("[data-home]")) wireLogo(logo);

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
