import { addAfter } from "./now-after.js";
import { addFinish } from "./now-finish.js";
import { addHate } from "./now-hate.js";
import { CARD_HTML, OVERLAY_HTML, optBtn } from "./now-html.js";
import { addStore } from "./now-store.js";
import { addSync } from "./now-sync.js";
import { addTime } from "./now-time.js";
import { addTimer } from "./now-timer.js";
import { mountOverdue } from "./overdue-board.js";
import { moment } from "./overdue-model.js";
import { mountPhoneAlarm, phoneView } from "./phone-alarm.js";
import { mountPhoneUpdate } from "./phone-update.js";
import { mountReplan } from "./replan-board.js";
import { getDayStart, group, setFinishedSteps } from "./tasks-model.js";
import { artLabel, artNames, artOf, plantImage } from "./pixel-ui.js";
import * as PX from "./pixel-plants.js";
import { isNight, mountSky } from "./sky.js";
import { mountSuggest } from "./suggest-board.js";
import { mountToday } from "./today-board.js";
import {
  DEFAULT_REWARD,
  MAX_WISHES,
  cleanWishes,
  dueText,
  esc,
  formatHeaderDate,
  gardenQueryFrom,
  hm,
  learnWant,
  liveTasks,
  nowKstHHMM,
  pickCurrent,
  pickQueue,
  pickWish,
  plantText,
  safeHttpUrls,
  stripHttpUrls,
  resumeRun,
  todayKst,
  runsToday,
  todayTopTasks,
} from "./now-model.js";

function paintCanvas(canvas, grid, at = 0, top = 0) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  for (let i = 0; i < grid.d.length; i++) {
    const k = grid.d[i];
    if (!k) continue;
    ctx.fillStyle = PX.C[k];
    ctx.fillRect(at + (i % grid.w), top + Math.floor(i / grid.w), 1, 1);
  }
}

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
    tasks, onNavigateToday, onNavigateRecovery, onFiveEnd, onDayStart, nowFn, storage, uuid,
    connected, api, ovRoot, $c, $o, say, buzz, readyAudio, ringBell, finText, render,
  };
  addStore(hub);
  addSync(hub);
  addTimer(hub);
  addFinish(hub);
  addAfter(hub);
  addHate(hub);
  addTime(hub);

  let weather = "";
  let currentKey = "";
  hub.currentView = null;
  let plantKey = "";
  hub.plantFile = "/assets/icons/plant-1.svg";
  // The phone notice carries the plant as a picture, so it is also painted off screen.
  const plantCanvas = Object.assign(document.createElement("canvas"), { width: 32, height: 42 });
  // What the today tab puts on the card in place of the usual task.
  hub.instead = null;
  let awayAt = 0;
  let toastTimer = null;
  let toastUndo = null;
  hub.pass = [];
  let audioCtx = null;
  let shownDay = todayKst(nowFn());
  let wishDraft = [];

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
    if (alarm.on && document.hidden) return;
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

  function finText(text, can = false) {
    $c("fit").textContent = text;
    $c("fic").hidden = !can;
  }

  function renderPlant(done, left, own = {}) {
    const info = { ...plantText(done, left) };
    if (own.title) info.title = own.title;
    if (own.text) info.subtitle = own.text;
    hub.plantFile = `/assets/icons/plant-${plantImage(info.stage, info.full)}.svg`;
    for (const img of ovRoot.querySelectorAll("img[data-plant]"))
      if (!img.src.endsWith(hub.plantFile)) img.src = hub.plantFile;
    const src = `/assets/icons/plant-${own.stage === 0 ? 1 : plantImage(info.stage, info.full)}.svg`;
    if (!$c("pli").src.endsWith(src)) $c("pli").src = src;
    const key = `${done}/${info.total}`;
    if (plantKey !== key) {
      plantKey = key;
      const sprite = PX.sprite(info.stage, info.full, 1);
      plantCanvas.getContext("2d")?.clearRect(0, 0, 32, 42);
      paintCanvas(plantCanvas, sprite);
    }
    $c("plt").textContent = info.title;
    $c("pls").textContent = info.subtitle;
    $c("pl").setAttribute("aria-label", `${info.title}, ${info.subtitle}, 정원 보기`);
  }

  hub.replan = mountReplan({
    tasks, api, storage, now: nowFn, say, render, startFiveMin: hub.startFiveMin, card: $c, overlay: $o,
    reset() { hub.pass = []; hub.L.timer.last = null; hub.persistLocal(); overdue.picks.clear(); },
    picks: () => overdue.picks,
  });
  const overdue = mountOverdue({
    tasks, now: nowFn, say, buzz, render, overlay: $o, openReplan: () => hub.replan.open(),
    goHome() {
      onNavigateToday();
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
    },
    goList() {
      showTasks(3);
      render();
    },
  });
  let front = null;
  const daily = mountToday({
    card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, buzz, render, overdue,
    onEnergy, onNavigateCalendar, onNavigateMemo, onOpenEvent, eventNote, demoEvents,
    view: () => hub.currentView,
    start(id) {
      hub.pass = hub.pass.filter((p) => p !== id);
      front = null;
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
      front = id;
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
    },
  });
  const suggest = mountSuggest({
    card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, render,
    mode: () => daily.mode(),
    aiReady: () => connected() && suggestAi(),
    bringForward(id) {
      hub.pass = hub.pass.filter((p) => p !== id);
      front = id;
      scrollTo(0, 0);
    },
    letGo(id) {
      if (front === id) front = null;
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
      alarm.close();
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
    alarm.close();
    hub.replan.close();
    overdue.close();
    clearTimeout(hub.countdownTimer);
    hub.countCancel = null;
    for (const d of ovRoot.querySelectorAll("dialog[open]")) d.close();
    hub.stopCatVideo();
    if (act === "rest") return daily.ask("rest");
    if (running) {
      if (hub.L.timer.peek) {
        hub.L.timer.peek = false;
        hub.queueStateChange(["timer"]);
      }
      return render();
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
      front = action.id;
    }
    hub.queueStateChange(["timer"]);
    render();
    scrollTo(0, 0);
    hub.lounge = null;
    if (!same) $c("big").focus({ preventScroll: true });
    if (!widget) return;
    if (act === "five") return hub.startFiveMin(action.id);
    if (act === "hate") return $c("hate").onclick();
    hub.countIn(hub.currentView.step?.t ?? hub.currentView.task.t, () => {
      front = null;
      hub.beginRun(action.id);
    });
  }
  const alarm = mountPhoneAlarm({ overlay: $o, line: $c("alr"), say, buzz, render, act: answer });
  mountPhoneUpdate({ line: $c("upl"), buzz });
  function showTasks(tab) {
    tasks.showList(tab);
    onNavigateTasks();
    scrollTo(0, 0);
  }
  tasks.onReview(() => {
    hub.restart();
    overdue.open("list");
  });

  function render() {
    // The day start is stored per account, so read it before anything asks for today.
    hub.syncStorageKey();
    const now = nowFn();
    const today = todayKst(now);
    const nowHHMM = nowKstHHMM(now);
    const tState = tasks.getState();

    const unavailableTasks = tState.liveMode && (!tState.initialLoaded || tState.blocked);
    const inUse = !!(hub.L.timer.run || hub.L.timer.won || hub.L.timer.aft || hub.L.timer.play || $o("cnt").open);
    setFinishedSteps(hub.L.timer.steps);
    const back = hub.lastSeen !== null && !unavailableTasks && !inUse;
    const rp = hub.replan.sync(tState, today, inUse || back);
    // Days away come first, then today's tasks whose time has passed.
    // A task called up by its notice stays in front until the app is left.
    // Low energy and rest days ask for nothing that was missed.
    const mode = daily.mode();
    const greet = !front && mode === "normal" && (back || rp.greet);
    if (mode !== "normal") $c("rps").hidden = true;
    $c("now").classList.toggle("bk", greet);
    $c("now").classList.toggle("pl", Boolean(hub.L.timer.play));
    $c("nd").textContent = greet ? "" : formatHeaderDate(today);
    $c("wti").src = `/assets/icons/${/^(cloud|rain|snow)$/.test(weather) ? `weather-${weather}` : isNight(now) ? "moon" : "sun"}.svg`;
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      pass: hub.pass,
      last: hub.L.timer.last,
      runId: hub.L.timer.run?.id || front,
      stepsMap: hub.L.timer.steps,
      nowHHMM,
      today,
    });
    hub.pass = view.pass;
    hub.currentView = view;
    if (!view.task) front = null;

    const todayLeft = todayTopTasks(tState.items, today).length;
    const todayDone = hub.getDoneToday();
    const reviewing = overdue.sync(inUse || rp.open);
    ovRoot.host.toggleAttribute("data-overdue", reviewing);
    const x = view.task;
    const step = view.step;
    const later = view.later;
    daily.update({
      greet,
      busy: inUse,
      done: todayDone,
      chosen: Boolean(front),
      ready: !unavailableTasks && (!connected() || tState.liveMode),
    });
    hub.instead =
      unavailableTasks || greet || inUse || front
        ? null
        : daily.card({ task: x, title: step?.t ?? x?.t, left: todayLeft, done: todayDone });
    // Nothing left today: say whether something was done, and offer what is written down.
    const idle =
      !unavailableTasks && !greet && !inUse && !front && !x && !todayLeft && mode !== "rest" && !hub.instead?.big && !rp.finished && !rp.open;
    const counted = !connected() || (hub.serverAvailable && hub.countedDay === today);
    if (idle && counted) {
      const text = mode === "low" ? todayDone && "이만하면 충분해요" : todayDone ? "이제 마음 편히 쉬어도 돼요" : "화분은 그대로 있어요";
      if (text) hub.instead = { ...hub.instead, plant: { ...hub.instead?.plant, text } };
    }
    suggest.sync(idle && !reviewing);
    renderPlant(todayDone, todayLeft, hub.instead?.plant);
    $c("other").textContent = "다른 일";
    $c("hate").textContent = "하기 싫어";
    const didMin = x && hub.L.timer.ms[x.id] ? Math.floor(hub.L.timer.ms[x.id] / 60_000) : -1;

    if (unavailableTasks) {
      $c("nh").textContent = "오늘";
      $c("why").textContent = "";
      $c("big").textContent = !tState.initialLoaded
        ? "할 일을 불러오고 있어요"
        : "할 일 연결을 점검해 주세요";
      $c("big").className = "long";
      $c("big").disabled = true;
      $c("sub").textContent = tState.initialLoaded
        ? "마지막 목록으로 대기 중이에요. 연결이 돌아오면 다시 불러올게요."
        : "잠시만 기다려 주세요.";
      $c("g1").innerHTML = "";
      finText("다시 불러오기");
      $c("other").hidden = true;
      $c("hate").hidden = true;
    } else {
      $c("nh").textContent = !x ? "오늘" : later ? "다음" : "지금";
      const big = !x ? (rp.finished ? "오늘은 여기까지예요" : !idle || (counted && todayDone) ? "할 일을 다 했어요" : "오늘 할 일이 없어요") : step ? step.t : x.t;
      const whyParts = !x
        ? idle && counted ? [todayDone ? `오늘 ${todayDone}개 해냈어요` : "비어 있는 날이에요"] : []
        : step
          ? [
              later ? `${x.time}부터` : "",
              x.t,
              `${view.totalSteps}단계 중 ${view.doneSteps + 1}단계`,
            ].filter(Boolean)
          : [
              x.time ? (later ? `${x.time}부터` : x.time) : "",
              x.rank ? `${x.rank}순위` : "",
              dueText(x, today),
            ].filter(Boolean);
      if (didMin > 0) whyParts.push(`${didMin}분 했어요`);
      $c("why").textContent = whyParts.join(", ");
      $c("big").textContent = big;
      $c("big").className = big.length > 18 ? "long" : "";
      $c("big").disabled = !x;
      $c("big").setAttribute("aria-label", x ? `${big}, 열어서 수정` : big);
      $c("sub").textContent = !x
        ? todayLeft
          ? "체크한 할 일은 PUSH를 눌러야 완료돼요."
          : "쉬어도 되고, 더 해도 돼요."
        : step
          ? ""
          : view.totalSteps && !view.remainingSteps
            ? "단계를 모두 끝냈어요. 완료를 누르면 마무리돼요."
            : stripHttpUrls(x.m || "");
      const wishText = x ? pickWish(hub.L.wishes, x.t) : "";
      $c("g1").innerHTML = x
        ? `<button type="button" id="wg"${wishText ? "" : ' class="lk"'}>${esc(wishText) || "잊지 말아야 할 본질 적기"}</button>`
        : "";
      if (x && $c("g1").innerHTML) $c("sub").textContent = "";
      finText(!x ? "할 일 추가" : didMin >= 0 ? "이어서 하기" : "실행하기", Boolean(x));
      $c("other").hidden = view.queue.length < 2;
      $c("hate").hidden = !x || Boolean(hub.L.timer.run);
    }

    if (hub.instead) {
      if (hub.instead.head) $c("nh").textContent = hub.instead.head;
      if (hub.instead.big) {
        $c("why").textContent = hub.instead.why;
        $c("big").textContent = hub.instead.big;
        $c("big").className = hub.instead.big.length > 18 ? "long" : "";
        $c("big").disabled = hub.instead.fin[1] !== "five";
        $c("big").setAttribute("aria-label", hub.instead.big);
        $c("sub").textContent = hub.instead.line;
        $c("g1").innerHTML = "";
        finText(hub.instead.fin[0], Boolean(hub.instead.water));
      }
      for (const id of ["other", "hate"]) {
        const own = hub.instead[id];
        if (own) $c(id).textContent = own[0];
        if (own || own === null) $c(id).hidden = !own;
      }
      if (mode === "rest") $c("hate").hidden = true;
    }

    const bank = hub.getBank();
    const showBank = bank > 0 && (!connected() || hub.serverAvailable);
    $c("bank").hidden = !showBank;
    $c("bank").textContent = `모은 시간 ${hm(bank)}`;

    $c("til").hidden = !greet;
    if (greet) {
      const count = (g) => tState.items.filter((i) => !i.arc && group(i, today) === g).length;
      const hello = back ? "오랜만이에요!" : "아직 오늘이에요!";
      const last = back ? moment(hub.lastSeen) : null;
      if (!todayDone && todayLeft) $c("pls").textContent = "하나 해내면 자라기 시작해요";
      else if (!back) $c("pls").textContent = `오늘 ${todayDone}개 해냈어요`;
      $c("nh").textContent = "지금";
      $c("why").textContent = "";
      $c("big").textContent = hello;
      $c("big").className = "";
      $c("big").disabled = true;
      $c("big").setAttribute("aria-label", hello);
      $c("sub").innerHTML =
        `<b id="clock"></b>` +
        (back
          ? `마지막 접속 ${last.date} ${last.time}`
          : rp.left
            ? `오늘 ${hm(rp.left)} 남았어요`
            : "&nbsp;");
      $c("g1").innerHTML = "";
      finText("다시 시작");
      $c("other").hidden = $c("hate").hidden = $c("bank").hidden = true;
      $c("ti0").textContent = "오늘 할 일" + (back ? ` ${count(0)}` : "");
      $c("ti3").textContent = "지난 할 일" + (back ? ` ${count(3)}` : "");
      $c("ti3").parentNode.hidden = !count(3);
    }

    const p = hub.L.timer.play;
    $c("pr").hidden = !p;
    if (p) {
      $c("nh").textContent = "노는 시간";
      $c("why").textContent = `${p.till}까지`;
      $c("big").textContent = p.t;
      $c("big").className = p.t.length > 18 ? "long" : "";
      $c("big").disabled = true;
      $c("sub").textContent = "마음 편히 놀아요. 해내고 얻은 시간이에요.";
      $c("g1").innerHTML = "";
      finText("다 놀았어요");
      $c("other").hidden = true;
      $c("hate").hidden = true;
    }

    const key = view.key || "none";
    if (currentKey && currentKey !== key) {
      const card = $c("now");
      card.classList.remove("in");
      void card.offsetWidth;
      card.classList.add("in");
    }
    currentKey = key;

    // Focus overlay
    const showFoc = Boolean(hub.L.timer.run && x?.id === hub.L.timer.run.id && !hub.L.timer.peek);
    if (!showFoc) editing = null;
    $o("foc").hidden = !showFoc;
    if (showFoc) {
      hub.focusText(hub.L.timer.run, nowFn());
      drawRunCards(x, step);
      $o("fm").textContent = stripHttpUrls(x.m || "");
      $o("fl").innerHTML = safeHttpUrls(x.m || "")
        .map(
          (u) =>
            `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(u.host)} 열기</a>`,
        )
        .join("");
    }

    // Won overlay
    const w = hub.L.timer.won;
    $o("won").hidden = !w;
    if (w) {
      $o("wa").textContent = w.done;
      $o("wb").textContent = `${w.t} ${hm(w.m)} 확보!`;
      const art = picture(w.t, 64);
      if ($o("wsa").innerHTML !== art) $o("wsa").innerHTML = art;
      const b = hub.getBank();
      $o("wc").textContent = [w.why, b > w.m ? `모은 시간은 모두 ${hm(b)}` : ""]
        .filter(Boolean)
        .join("\n");
    }

    hub.renderAfter();
    const anyOverlay =
      showFoc || Boolean(w) || Boolean(hub.L.timer.aft && !hub.L.timer.aft.peek) || Boolean(hub.lounge);
    const ready = connected() && tState.liveMode && !unavailableTasks;
    const setting = alarm.sync(
      ready && alarm.on ? phoneView(tState, hub.L.timer, plantCanvas.toDataURL(), today, {
        ...daily.known(),
        pass: hub.pass,
        done: hub.serverAvailable && hub.countedDay === today ? todayDone : null,
        seen: hub.lastSeen !== null ? todayKst(hub.lastSeen) : hub.visitDay || null,
      }) : null,
      ready && !inUse && !greet,
    );
    ovRoot.host.toggleAttribute("data-alarm", setting);
    lockBackground(anyOverlay || rp.open || reviewing || setting);
    hub.tick();
  }

  // ---- What waits at the end, and why it matters: both can be changed on the spot ----
  let editing = null; // { kind: "rw" | "ws", id, from, t, m, art }
  let cardsKey = "";
  // Pictures stay on this device, under the text they belong to.
  const pictures = hub.readLocal("sonseo.art.v1", {});
  const picture = (text, size) => artOf(text, pictures[text], size);

  function drawRunCards(x, step) {
    if (editing && editing.id !== x.id) editing = null;
    const rw = hub.L.rewards[x.id] || DEFAULT_REWARD;
    const wish = pickWish(hub.L.wishes, x.t);
    const key = JSON.stringify([x.id, Boolean(step), rw.t, rw.m, wish, editing, pictures[rw.t], pictures[wish]]);
    // Rebuilding while typing would break Korean composition.
    if (editing?.typing || key === cardsKey) return;
    cardsKey = key;
    const card = (kind, label, text, art, reward) =>
      editing?.kind === kind
        ? editForm(kind, label)
        : `<button type="button" class="ec" data-edit="${kind}" aria-label="${label}, ${esc(text)}, 고치기"><i>${picture(art, 36)}</i><span><small>${label}</small><b class="${reward ? "rw" : ""}">${esc(text)}</b></span><em>고치기</em></button>`;
    $o("g2").innerHTML =
      card("rw", step ? "단계를 모두 끝내면" : "끝내면", `${rw.t} ${hm(rw.m)}`, rw.t, true) +
      (wish
        ? card("ws", "잊지 말아야 할 본질", wish, wish)
        : `<button type="button" class="tx" data-edit="new">잊지 말아야 할 본질 적기</button>`);
  }

  function editForm(kind, label) {
    const e = editing;
    const mins = [...new Set([15, 30, 60, e.m])].sort((a, b) => a - b);
    const cell = (value, inner, name) =>
      `<button type="button" data-art="${value}" aria-pressed="${e.art === value}" aria-label="${name}">${inner}</button>`;
    const photo = e.art.startsWith("data:");
    return (
      `<form class="ef" data-kind="${kind}"><label for="eft">${label}</label><input id="eft" class="in" maxlength="${kind === "rw" ? 40 : 80}" autocomplete="off" value="${esc(e.t)}">` +
      (kind === "rw"
        ? `<div class="ch mins">${mins.map((m) => optBtn("min", m, hm(m), m === e.m)).join("")}</div>`
        : "") +
      `<span class="q">그림</span><div class="ag">${cell("", `<small>자동</small>`, "글에 맞는 그림")}${artNames.map((n) => cell(n, artOf("", n, 32), artLabel(n))).join("")}<label aria-label="사진으로 만들기"${photo ? ' class="on"' : ""}>${photo ? artOf("", e.art, 32) : "<small>사진</small>"}<input id="efp" type="file" accept="image/*"></label></div>` +
      `<div class="er"><button type="button" class="pb sub" data-edit="off">취소</button><button type="submit" class="pb">저장</button></div></form>`
    );
  }

  // Reduces a photo to 22 by 22 dots here, so the photo itself goes nowhere.
  async function dotPhoto(file) {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = Object.assign(document.createElement("canvas"), { width: 22, height: 22 });
    canvas.getContext("2d").drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 22, 22);
    return canvas.toDataURL("image/png");
  }

  function redrawCards() {
    if (editing) editing.typing = false;
    render();
  }
  $o("g2").onclick = (e) => {
    const b = e.target.closest("button");
    const x = hub.currentView?.task;
    if (!b || !x) return;
    const d = b.dataset;
    if (d.edit === "new") return openWishes();
    if (d.edit === "off") {
      editing = null;
      return render();
    }
    if (d.edit) {
      const rw = hub.L.rewards[x.id] || DEFAULT_REWARD;
      const t = d.edit === "rw" ? rw.t : pickWish(hub.L.wishes, x.t);
      editing = { kind: d.edit, id: x.id, from: t, t, m: rw.m, art: pictures[t] || "" };
      redrawCards();
      $o("eft").focus();
      return;
    }
    if (!editing) return;
    if (d.min) editing.m = Number(d.min);
    else if (d.art !== undefined) editing.art = d.art;
    else return;
    redrawCards();
  };
  $o("g2").oninput = (e) => {
    if (e.target.id !== "eft" || !editing) return;
    editing.t = e.target.value;
    editing.typing = true;
  };
  $o("g2").onchange = async (e) => {
    const file = e.target.id === "efp" && e.target.files[0];
    const target = editing;
    if (!file || !target) return;
    try {
      target.art = await dotPhoto(file);
    } catch {
      return say("이 사진은 열 수 없어요");
    }
    if (editing === target) redrawCards();
  };
  $o("g2").onsubmit = (e) => {
    e.preventDefault();
    const c = editing;
    const t = c?.t.replace(/\s+/g, " ").trim();
    if (!t) return $o("eft")?.focus();
    editing = null;
    if (c.art) pictures[t] = c.art;
    else delete pictures[t];
    hub.writeLocal("sonseo.art.v1", pictures);
    if (c.kind === "rw") {
      hub.L.rewards[c.id] = { t, m: c.m };
      hub.L.wants = learnWant(hub.L.wants, t);
      hub.queueStateChange(["rewards", "wants"]);
    } else if (t !== c.from) {
      hub.wishBase = hub.L.wishes.map((w) => w.t);
      hub.L.wishes = cleanWishes(hub.L.wishes.map((w) => (w.t === c.from ? { ...w, t } : w)));
      hub.queueStateChange(["wishes"]);
    }
    render();
    $o("g2").querySelector(`[data-edit="${c.kind}"]`)?.focus();
  };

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
      if (overdue.count()) return overdue.open();
      render();
      scrollTo(0, 0);
      return;
    }
    if (hub.L.timer.aft) {
      hub.L.timer.aft.peek = false;
      hub.queueStateChange(["timer"]);
      render();
      return;
    }
    if (hub.L.timer.play) {
      hub.L.timer.play = null;
      hub.queueStateChange(["timer"]);
      render();
      return;
    }
    if (hub.L.timer.run && hub.L.timer.peek) {
      hub.L.timer.peek = false;
      hub.L.timer.run = resumeRun(hub.L.timer.run, nowFn());
      hub.queueStateChange(["timer"]);
      render();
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
    front = null;
    hub.beginRun(hub.currentView.task.id);
  };

  $c("other").onclick = () => {
    if (hub.instead?.other) return hub.instead.other[1]();
    if (!hub.currentView?.task) return;
    hub.pass.push(hub.currentView.task.id);
    hub.L.timer.last = front = null;
    render();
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

  // Wishes dialog (isolated draft state, safe for IME composition)
  function ensureWishTail() {
    if (wishDraft.length < MAX_WISHES && wishDraft.at(-1)?.t !== "") {
      wishDraft.push({ t: "", w: [] });
    }
  }
  function addWishWords(i, value) {
    const row = wishDraft[i];
    if (!row) return;
    for (const raw of String(value || "").split(/[\s,]+/)) {
      const k = raw.trim().slice(0, 20);
      if (k && !row.w.includes(k) && row.w.length < 20) row.w.push(k);
    }
  }
  function wishRowsHtml() {
    return wishDraft
      .map(
        (w, i) =>
          `<div class="wt2"><textarea data-wt="${i}" class="${w.t ? "" : "e"}" maxlength="80" aria-label="${i + 1}번째 문구" placeholder="${i ? "하나 더 적기" : "예: 다 끝내고 바다 보면서 쉬기"}">${esc(w.t)}</textarea>${
            w.t
              ? `<div class="wc">${w.w
                  .map(
                    (k, j) =>
                      `<button type="button" data-wx="${i},${j}" aria-label="${esc(k)} 지우기">${esc(k)} ✕</button>`,
                  )
                  .join("")}<input data-wa="${i}" maxlength="20" autocomplete="off" aria-label="이 문구가 나올 단어" placeholder="단어 더하기"></div>${
                  w.w.length ? "" : "<small>단어를 적어야 할 일에 보여요.</small>"
                }`
              : ""
          }</div>`,
      )
      .join("");
  }
  function renderWishes() {
    $o("wl").innerHTML = wishRowsHtml();
  }
  // Replacing the textarea would break Korean composition, so only change what is around it.
  function refreshWishRow(idx) {
    const fresh = document.createElement("div");
    fresh.innerHTML = wishRowsHtml();
    const next = [...fresh.children];
    const list = $o("wl");
    const area = list.children[idx].querySelector("textarea");
    area.className = next[idx].querySelector("textarea").className;
    while (area.nextSibling) area.nextSibling.remove();
    area.after(...[...next[idx].childNodes].slice(1));
    list.append(...next.slice(list.children.length));
  }
  function collectWishWords() {
    $o("wl").querySelectorAll("[data-wa]").forEach((q) => addWishWords(Number(q.dataset.wa), q.value));
  }
  function openWishes() {
    wishDraft = (Array.isArray(hub.L.wishes) ? hub.L.wishes : []).map((w) => ({
      t: String(w.t || ""),
      w: Array.isArray(w.w) ? [...w.w] : [],
    }));
    hub.wishBase = wishDraft.map((w) => w.t);
    ensureWishTail();
    renderWishes();
    $o("wis").showModal();
    $o("wis").scrollTop = 0;
    $o("h5").focus();
  }
  $c("g1").onclick = (e) => {
    if (e.target.closest("#wg")) openWishes();
  };
  $o("h5").onclick = () => $o("wis").close();
  $o("wl").oninput = (e) => {
    const i = e.target.dataset.wt;
    if (i === undefined) return;
    const idx = Number(i);
    const was = Boolean(wishDraft[idx].t);
    wishDraft[idx].t = e.target.value.replace(/\s+/g, " ").trimStart();
    if (was !== Boolean(wishDraft[idx].t)) {
      ensureWishTail();
      refreshWishRow(idx);
    }
  };
  $o("wl").addEventListener("keydown", (e) => {
    const i = e.target.dataset.wa;
    if (i !== undefined && (e.key === "Enter" || e.key === "," || e.key === " ") && !e.isComposing) {
      e.preventDefault();
      collectWishWords();
      renderWishes();
      $o("wl").querySelector(`[data-wa="${i}"]`)?.focus();
    }
  });
  $o("wl").onclick = (e) => {
    const b = e.target.closest("[data-wx]");
    if (!b) return;
    const [i, j] = b.dataset.wx.split(",").map(Number);
    collectWishWords();
    wishDraft[i]?.w.splice(j, 1);
    renderWishes();
  };
  $o("wif").onsubmit = (e) => {
    e.preventDefault();
    collectWishWords();
    hub.L.wishes = cleanWishes(wishDraft);
    hub.queueStateChange(["wishes"]);
    $o("wis").close();
    render();
  };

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
      daily.load();
    }
    render();
  }, 60_000);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      awayAt = nowFn();
      front = null;
      return;
    }
    if (awayAt && nowFn() - awayAt > 5000 && hub.L.timer.run && !hub.L.timer.run.hz) {
      $o("back").hidden = false;
    }
    hub.visit();
    hub.refreshFromServer();
    daily.load();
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
    render();
  });

  onDayStart(getDayStart());
  tasks.replan.refresh();
  render();
  hub.visit();
  if (connected()) hub.refreshFromServer();

  return {
    saveDayStart: hub.saveDayStart,
    showToday: render,
    askEnergy: daily.ask,
    refresh() {
      hub.visit();
      daily.load();
      return hub.refreshFromServer();
    },
    startFiveMin: hub.startFiveMin,
    openGarden,
    openWishes,
    dayStats: () => ({ done: hub.getDoneToday(), left: todayTopTasks(tasks.getState().items, todayKst(nowFn())).length }),
    currentTask: () => hub.currentView?.task?.id ?? null,
    onTasksComplete: hub.onTasksComplete,
    setWeather(kind) {
      weather = kind;
      render();
    },
    destroy() {
      hub.replan.destroy();
      daily.destroy();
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
