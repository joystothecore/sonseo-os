import { addAfter } from "./now-after.js";
import { addFinish } from "./now-finish.js";
import { addHate } from "./now-hate.js";
import { CARD_HTML, OVERLAY_HTML } from "./now-html.js";
import { addStore } from "./now-store.js";
import { addSync } from "./now-sync.js";
import { addTime } from "./now-time.js";
import { addTimer } from "./now-timer.js";
import { addView } from "./now-view.js";
import { addWords } from "./now-words.js";
import { mountOverdue } from "./overdue-board.js";
import { mountPhoneAlarm } from "./phone-alarm.js";
import { mountPhoneUpdate } from "./phone-update.js";
import { mountReplan } from "./replan-board.js";
import { getDayStart } from "./tasks-model.js";
import { mountSky } from "./sky.js";
import { mountSuggest } from "./suggest-board.js";
import { mountToday } from "./today-board.js";
import {
  gardenQueryFrom,
  liveTasks,
  nowKstHHMM,
  pickQueue,
  resumeRun,
  todayKst,
  runsToday,
  todayTopTasks,
} from "./now-model.js";

export function mountNow({
  cardHost,
  overlayHost,
  tasks,
  api: rawApi,
  connected: isConnected,
  onNavigateChat = () => {},
  onNavigateToday = () => {},
  onNavigateTasks = () => {},
  onNavigateRecovery = () => {},
  onNavigateCalendar = () => {},
  onNavigateMemo = () => {},
  onOpenWeather = () => {},
  suggestAi = () => false,
  onOpenEvent = () => {},
  onEnergy = () => {},
  eventNote = () => "",
  demoEvents = () => [],
  onFiveEnd = () => {},
  onDayStart = () => {},
  lockBackground = (locked) => {
    const shell = document.querySelector(".app-shell");
    if (shell) shell.inert = locked;
    document.documentElement.style.overflow = locked ? "hidden" : "";
  },
  nowFn = () => Date.now(),
  storage = (() => { try { return globalThis.localStorage; } catch { return null; } })(),
  uuid = () => crypto.randomUUID(),
}) {
  // Once live, a lost connection must not fall back to demo records.
  let live = false;
  const connected = () => (live = live || Boolean(isConnected()));
  // apiFetch rejects on network errors and timeouts; treat those as "no answer".
  const api = async (path, opts) => {
    try {
      return await rawApi(path, opts);
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  };

  const cardRoot = cardHost.attachShadow({ mode: "open" });
  const ovRoot = overlayHost.attachShadow({ mode: "open" });
  const $c = (id) => cardRoot.getElementById(id);
  const $o = (id) => ovRoot.getElementById(id);

  cardRoot.innerHTML = CARD_HTML;
  ovRoot.innerHTML = OVERLAY_HTML;

  // What the parts share: the app's tools, the screen, and each part's own state and functions.
  const hub = {
    tasks, onNavigateToday, onNavigateRecovery, onFiveEnd, onDayStart, lockBackground, nowFn,
    storage, uuid, connected, api, ovRoot, $c, $o, say, buzz, readyAudio, ringBell,
  };
  addStore(hub);
  addSync(hub);
  addTimer(hub);
  addFinish(hub);
  addAfter(hub);
  addHate(hub);
  addTime(hub);
  addWords(hub);
  addView(hub);

  let awayAt = 0;
  let toastTimer = null;
  let toastUndo = null;
  let audioCtx = null;
  let shownDay = todayKst(nowFn());

  function say(text, undoFn = null, hold = false) {
    toastUndo = undoFn;
    const el = $o("toast");
    el.firstChild.textContent = text;
    el.lastChild.hidden = !undoFn;
    el.hidden = false;
    clearTimeout(toastTimer);
    if (!hold) toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }
  $o("toast").lastChild.onclick = () => {
    const fn = toastUndo;
    $o("toast").hidden = true;
    fn?.();
  };

  function buzz(pattern = 8) {
    try {
      navigator.vibrate?.(pattern);
    } catch {}
  }

  function readyAudio() {
    try {
      if (typeof AudioContext !== "undefined") {
        audioCtx = audioCtx || new AudioContext();
        audioCtx.resume?.();
      }
    } catch {}
  }

  function ringBell() {
    // Off screen, the phone rings for the timer.
    if (hub.alarm.on && document.hidden) return;
    buzz([200, 120, 200]);
    try {
      if (!audioCtx) return;
      [659, 880].forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const v = audioCtx.createGain();
        const t = audioCtx.currentTime + i * 0.28;
        o.frequency.value = f;
        v.gain.setValueAtTime(0.0001, t);
        v.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
        v.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
        o.connect(v).connect(audioCtx.destination);
        o.start(t);
        o.stop(t + 0.75);
      });
    } catch {}
  }

  hub.replan = mountReplan({
    tasks, api, storage, now: nowFn, say, render: hub.render, startFiveMin: hub.startFiveMin, card: $c, overlay: $o,
    reset() { hub.pass = []; hub.L.timer.last = null; hub.persistLocal(); hub.overdue.picks.clear(); },
    picks: () => hub.overdue.picks,
  });
  hub.overdue = mountOverdue({
    tasks, now: nowFn, say, buzz, render: hub.render, overlay: $o, openReplan: () => hub.replan.open(),
    goHome() {
      onNavigateToday();
      hub.render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
    },
    goList() {
      showTasks(3);
      hub.render();
    },
  });
  hub.front = null;
  hub.daily = mountToday({
    card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, buzz, render: hub.render, overdue: hub.overdue,
    onEnergy, onNavigateCalendar, onNavigateMemo, onOpenEvent, eventNote, demoEvents,
    view: () => hub.currentView,
    start(id) {
      hub.pass = hub.pass.filter((p) => p !== id);
      hub.front = null;
      hub.beginRun(id);
    },
    async bringForward(id, today) {
      const task = tasks.replan.find(id);
      if (!task) return;
      if (!task.d || !runsToday(task, today)) {
        const r = await tasks.setDueDate(id, today);
        if (!r.ok) return say("오늘로 옮기지 못했어요");
      }
      hub.pass = hub.pass.filter((p) => p !== id);
      hub.front = id;
      hub.render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
    },
  });
  hub.suggest = mountSuggest({
    card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, render: hub.render,
    mode: () => hub.daily.mode(),
    aiReady: () => connected() && suggestAi(),
    bringForward(id) {
      hub.pass = hub.pass.filter((p) => p !== id);
      hub.front = id;
      scrollTo(0, 0);
    },
    letGo(id) {
      if (hub.front === id) hub.front = null;
    },
  });
  const sky = mountSky({ canvas: $c("sky"), frame: $c("frm"), shade: $c("shd"), nowFn });
  $c("wth").onclick = () => onOpenWeather();
  // A tapped notice brings its task to the front; "go" starts it as well.
  // The widget on the home screen opens the today tab, then what its button promised.
  let called = null;
  async function answer(action) {
    called = action;
    const { act, widget } = action;
    if (widget) {
      onNavigateToday();
      hub.alarm.close();
      scrollTo(0, 0);
      if (act === "today") return;
    }
    const loaded = () => {
      const { liveMode, initialLoaded, blocked } = tasks.getState();
      return connected() && liveMode && initialLoaded && !blocked;
    };
    const find = () => liveTasks(tasks.getState().items).find((x) => x.id === action.id);
    // A closed app has just started and may still be connecting.
    for (let i = 0; i < 60 && !loaded(); i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (called !== action) return;
    }
    // Wait for the newest timer: starting on an old one would be undone as a conflict.
    for (let i = 0, seq; i < 3 && hub.readSeq !== seq; i++) {
      seq = hub.readSeq + 1;
      await hub.refreshFromServer();
    }
    if (action.id && !find()) await tasks.load();
    if (called !== action) return;
    called = null;
    if (!loaded()) return say("할 일을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요");
    // A timer that is already on comes before any other button of the widget.
    const running = widget && act !== "rest" && hub.L.timer.run;
    if (act === "run" && !running) return;
    if (widget && action.id && !running) {
      const { items, chk } = tasks.getState();
      const now = nowFn();
      if (!pickQueue(items, chk, nowKstHHMM(now), todayKst(now)).some((x) => x.id === action.id))
        return say("이미 끝냈거나 옮긴 일이에요");
    }
    if (action.id && !running && !find()) return say("이미 끝냈거나 옮긴 일이에요");
    onNavigateToday();
    hub.alarm.close();
    hub.replan.close();
    hub.overdue.close();
    clearTimeout(hub.countdownTimer);
    hub.countCancel = null;
    for (const d of ovRoot.querySelectorAll("dialog[open]")) d.close();
    hub.stopCatVideo();
    if (act === "rest") return hub.daily.ask("rest");
    if (running) {
      if (hub.L.timer.peek) {
        hub.L.timer.peek = false;
        hub.queueStateChange(["timer"]);
      }
      return hub.render();
    }
    hub.pass = hub.pass.filter((id) => id !== action.id);
    const same = hub.L.timer.run?.id === action.id;
    hub.L.timer.aft = hub.L.timer.play = hub.L.timer.won = null;
    hub.L.timer.peek = false;
    if (same) {
      hub.L.timer.run = resumeRun(hub.L.timer.run, nowFn());
    } else {
      hub.endFive("incomplete");
      hub.holdRun();
      if (act === "go" && !widget) return hub.beginRun(action.id);
      hub.front = action.id;
    }
    hub.queueStateChange(["timer"]);
    hub.render();
    scrollTo(0, 0);
    hub.lounge = null;
    if (!same) $c("big").focus({ preventScroll: true });
    if (!widget) return;
    if (act === "five") return hub.startFiveMin(action.id);
    if (act === "hate") return $c("hate").onclick();
    hub.countIn(hub.currentView.step?.t ?? hub.currentView.task.t, () => {
      hub.front = null;
      hub.beginRun(action.id);
    });
  }
  hub.alarm = mountPhoneAlarm({ overlay: $o, line: $c("alr"), say, buzz, render: hub.render, act: answer });
  mountPhoneUpdate({ line: $c("upl"), buzz });
  function showTasks(tab) {
    tasks.showList(tab);
    onNavigateTasks();
    scrollTo(0, 0);
  }
  tasks.onReview(() => {
    hub.restart();
    hub.overdue.open("list");
  });

  // Event wiring
  $c("fin").onclick = () => {
    buzz();
    readyAudio();
    const tState = tasks.getState();
    if (tState.liveMode && (!tState.initialLoaded || tState.blocked)) {
      tasks.load();
      return;
    }
    if ($c("now").classList.contains("bk")) {
      if (hub.lastSeen === null) return void hub.replan.open();
      hub.restart();
      if (hub.overdue.count()) return hub.overdue.open();
      hub.render();
      scrollTo(0, 0);
      return;
    }
    if (hub.L.timer.aft) {
      hub.L.timer.aft.peek = false;
      hub.queueStateChange(["timer"]);
      hub.render();
      return;
    }
    if (hub.L.timer.play) {
      hub.L.timer.play = null;
      hub.queueStateChange(["timer"]);
      hub.render();
      return;
    }
    if (hub.L.timer.run && hub.L.timer.peek) {
      hub.L.timer.peek = false;
      hub.L.timer.run = resumeRun(hub.L.timer.run, nowFn());
      hub.queueStateChange(["timer"]);
      hub.render();
      $o("fb").focus({ preventScroll: true });
      return;
    }
    hub.L.timer.peek = false;
    const own = hub.instead?.fin?.[1];
    if (own === "cat") return hub.openLounge();
    if (own === "five") return hub.startFiveMin(hub.currentView.task.id);
    if (own && own !== "add") return own();
    if (!hub.currentView?.task) {
      tasks.edit?.(null);
      return;
    }
    hub.front = null;
    hub.beginRun(hub.currentView.task.id);
  };

  $c("other").onclick = () => {
    if (hub.instead?.other) return hub.instead.other[1]();
    if (!hub.currentView?.task) return;
    hub.pass.push(hub.currentView.task.id);
    hub.L.timer.last = hub.front = null;
    hub.render();
  };

  $c("til").onclick = (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    buzz();
    showTasks(Number(b.dataset.go));
  };

  $c("big").onclick = () => {
    if (hub.currentView?.task) tasks.edit?.(hub.currentView.task.id);
  };

  // Garden, forest and mountain: their file is read the first time they are opened.
  let garden = null;
  async function openGarden() {
    try {
      const { mountGarden } = await import("./garden-board.js");
      garden ||= mountGarden($o("gar"), {
        getToday: () => todayKst(nowFn()),
        getStats: (today) => ({ done: hub.getDoneToday(), left: todayTopTasks(tasks.getState().items, today).length }),
        load: async (today) => {
          if (!connected()) return [];
          const res = await api(`/api/now?from=${gardenQueryFrom(today)}&to=${today}`, { timeoutMs: 15000 });
          return res?.ok && res.data?.ok && Array.isArray(res.data.days) ? res.data.days : null;
        },
      });
    } catch {
      return say("정원을 열지 못했어요. 잠시 뒤에 다시 눌러 주세요");
    }
    await garden.open();
  }
  $c("pl").onclick = openGarden;
  $c("openChat").onclick = () => onNavigateChat();

  window.addEventListener?.("message", hub.onYoutubeMessage);
  window.addEventListener?.("resize", () => {
    garden?.draw();
  });

  // Timers & lifecycle
  const interval = setInterval(() => {
    hub.tick();
  }, 500);
  const minuteInterval = setInterval(() => {
    if (shownDay !== todayKst(nowFn())) {
      shownDay = todayKst(nowFn());
      hub.serverDoneToday = 0;
      hub.serverPostponed = 0;
      hub.refreshFromServer();
      hub.daily.load();
    }
    hub.render();
  }, 60_000);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      awayAt = nowFn();
      hub.front = null;
      return;
    }
    if (awayAt && nowFn() - awayAt > 5000 && hub.L.timer.run && !hub.L.timer.run.hz) {
      $o("back").hidden = false;
    }
    hub.visit();
    hub.refreshFromServer();
    hub.daily.load();
    hub.fetchSplit();
  });

  // An app left open counts as opened again on the first touch of another day.
  document.addEventListener("pointerdown", () => {
    if (hub.visitDay && hub.visitDay !== todayKst(nowFn())) hub.visit();
  });

  window.addEventListener?.("online", () => {
    hub.visit();
    hub.refreshFromServer();
  });

  tasks.subscribe(() => {
    hub.checkMissingRunningTask();
    hub.render();
  });

  onDayStart(getDayStart());
  tasks.replan.refresh();
  hub.render();
  hub.visit();
  if (connected()) hub.refreshFromServer();

  return {
    saveDayStart: hub.saveDayStart,
    showToday: hub.render,
    askEnergy: hub.daily.ask,
    refresh() {
      hub.visit();
      hub.daily.load();
      return hub.refreshFromServer();
    },
    startFiveMin: hub.startFiveMin,
    openGarden,
    openWishes: hub.openWishes,
    dayStats: () => ({ done: hub.getDoneToday(), left: todayTopTasks(tasks.getState().items, todayKst(nowFn())).length }),
    currentTask: () => hub.currentView?.task?.id ?? null,
    onTasksComplete: hub.onTasksComplete,
    setWeather(kind) {
      hub.weather = kind;
      hub.render();
    },
    destroy() {
      hub.replan.destroy();
      hub.daily.destroy();
      sky.destroy();
      clearInterval(interval);
      clearInterval(minuteInterval);
      clearTimeout(hub.countdownTimer);
      clearTimeout(toastTimer);
      clearTimeout(hub.flushTimer);
      hub.stopCatVideo();
      window.removeEventListener?.("message", hub.onYoutubeMessage);
    },
  };
}
