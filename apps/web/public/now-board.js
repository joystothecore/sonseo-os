import { CARD_HTML, OVERLAY_HTML, icon, SMALL_RING, optBtn } from "./now-html.js";
import { addStore } from "./now-store.js";
import { addSync } from "./now-sync.js";
import { addTimer } from "./now-timer.js";
import { mountOverdue } from "./overdue-board.js";
import { moment } from "./overdue-model.js";
import { mountPhoneAlarm, phoneView } from "./phone-alarm.js";
import { mountPhoneUpdate } from "./phone-update.js";
import { mountReplan } from "./replan-board.js";
import { getDayStart, group, off, realDate, setFinishedSteps } from "./tasks-model.js";
import { WANTS, wantOf, wantSvg, artLabel, artNames, artOf, plantImage, ringSvg } from "./pixel-ui.js";
import * as PX from "./pixel-plants.js";
import { isNight, mountSky } from "./sky.js";
import { mountSuggest } from "./suggest-board.js";
import { mountToday } from "./today-board.js";
import {
  CAT_VIDEOS,
  DEFAULT_REWARD,
  MAX_WISHES,
  PLANS,
  REFRESH_ITEMS,
  WHY,
  addMinutesHHMM,
  buildDoneEvent,
  buildPostponeEvent,
  buildReasonEvent,
  buildSpendEvent,
  cleanWishes,
  computeRewardsForCompletion,
  dueText,
  esc,
  formatHeaderDate,
  gardenQueryFrom,
  hm,
  learnWant,
  liveTasks,
  nextVideoIndex,
  nowKstHHMM,
  parseYoutubeMessage,
  pickCurrent,
  pickQueue,
  pickWish,
  firstStep,
  splitPrompt,
  cleanFirst,
  putFirst,
  planLabel,
  plantText,
  safeHttpUrls,
  stripHttpUrls,
  tidy,
  pauseRun,
  resumeRun,
  runElapsedMs,
  todayKst,
  runsToday,
  todayTopTasks,
  youtubeEmbedUrl,
} from "./now-model.js";

const ICON_SVG = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

const CAT_SVG = ICON_SVG(
  '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/><path d="M8 14v.5M16 14v.5M11.25 16.25h1.5L12 17z"/>',
);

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
    tasks, onNavigateToday, onFiveEnd, onDayStart, nowFn, storage, uuid, connected, api, ovRoot,
    $c, $o, say, buzz, readyAudio, ringBell, finText, stopCatVideo, finishCurrent, render,
  };
  addStore(hub);
  addSync(hub);
  addTimer(hub);

  let weather = "";
  let currentKey = "";
  hub.currentView = null;
  let afterKey = "";
  let afterSig = "";
  let plantKey = "";
  let plantFile = "/assets/icons/plant-1.svg";
  // The phone notice carries the plant as a picture, so it is also painted off screen.
  const plantCanvas = Object.assign(document.createElement("canvas"), { width: 32, height: 42 });
  // What the today tab puts on the card in place of the usual task.
  let instead = null;
  // The cat video of a rest day. It belongs to no task and is not stored.
  let lounge = null;
  let awayAt = 0;
  let toastTimer = null;
  let toastUndo = null;
  let wantMin = 30;
  let useMin = 30;
  hub.pass = [];
  let audioCtx = null;
  hub.wonJob = null;
  let postponing = false;
  let shownDay = todayKst(nowFn());
  let videoActive = false;
  let videoFailed = false;
  let videoTried = new Set();
  let videoIframe = null;
  let videoListenTimer = null;
  let videoStatusText = "영상이 끝나면 여기서 멈춰요.";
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
    plantFile = `/assets/icons/plant-${plantImage(info.stage, info.full)}.svg`;
    for (const img of ovRoot.querySelectorAll("img[data-plant]"))
      if (!img.src.endsWith(plantFile)) img.src = plantFile;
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

  // Hiding the overlay would leave the sound on, so the iframe itself must go.
  function stopCatVideo() {
    videoActive = false;
    clearInterval(videoListenTimer);
    videoIframe?.remove();
    videoIframe = null;
  }

  // YouTube answers only once its player is ready, so ask until it does.
  function listenToVideo(frame) {
    clearInterval(videoListenTimer);
    let tries = 0;
    const ask = () => {
      if (frame !== videoIframe || ++tries > 40) {
        clearInterval(videoListenTimer);
        return;
      }
      for (const msg of [
        { event: "listening", id: 1, channel: "widget" },
        { event: "command", func: "addEventListener", args: ["onStateChange"], id: 1, channel: "widget" },
        { event: "command", func: "addEventListener", args: ["onError"], id: 1, channel: "widget" },
      ]) {
        try {
          frame.contentWindow?.postMessage(JSON.stringify(msg), "https://www.youtube-nocookie.com");
        } catch {}
      }
    };
    videoListenTimer = setInterval(ask, 250);
    ask();
  }

  function renderCatBox(a) {
    const vd = $o("vd");
    if (!vd) return;
    const [vidId, vidTitle] = CAT_VIDEOS[a.vid ?? 0] || CAT_VIDEOS[0];
    if (videoActive && !videoFailed) {
      vd.classList.add("has-video");
      if (!videoIframe || !vd.contains(videoIframe)) {
        const frame = document.createElement("iframe");
        const origin = typeof location !== "undefined" ? location.origin : "";
        frame.src = youtubeEmbedUrl(vidId, origin);
        frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
        frame.setAttribute("allow", "autoplay; encrypted-media");
        frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        frame.title = vidTitle;
        frame.onload = () => listenToVideo(frame);
        vd.replaceChildren(frame);
        videoIframe = frame;
      }
    } else {
      vd.classList.remove("has-video");
      videoIframe = null;
      vd.innerHTML = videoFailed
        ? `${CAT_SVG}<b>영상을 불러오지 못했어요</b>`
        : `${CAT_SVG}<b>${esc(vidTitle)}</b>`;
    }
    const vp = $o("vp");
    if (vp) vp.textContent = videoFailed ? "" : videoStatusText;
  }

  function onYoutubeMessage(e) {
    const a = hub.L.timer.aft || lounge;
    if (!a || a.step !== "cat" || !videoIframe) return;
    if (e.origin === "https://www.youtube-nocookie.com" && e.source === videoIframe.contentWindow) {
      clearInterval(videoListenTimer);
    }
    const msg = parseYoutubeMessage(e.origin, e.source, videoIframe.contentWindow, e.data);
    if (!msg) return;
    if (msg.type === "ended") {
      stopCatVideo();
      videoStatusText = "영상이 끝나면 여기서 멈춰요.";
      renderCatBox(a);
      return;
    }
    if (msg.type === "error") {
      videoTried.add(a.vid);
      if (videoTried.size >= CAT_VIDEOS.length) {
        stopCatVideo();
        videoFailed = true;
        renderCatBox(a);
        return;
      }
      let next = nextVideoIndex(a.vid);
      while (videoTried.has(next)) next = nextVideoIndex(next);
      a.vid = next;
      videoIframe = null;
      videoFailed = false;
      if (a !== lounge) hub.queueStateChange(["timer"]);
      renderCatBox(a);
    }
  }

  function openPlay(title, minutes) {
    const now = nowFn();
    const till = addMinutesHHMM(nowKstHHMM(now), minutes);
    hub.L.timer.play = { t: title, dur: minutes * 60_000, end: now + minutes * 60_000, till };
    hub.queueStateChange(["timer"]);
  }

  async function recordSpend(title, minutes) {
    if (!connected()) {
      hub.L.demoBank = Math.max(0, (hub.L.demoBank || 0) - minutes);
      hub.persistLocal();
      return { ok: true };
    }
    const id = uuid();
    const payload = buildSpendEvent({ id, title, minutes });
    const entry = { type: "event", id, day: todayKst(nowFn()), payload };
    hub.queueOutbox(entry);
    hub.flushOutbox();
    return { ok: true, id };
  }

  async function postponeTask(task) {
    if (!task || postponing) return;
    if (connected() && !hub.serverAvailable) {
      return say("지금은 미루기 횟수를 확인할 수 없어요");
    }
    const tState = tasks.getState();
    if (tState.blocked) {
      return say("할 일 연결을 점검해 주세요");
    }
    if (hub.getPostponeLeft() <= 0) {
      return say("오늘은 3번 다 썼어요");
    }
    const today = todayKst(nowFn());
    const tomorrow = addDays(today, 1);
    const leftCount = Math.max(0, todayTopTasks(tState.items, today).filter((x) => x.id !== task.id).length);
    const evId = uuid();
    const payload = buildPostponeEvent({ id: evId, taskId: task.id, title: task.t, leftCount });
    const before = { aft: hub.L.timer.aft, last: hub.L.timer.last };
    const putBack = (text) => {
      hub.pass = hub.pass.filter((p) => p !== task.id);
      hub.L.timer.aft = before.aft;
      hub.L.timer.last = before.last;
      postponing = false;
      hub.queueStateChange(["timer"]);
      say(text);
      render();
    };
    replan.invalidate([task.id]);
    postponing = true;
    hub.pass.push(task.id);
    hub.L.timer.last = null;
    hub.L.timer.aft = null;
    render();

    if (connected()) {
      const r = await hub.sendSingleEvent({ payload });
      if (r.status === "reject") {
        return putBack(r.code === "POSTPONE_LIMIT" ? "오늘은 3번 다 썼어요" : "미루기를 저장하지 못했어요");
      }
      if (r.status === "retry") {
        // The count may have been saved without an answer, so give it back.
        hub.queueOutbox({ type: "undo", id: uuid(), eventId: evId });
        hub.flushOutbox();
        return putBack("연결을 확인한 뒤 다시 미뤄 주세요");
      }
      hub.sentEvents.set(evId, { day: today, payload });
    } else {
      hub.L.demoPostponed = (hub.L.demoPostponed || 0) + 1;
      hub.persistLocal();
    }

    const moved = await tasks.setDueDate(task.id, realDate(tomorrow, task.time));
    if (!moved.ok) {
      if (connected()) {
        hub.cancelEvent(evId);
        hub.flushOutbox();
      } else {
        hub.L.demoPostponed = Math.max(0, (hub.L.demoPostponed || 0) - 1);
        hub.persistLocal();
      }
      return putBack("날짜를 옮기지 못했어요");
    }

    postponing = false;
    hub.queueStateChange(["timer"]);
    const msg =
      task.dl && off(task.dl, today) <= 0
        ? "내일로 옮김, 마감은 오늘"
        : `내일로 옮겼어요. 오늘 ${hub.getPostponeLeft()}번 남음`;
    say(msg, async () => {
      const back = await tasks.setDueDate(task.id, moved.prevDate || "");
      if (!back.ok) return say("날짜를 되돌리지 못했어요");
      hub.pass = hub.pass.filter((p) => p !== task.id);
      if (connected()) {
        hub.cancelEvent(evId);
        hub.flushOutbox();
      } else {
        hub.L.demoPostponed = Math.max(0, (hub.L.demoPostponed || 0) - 1);
        hub.persistLocal();
      }
      render();
    });
    render();
  }

  function addDays(ymd, days) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  async function finishCurrent(isStep, targetTask, targetStep) {
    if (!targetTask) return;
    buzz();
    $o("back").hidden = true;
    $o("js").textContent = "";
    const today = todayKst(nowFn());

    if (isStep && targetStep) {
      // Count first: the finished step leaves the list right away.
      hub.L.timer.steps[targetTask.id] = (hub.L.timer.steps[targetTask.id] || 0) + 1;
      const res = await tasks.completeWithResult([targetStep.id]);
      let stepDone = res.done.includes(targetStep.id);
      if (!stepDone && res.uncertain) {
        await tasks.load();
        const parent = liveTasks(tasks.getState().items).find((x) => x.id === targetTask.id);
        stepDone = Boolean(parent) && !parent.sub.some((x) => x.id === targetStep.id);
      }
      if (!stepDone) {
        hub.L.timer.steps[targetTask.id] = Math.max(0, (hub.L.timer.steps[targetTask.id] || 0) - 1);
        say("단계를 완료하지 못했어요");
      }
      hub.queueStateChange(["timer"]);
      render();
      return;
    }

    const reward = hub.L.rewards[targetTask.id] || DEFAULT_REWARD;
    const savedReward = hub.L.rewards[targetTask.id] ? { ...hub.L.rewards[targetTask.id] } : null;
    const countsToday = runsToday(targetTask, today);
    const leftCount = Math.max(
      0,
      todayTopTasks(tasks.getState().items, today).filter((x) => x.id !== targetTask.id).length,
    );

    hub.holdRun();
    delete hub.L.timer.ms[targetTask.id];
    delete hub.L.timer.steps[targetTask.id];
    delete hub.L.rewards[targetTask.id];
    hub.L.timer.last = null;
    hub.L.timer.rem = null;
    const evId = uuid();
    hub.L.timer.won = {
      t: reward.t,
      m: reward.m,
      done: `${targetTask.t} 완료`,
      why: pickWish(hub.L.wishes, targetTask.t),
      evId,
    };
    const job = { evId, taskId: targetTask.id, savedReward, countsToday, pending: true, undone: false, spend: null };
    hub.wonJob = job;
    const work = tasks.completeWithResult([targetTask.id]);
    job.undo = work.undo;
    render();
    $o("won").scrollTop = 0;
    $o("wb").focus({ preventScroll: true });

    const res = await work;
    let confirmed = res.done.includes(targetTask.id);
    if (!confirmed && !job.undone && res.uncertain) {
      await tasks.load();
      confirmed = !liveTasks(tasks.getState().items).some((x) => x.id === targetTask.id);
    }
    job.pending = false;
    if (job.undone) return;

    if (!confirmed) {
      if (savedReward) hub.L.rewards[targetTask.id] = savedReward;
      if (hub.L.timer.won?.evId === evId) hub.L.timer.won = null;
      if (job.spend) hub.L.timer.play = null;
      hub.queueStateChange(["rewards", "timer"]);
      say(job.spend ? "완료하지 못해서 노는 시간도 멈췄어요" : "완료하지 못해서 되돌렸어요");
      render();
      return;
    }

    if (!connected()) {
      hub.L.demoBank = (hub.L.demoBank || 0) + reward.m;
      if (countsToday) hub.L.demoDone = (hub.L.demoDone || 0) + 1;
      hub.persistLocal();
    } else {
      const evPayload = buildDoneEvent({
        id: evId,
        taskId: targetTask.id,
        title: targetTask.t,
        minutes: reward.m,
        countsToday,
        leftCount,
      });
      hub.queueOutbox({ type: "event", id: evId, day: today, payload: evPayload });
      hub.queueStateChange(["rewards", "timer"]);
    }
    // '지금 쓰기' pressed while Google was still answering.
    if (job.spend) recordSpend(job.spend.t, job.spend.m);
    render();
  }

  function undoWon() {
    const w = hub.L.timer.won;
    if (!w) return;
    const job = hub.wonJob;
    if (!job || job.evId !== w.evId) return;
    if (job.undoList) return void job.undoList();
    job.undone = true;
    job.undo();
    if (job.savedReward) hub.L.rewards[job.taskId] = job.savedReward;
    hub.L.timer.won = null;
    if (!job.pending) {
      if (connected()) hub.cancelEvent(job.evId);
      else {
        hub.L.demoBank = Math.max(0, (hub.L.demoBank || 0) - w.m);
        if (job.countsToday) hub.L.demoDone = Math.max(0, (hub.L.demoDone || 0) - 1);
      }
    }
    hub.queueStateChange(["rewards", "timer"]);
    render();
    $c("fin").focus({ preventScroll: true });
  }

  // Subtasks finished from the list count like the ones finished on the card.
  function countSteps(parents, n) {
    for (const id of parents)
      hub.L.timer.steps[id] = Math.max(0, (hub.L.timer.steps[id] || 0) + n);
    hub.queueStateChange(["timer"]);
    render();
  }

  function onTasksComplete({ done, removedTopLevel, stepParents = [], undo: undoTasks }) {
    const steps = stepParents.filter((id) => !done.includes(id));
    if (steps.length) countSteps(steps, 1);
    const unstep = () => steps.length && countSteps(steps, -1);
    const today = todayKst(nowFn());
    const { totalMinutes, todayDoneDelta, entries } = computeRewardsForCompletion(
      removedTopLevel,
      hub.L.rewards,
      today,
    );
    if (!entries.length) return { undo: unstep };

    const eventIds = [];
    const savedRewards = [];
    const leftCount = todayTopTasks(tasks.getState().items, today).length;
    for (const entry of entries) {
      const tid = entry.task.id;
      if (hub.L.rewards[tid]) {
        savedRewards.push([tid, { ...hub.L.rewards[tid] }]);
        delete hub.L.rewards[tid];
      }
      const evId = uuid();
      eventIds.push({ evId, minutes: entry.reward.m, countsToday: entry.countsToday });
      if (connected()) {
        hub.queueOutbox({
          type: "event",
          id: evId,
          day: today,
          payload: buildDoneEvent({
            id: evId,
            taskId: tid,
            title: entry.task.t,
            minutes: entry.reward.m,
            countsToday: entry.countsToday,
            leftCount,
          }),
        });
      } else {
        hub.L.demoBank = (hub.L.demoBank || 0) + entry.reward.m;
        if (entry.countsToday) hub.L.demoDone = (hub.L.demoDone || 0) + 1;
      }
    }
    // The same screen as after finishing from the now card, unless something is going on.
    const T = hub.L.timer;
    const shown = Boolean(undoTasks) && !T.run && !T.won && !T.aft && !T.play && !$o("cnt").open;
    const wonId = eventIds[0].evId;
    if (shown) {
      const [{ task, reward }] = entries;
      const same = entries.every((e) => e.reward.t === reward.t);
      T.won = {
        t: same ? reward.t : DEFAULT_REWARD.t,
        m: totalMinutes,
        done: entries.length > 1 ? `할 일 ${entries.length}개 완료` : `${task.t} 완료`,
        why: pickWish(hub.L.wishes, task.t),
        evId: wonId,
      };
      hub.wonJob = { evId: wonId, undoList: undoTasks };
    }
    if (connected()) {
      hub.queueStateChange(["rewards"]);
      hub.flushOutbox();
    } else {
      hub.persistLocal();
    }
    render();
    if (shown) {
      $o("won").scrollTop = 0;
      $o("wb").focus({ preventScroll: true });
    }

    return {
      shown,
      text: `${hm(totalMinutes)}을 얻었어요`,
      undo() {
        unstep();
        if (hub.L.timer.won?.evId === wonId) hub.L.timer.won = null;
        for (const [tid, rw] of savedRewards) hub.L.rewards[tid] = rw;
        if (connected()) {
          for (const ev of eventIds) {
            hub.cancelEvent(ev.evId);
          }
          hub.queueStateChange(["rewards"]);
          hub.flushOutbox();
        } else {
          hub.L.demoBank = Math.max(0, (hub.L.demoBank || 0) - totalMinutes);
          hub.L.demoDone = Math.max(0, (hub.L.demoDone || 0) - todayDoneDelta);
          hub.persistLocal();
        }
        render();
      },
    };
  }

  const reasonText = (a) => [WHY[a.why], a.txt?.trim()].filter(Boolean).join(", ");

  function noteReason(a) {
    const tState = tasks.getState();
    const x = liveTasks(tState.items).find((item) => item.id === a.id);
    if (!x) return;
    const text = reasonText(a);
    if (!text || a.noted) return;
    a.noted = true;
    if (connected()) {
      const evId = uuid();
      hub.queueOutbox({
        type: "event",
        id: evId,
        day: todayKst(nowFn()),
        payload: buildReasonEvent({ id: evId, taskId: x.id, title: x.t, reason: text }),
      });
      hub.flushOutbox();
    }
  }

  function openLounge() {
    readyAudio();
    lounge = { step: "cat", vid: nextVideoIndex(lounge?.vid) };
    videoTried = new Set([lounge.vid]);
    videoFailed = false;
    videoActive = true;
    videoStatusText = "영상이 끝나면 여기서 멈춰요.";
    videoIframe = null;
    $o("aft").dataset.s = "cat";
    $o("ab").innerHTML =
      `<div class="nt"><button class="home" data-af="shut" type="button">처음으로</button><span></span></div>` +
      `<div id="vd"></div><p class="vp" id="vp"></p>` +
      `<div class="en"><button class="ab sb" type="button" data-af="next">다른 영상 보기</button></div>`;
    renderCatBox(lounge);
    render();
    $o("ab").querySelector(".home").focus({ preventScroll: true });
  }
  function closeLounge() {
    lounge = null;
    stopCatVideo();
    render();
  }

  function renderAfter() {
    const a = hub.L.timer.aft;
    if (!a && lounge) {
      $o("aft").hidden = false;
      return;
    }
    $o("aft").hidden = !a || Boolean(a.peek);
    if (!a || a.peek) {
      if (!a) stopCatVideo();
      afterKey = "";
      return;
    }
    if (a.step !== "cat") stopCatVideo();
    const tState = tasks.getState();
    const x = liveTasks(tState.items).find((item) => item.id === a.id);
    if (!x) {
      stopCatVideo();
      hub.L.timer.aft = null;
      return;
    }
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      runId: x.id,
      stepsMap: hub.L.timer.steps,
      nowHHMM: nowKstHHMM(nowFn()),
      today: todayKst(nowFn()),
    });
    const nm = esc(view.step ? view.step.t : x.t);
    const hd = (t, b = "처음으로", i = "ah") =>
      `<div class="nt"><button class="home" data-af="${i}" type="button">${b}</button><span id="at">${t}</span></div>`;
    const rg = (cls = "") =>
      `<div class="rg ${cls}" role="timer"><div id="aarc">${ringSvg(cls ? SMALL_RING : { dots: 44, dot: 12 })}</div><b id="al">0:00</b></div>`;
    const goButtons = `<div class="en"><button class="ab wn" type="button" data-af="go">레츠고! ${a.min}분 시작</button><button class="ab wh" type="button" data-af="kit">5분 응급키트</button></div>`;
    const left = hub.getPostponeLeft();

    // Never recreate the cat iframe on unrelated re-renders.
    if (a.step === "cat" && afterKey === `${a.id}:cat` && $o("vd")) {
      $o("aft").dataset.s = "cat";
      return;
    }

    // Rebuilding would drop the keyboard focus, so only do it when something changed.
    const typing = ovRoot.activeElement?.matches?.("#ay, #am");
    const sig = JSON.stringify([a.id, a.step, a.why, a.min, a.stop, a.early, a.did, a.doing, a.vid, hub.L.plan.r, nm, left, hub.serverAvailable]);
    if (afterKey === `${a.id}:${a.step}` && (typing || afterSig === sig)) return;
    afterSig = sig;
    $o("aft").dataset.s = a.step;
    if (a.step === "ask") {
      $o("ab").innerHTML =
        hd(a.early ? "잠깐 멈춤" : `${a.did}분 끝`, a.early ? "하던 일로" : "처음으로", a.early ? "back" : "ah") +
        (a.early && !a.run?.dur ? "" : `<div class="clk">${rg("")}</div>`) +
        `<div class="aq"><p>${a.early ? "끝내기 전에 확인해요" : `${a.did}분 지났어요`}</p><h3 tabindex="-1">${nm}<br>다 했어요?</h3></div>` +
        `<div class="ad"><p>시간이 더 필요하면</p><div>${[10, 20, 30].map((m) => `<button type="button" data-ad="${m}">+${m}분</button>`).join("")}</div></div>` +
        `<button class="ab big" style="margin-top:20px" type="button" data-af="yes">${icon("trophy", 40, 36)}내가 해냄</button>` +
        `<button class="ab gh" type="button" data-af="${a.early ? "back" : "why"}">${a.early ? "아직이에요, 이어서 하기" : "못했음"}</button>`;
    } else if (a.step === "why") {
      $o("ab").innerHTML =
        (a.stop ? hd("잠깐 멈춤", "하던 일로", "back") : hd("못했음")) +
        `<div class="hq"><h3 tabindex="-1">${a.stop ? "그만두기 전에,<br>뭐 때문이에요?" : "괜찮아요,<br>뭐 때문이었어요?"}</h3><img src="${plantFile}" width="60" height="75" alt="" /></div>` +
        `<div role="radiogroup" aria-label="못한 이유">${WHY.map((w, i) => `<button type="button" class="pk" role="radio" data-why="${i}" aria-checked="${a.why === i}"><i></i><span><b>${w}</b></span></button>`).join("")}</div>` +
        `<input class="wi" id="ay" maxlength="80" autocomplete="off" placeholder="직접 적기" aria-label="이유 직접 적기" value="${esc(a.txt || "")}">` +
        `<h4>이제 어떻게 할까요?</h4>` +
        `<button class="ab pr" type="button" data-af="how">계속하기</button>` +
        `<button class="ab sb" type="button" data-af="late" ${left ? "" : "disabled"}>미루기<span>${left ? `내일로 옮겨요. 오늘 ${left}번 남음` : connected() && !hub.serverAvailable ? "횟수를 확인할 수 없어요" : "오늘은 3번 다 썼어요"}</span></button>` +
        (a.stop ? `<button class="ab qt" type="button" data-af="quit">그만하기</button>` : "");
    } else if (a.step === "how") {
      $o("ab").innerHTML =
        hd("계속하기", "이전으로", "why") +
        `<h3 tabindex="-1" style="margin-top:24px">어떻게 이어서 할까요?</h3>` +
        `<button class="rf" type="button" data-af="rest"><span><b>리프레시가 필요해</b>${hub.L.plan.r || 10}분 동안 기분 바꾸고 와요</span></button>` +
        `<h4 style="margin-bottom:0">바로 이어서 하기</h4><p style="margin:2px 0 0;color:var(--mute)">몇 분 더 할까요?</p>` +
        `<div class="mn">${[10, 20, 30, 50].map((m) => `<button type="button" data-mn="${m}" aria-pressed="${a.min === m}">${m}분</button>`).join("")}</div>` +
        `<input class="wi" id="am" type="number" inputmode="numeric" min="1" max="180" placeholder="직접 정하기" aria-label="몇 분 할지 직접 정하기" value="${[10, 20, 30, 50].includes(a.min) ? "" : a.min}">` +
        `<button class="ab pr" style="margin-top:20px" type="button" data-af="go" id="ag">${a.min}분 시작</button>`;
    } else if (a.step === "rest") {
      $o("ab").innerHTML =
        hd("쉬는 중") +
        `<div class="rh2"><h3 tabindex="-1" id="arh">뭐 하고<br>올까요?</h3>${rg("s")}</div>` +
        REFRESH_ITEMS.map(
          ([label, pic], i) =>
            `<button class="it" type="button" data-do="${i}" aria-pressed="${a.doing === i}">${icon(pic, 40)}<span>${label}</span></button>`,
        ).join("") +
        `<button class="it" type="button" data-af="cat">${icon("cat", 40)}<span>고양이 영상 보기<small>누를 때마다 다른 영상 하나</small></span></button>` +
        goButtons;
    } else if (a.step === "cat") {
      $o("ab").innerHTML =
        hd("", "리프레시로", "rest") +
        `<div id="vd"></div><p class="vp" id="vp"></p>` +
        goButtons;
      renderCatBox(a);
    }
    const k = `${a.id}:${a.step}`;
    if (k !== afterKey) {
      afterKey = k;
      $o("aft").scrollTop = 0;
      $o("ab").querySelector("h3,.home")?.focus({ preventScroll: true });
    }
  }

  const replan = mountReplan({
    tasks, api, storage, now: nowFn, say, render, startFiveMin: hub.startFiveMin, card: $c, overlay: $o,
    reset() { hub.pass = []; hub.L.timer.last = null; hub.persistLocal(); overdue.picks.clear(); },
    picks: () => overdue.picks,
  });
  const overdue = mountOverdue({
    tasks, now: nowFn, say, buzz, render, overlay: $o, openReplan: () => replan.open(),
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
    replan.close();
    overdue.close();
    clearTimeout(hub.countdownTimer);
    hub.countCancel = null;
    for (const d of ovRoot.querySelectorAll("dialog[open]")) d.close();
    stopCatVideo();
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
    lounge = null;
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
    const rp = replan.sync(tState, today, inUse || back);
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
    instead =
      unavailableTasks || greet || inUse || front
        ? null
        : daily.card({ task: x, title: step?.t ?? x?.t, left: todayLeft, done: todayDone });
    // Nothing left today: say whether something was done, and offer what is written down.
    const idle =
      !unavailableTasks && !greet && !inUse && !front && !x && !todayLeft && mode !== "rest" && !instead?.big && !rp.finished && !rp.open;
    const counted = !connected() || (hub.serverAvailable && hub.countedDay === today);
    if (idle && counted) {
      const text = mode === "low" ? todayDone && "이만하면 충분해요" : todayDone ? "이제 마음 편히 쉬어도 돼요" : "화분은 그대로 있어요";
      if (text) instead = { ...instead, plant: { ...instead?.plant, text } };
    }
    suggest.sync(idle && !reviewing);
    renderPlant(todayDone, todayLeft, instead?.plant);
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

    if (instead) {
      if (instead.head) $c("nh").textContent = instead.head;
      if (instead.big) {
        $c("why").textContent = instead.why;
        $c("big").textContent = instead.big;
        $c("big").className = instead.big.length > 18 ? "long" : "";
        $c("big").disabled = instead.fin[1] !== "five";
        $c("big").setAttribute("aria-label", instead.big);
        $c("sub").textContent = instead.line;
        $c("g1").innerHTML = "";
        finText(instead.fin[0], Boolean(instead.water));
      }
      for (const id of ["other", "hate"]) {
        const own = instead[id];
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

    renderAfter();
    const anyOverlay =
      showFoc || Boolean(w) || Boolean(hub.L.timer.aft && !hub.L.timer.aft.peek) || Boolean(lounge);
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
      if (hub.lastSeen === null) return void replan.open();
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
    const own = instead?.fin?.[1];
    if (own === "cat") return openLounge();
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
    if (instead?.other) return instead.other[1]();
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

  $o("h2").onclick = () => {
    hub.L.timer.won = null;
    hub.queueStateChange(["timer"]);
    onNavigateToday();
    render();
    scrollTo(0, 0);
    $c("fin").focus({ preventScroll: true });
  };

  $o("wk").onclick = () => {
    hub.L.timer.won = null;
    hub.queueStateChange(["timer"]);
    render();
    say("모은 시간에 넣었어요");
  };

  $o("wy").onclick = () => {
    const w = hub.L.timer.won;
    if (!w) return;
    hub.L.timer.won = null;
    openPlay(w.t, w.m);
    if (hub.wonJob?.evId === w.evId && hub.wonJob.pending) hub.wonJob.spend = { t: w.t, m: w.m };
    else recordSpend(w.t, w.m);
    render();
  };

  $o("wu").onclick = undoWon;

  // Plan picker dialog
  $o("plb").onclick = () => {
    const k = PLANS.findIndex((p) => p[0] === hub.L.plan.w && p[1] === hub.L.plan.r);
    $o("tl").innerHTML =
      PLANS.map(
        ([w, r, note], i) =>
          `<button type="button" class="pk" role="radio" data-pl="${i}" aria-checked="${i === k}"><i></i><span><b>${planLabel({ w, r })}</b>${note ? `<span>${note}</span>` : ""}</span></button>`,
      ).join("") +
      `<button type="button" class="pk" role="radio" data-pl="own" aria-checked="${k < 0}"><i></i><span><b>직접 정하기</b>${k < 0 ? `<span>${planLabel(hub.L.plan)}</span>` : ""}</span></button>`;
    $o("own").hidden = true;
    $o("tim").showModal();
  };
  $o("timx").onclick = () => $o("tim").close();
  const applyPlan = (w, r) => {
    hub.L.plan = { w, r };
    hub.L.timer.rem = null;
    const now = nowFn();
    if (hub.L.timer.run) {
      const R = hub.L.timer.run;
      const next = { id: R.id, at: now, ...(w ? { end: now + w * 60_000, dur: w * 60_000 } : {}) };
      hub.L.timer.ms[R.id] = (hub.L.timer.ms[R.id] || 0) + runElapsedMs(R, now);
      hub.L.timer.run = R.hz ? pauseRun(next, now) : next;
    }
    $o("tim").close();
    hub.queueStateChange(["plan", "timer"]);
    render();
  };
  $o("tl").onclick = (e) => {
    const b = e.target.closest("[data-pl]");
    if (!b) return;
    if (b.dataset.pl !== "own") {
      const p = PLANS[Number(b.dataset.pl)];
      return applyPlan(p[0], p[1]);
    }
    $o("tl").querySelectorAll(".pk").forEach((q) => q.setAttribute("aria-checked", String(q === b)));
    $o("own").hidden = false;
    $o("ow").value = String(hub.L.plan.w || 25);
    $o("or").value = String(hub.L.plan.r || 5);
    $o("ow").focus();
  };
  $o("own").onsubmit = (e) => {
    e.preventDefault();
    applyPlan(
      Math.min(180, Math.max(1, Math.round(Number($o("ow").value) || 25))),
      Math.min(60, Math.max(1, Math.round(Number($o("or").value) || 5))),
    );
  };

  // After timer clicks
  $o("ab").oninput = (e) => {
    const a = hub.L.timer.aft;
    if (!a) return;
    if (e.target.id === "ay") a.txt = e.target.value;
    if (e.target.id === "am") {
      const v = Math.round(Number(e.target.value));
      if (v > 0) {
        a.min = Math.min(180, v);
        $o("ag").textContent = `${a.min}분 시작`;
        $o("ab").querySelectorAll("[data-mn]").forEach((b) =>
          b.setAttribute("aria-pressed", String(Number(b.dataset.mn) === a.min)),
        );
      }
    }
  };

  $o("ab").onclick = (e) => {
    const b = e.target.closest("button");
    if (b && lounge && !hub.L.timer.aft) return b.dataset.af === "next" ? openLounge() : closeLounge();
    if (!b || !hub.L.timer.aft) return;
    ovRoot.activeElement?.blur?.();
    const a = hub.L.timer.aft;
    const d = b.dataset;
    if (d.why !== undefined) {
      a.why = a.why === Number(d.why) ? null : Number(d.why);
      renderAfter();
      $o("ab").querySelector(`[data-why="${d.why}"]`)?.focus();
      return;
    }
    if (d.mn !== undefined) {
      a.min = Number(d.mn);
      renderAfter();
      $o("ab").querySelector(`[data-mn="${d.mn}"]`)?.focus();
      return;
    }
    if (d.do !== undefined) {
      a.doing = a.doing === Number(d.do) ? null : Number(d.do);
      hub.queueStateChange(["timer"]);
      renderAfter();
      hub.tick();
      $o("ab").querySelector(`[data-do="${d.do}"]`)?.focus();
      return;
    }
    const resume = (addMin = 0) => {
      const R = a.run || {};
      const now = nowFn();
      const addMs = addMin * 60_000;
      const left = (R.left || 0) + addMs;
      hub.L.timer.aft = null;
      hub.L.timer.rem = null;
      hub.beginRun(a.id);
      hub.L.timer.run = {
        id: a.id,
        at: now,
        ...(R.five && !addMin ? { five: true, fa: R.fa, st: R.st } : {}),
        ...(R.min ? { min: R.min } : {}),
        ...(left
          ? { end: now + left, dur: (R.dur || 0) + addMs }
          : R.five
            ? { end: now, dur: R.dur, rung: true }
            : {}),
      };
      if (addMin && !R.dur) hub.L.timer.run.min = addMin;
      if (R.hz && !addMin) hub.L.timer.run = pauseRun(hub.L.timer.run, now);
      hub.queueStateChange(["timer"]);
      render();
    };
    if (d.ad !== undefined) {
      readyAudio();
      if (a.early) return resume(Number(d.ad));
      hub.L.timer.aft = null;
      hub.L.timer.rem = null;
      return hub.beginRun(a.id, Number(d.ad));
    }
    if (d.af === "back") return resume();
    if (d.af === "quit") {
      noteReason(a);
      if (a.run?.five) hub.endFive("incomplete", reasonText(a));
      const R = a.run || {};
      hub.L.timer.aft = null;
      hub.L.timer.last = a.id;
      hub.L.timer.rem = !R.five && R.left > 0 ? { id: a.id, ms: R.left, dur: R.dur, min: R.min } : null;
      hub.queueStateChange(["timer"]);
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
      return;
    }
    if (d.af === "ah") {
      stopCatVideo();
      a.peek = true;
      hub.queueStateChange(["timer"]);
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
      return;
    }
    if (d.af === "yes") {
      if (a.run?.five) hub.endFive("completed");
      const target = liveTasks(tasks.getState().items).find((item) => item.id === a.id);
      const tState = tasks.getState();
      const step = pickCurrent({ items: tState.items, chk: tState.chk, runId: a.id, stepsMap: hub.L.timer.steps }).step;
      hub.L.timer.aft = null;
      hub.L.timer.peek = false;
      finishCurrent(Boolean(step), target, step);
      if (step) hub.beginRun(a.id);
      return;
    }
    if (d.af === "why") {
      a.step = "why";
      renderAfter();
      return;
    }
    if (d.af === "how") {
      noteReason(a);
      a.step = "how";
      renderAfter();
      return;
    }
    if (d.af === "late") {
      noteReason(a);
      if (a.run?.five) hub.endFive("incomplete", reasonText(a));
      const target = liveTasks(tasks.getState().items).find((item) => item.id === a.id);
      postponeTask(target);
      return;
    }
    if (d.af === "rest") {
      readyAudio();
      stopCatVideo();
      a.step = "rest";
      if (!a.end) {
        a.dur = (hub.L.plan.r || 10) * 60_000;
        a.end = nowFn() + a.dur;
        a.rung = false;
      }
      hub.queueStateChange(["timer"]);
      renderAfter();
      hub.tick();
      return;
    }
    if (d.af === "cat") {
      a.vid = nextVideoIndex(a.vid);
      a.step = "cat";
      videoTried = new Set([a.vid]);
      videoFailed = false;
      videoActive = true;
      videoStatusText = "영상이 끝나면 여기서 멈춰요.";
      videoIframe = null;
      afterKey = "";
      hub.queueStateChange(["timer"]);
      renderAfter();
      hub.tick();
      return;
    }
    if (d.af === "kit") {
      const restId = a.id;
      stopCatVideo();
      if (a.step === "cat") renderCatBox(a);
      const restoreRest = () => {
        if (hub.L.timer.aft) {
          hub.L.timer.aft.peek = false;
          render();
        }
      };
      hub.startFiveMin(restId, restoreRest);
      return;
    }
    if (d.af === "go") {
      readyAudio();
      stopCatVideo();
      hub.L.timer.aft = null;
      hub.L.timer.rem = null;
      hub.beginRun(a.id, a.min);
    }
  };

  // Hate dialog
  function renderNoForm() {
    const t = tidy($o("wt").value);
    const kind = wantOf(t);
    $o("wca").innerHTML = WANTS.map(([w, , rows]) => `<button type="button" data-pick="${w}" aria-pressed="${w === kind}">${wantSvg(rows)}${w}</button>`).join("");
    // What was typed before stays one press away.
    $o("wch").innerHTML = hub.L.wants.filter((w) => !WANTS.some(([name]) => name === w)).map((w) => optBtn("pick", w, w, w === t)).join("");
    $o("wmh").innerHTML = [15, 30, 60].map((m, i) => `<button type="button" data-len="${m}" aria-pressed="${m === wantMin}">${"<i></i>".repeat(i + 1)}${hm(m)}</button>`).join("");
    $o("nog").textContent = t ? `${t} ${hm(wantMin)} 걸고 실행하기` : "실행하기";
    $o("nog").disabled = !t;
  }
  function renderUseForm() {
    const bank = hub.getBank();
    const t = tidy($o("ut").value);
    $o("uch").innerHTML = hub.L.wants.map((w) => optBtn("pick", w, w, w === t)).join("");
    const choices = [...new Set([15, 30, 60, bank])].filter((m) => m > 0 && m <= bank).sort((a, b) => a - b);
    if (choices.length && !choices.includes(useMin)) useMin = choices[0];
    $o("umh").innerHTML = choices.map((m) => optBtn("len", m, hm(m), m === useMin)).join("");
    $o("usg").textContent = t && bank > 0 ? `${t} ${hm(useMin)} 쓰기` : "쓰기";
    $o("usg").disabled = !t || bank <= 0;
  }

  let firstTarget;
  $c("hate").onclick = () => {
    if (instead?.hate) return instead.hate[1]();
    const x = hub.currentView?.task;
    if (!x) return;
    const left = hub.getPostponeLeft();
    $o("skip").disabled = !left;
    $o("skn").textContent = left
      ? `내일로 옮겨요. 오늘 ${left}번 남음`
      : connected() && !hub.serverAvailable
        ? "횟수를 확인할 수 없어요"
        : "오늘은 3번 다 썼어요";
    const rw = hub.L.rewards[x.id];
    $o("wt").value = rw?.t || "";
    wantMin = rw?.m || 30;
    renderNoForm();
    $o("pick").hidden = false;
    $o("nof").hidden = true;
    targetFirst(hub.currentView);
    showAsking(false);
    $o("fsp").hidden = true;
    $o("noh").textContent = "하기 싫어";
    $o("okt").textContent = "괜찮아!";
    $o("no").showModal();
    $o("lazy").focus();
  };
  $o("nox").onclick = () => $o("no").close();
  $o("want").onclick = () => {
    $o("pick").hidden = true;
    $o("nof").hidden = false;
    $o("okt").textContent = "같이 걸자!";
    $o("wt").focus();
  };
  $o("prev").onclick = () => {
    $o("nof").hidden = true;
    $o("pick").hidden = false;
    $o("okt").textContent = "괜찮아!";
    $o("want").focus();
  };
  $o("again").onclick = () => {
    $o("no").close();
    onNavigateRecovery();
  };
  $o("lazy").onclick = () => {
    $o("no").close();
    hub.startFiveMin(firstTarget.id);
  };

  function editFirst(editing) {
    $o("fsv").hidden = editing;
    $o("fse").hidden = !editing;
    $o("fst").hidden = editing;
    $o("fsg").disabled = editing && !$o("fsi").value.trim();
    if (editing) {
      $o("fsi").focus();
      $o("fsi").select();
    } else $o("fsa").focus();
  }

  function targetFirst(view) {
    const { task, step, key } = view;
    firstTarget = { id: task.id, key, title: step?.t ?? task.t, of: step ? task.t : "" };
  }

  // The owner asks an AI outside the app, which splits the task into subtasks. The app
  // only copies the words and reads the tasks again when the owner comes back.
  const ASK_WAIT = 30 * 60_000;
  let asking = false;
  let asked = null;
  let fetching = false;
  function showAsking(on) {
    asking = on;
    $o("fsp").classList.toggle("asking", on);
    $o("fsr").hidden = !on;
    $o("fsh").textContent = "";
    $o("fsg").textContent = on ? "지피티 열기" : "이것만 하기";
    $o("fsm").textContent = on ? "다시 복사" : "AI에게 부탁하기";
    $o("fsm").hidden = !connected();
    $o("fsc").textContent = on ? "다시 불러오기" : "내가 정하기";
  }
  async function askAi() {
    const x = liveTasks(tasks.getState().items).find((t) => t.id === firstTarget.id);
    if (!x) return $o("no").close();
    const { of, title } = firstTarget;
    asked = { id: x.id, at: nowFn(), had: x.sub.map((s) => s.id) };
    const text = splitPrompt({
      title: x.t,
      step: of ? title : "",
      others: x.sub.map((s) => s.t).filter((t) => !of || t !== title),
      rank: x.rank,
      date: x.d,
    });
    showAsking(true);
    $o("fsq").textContent = x.t;
    $o("fsr").textContent = text;
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copied = false;
    }
    if (!asking) return;
    $o("fsa").textContent = copied ? "프롬프트를 복사했어요" : "아래 글을 복사해 주세요";
    $o("fsh").textContent = "지피티에 붙여 넣고 돌아오면 먼저 할 것이 여기에 떠요.";
    $o("fsa").focus();
  }
  async function fetchSplit() {
    if (!asked || fetching) return;
    const { id } = asked;
    const showing = () => $o("no").open && !$o("fsp").hidden && $o("fse").hidden && firstTarget.id === id;
    if (nowFn() - asked.at > ASK_WAIT && !(showing() && asking)) return void (asked = null);
    fetching = true;
    if (showing() && asking) $o("fsh").textContent = "불러오는 중이에요.";
    try {
      await tasks.load();
    } finally {
      fetching = false;
    }
    if (asked?.id !== id) return;
    const state = tasks.getState();
    const x = liveTasks(state.items).find((t) => t.id === id);
    const added = !state.blocked && x ? x.sub.filter((s) => !asked.had.includes(s.id)).length : 0;
    // The AI may still be adding, so the next return reads again.
    if (added) asked.had = x.sub.map((s) => s.id);
    if (!showing()) return;
    if (added && hub.currentView?.task?.id === id) {
      targetFirst(hub.currentView);
      suggestFirst();
      $o("fsh").textContent = `하위 할 일 ${added}개가 추가됐어요. 이것부터 하면 돼요.`;
    } else if (asking) {
      $o("fsh").textContent = state.blocked
        ? "할 일을 불러오지 못했어요. 잠시 뒤에 다시 불러와 주세요."
        : x
          ? "아직 추가된 게 없어요. 지피티가 다 했는지 보고 다시 불러와 주세요."
          : "이 할 일을 찾지 못했어요. 끝냈거나 지워졌을 수 있어요.";
    }
  }

  function suggestFirst() {
    const { title, of } = firstTarget;
    showAsking(false);
    $o("pick").hidden = true;
    $o("fsp").hidden = false;
    $o("noh").textContent = "작은 첫 행동";
    $o("fsq").textContent = of || title;
    $o("fsa").textContent = $o("fsi").value = firstStep(hub.L.firsts, title, Boolean(of)) || "필요한 것만 꺼내 놓기";
    editFirst(false);
  }

  $o("how1").onclick = suggestFirst;
  $o("fsm").onclick = askAi;
  $o("fsc").onclick = () => {
    if (asking) return fetchSplit();
    $o("fsh").textContent = "";
    editFirst(true);
  };
  $o("fsi").oninput = () => { $o("fsg").disabled = !$o("fsi").value.trim(); };
  $o("fsb").onclick = () => {
    if (asking || !$o("fse").hidden) return suggestFirst();
    $o("fsp").hidden = true;
    $o("pick").hidden = false;
    $o("noh").textContent = "하기 싫어";
    $o("how1").focus();
  };
  $o("fsp").onsubmit = (e) => {
    e.preventDefault();
    if (asking) {
      window.open("https://chatgpt.com/", "_blank", "noopener");
      return;
    }
    const { id, key, title } = firstTarget;
    const suggestion = $o("fsa").textContent;
    const action = $o("fse").hidden ? suggestion : cleanFirst($o("fsi").value);
    if (!action) return;
    if (action !== suggestion && title.trim() && title.length <= 100) {
      hub.L.firsts = putFirst(hub.L.firsts, title, action);
      hub.queueStateChange(["firsts"]);
    }
    $o("no").close();
    hub.startFiveMin(id, null, { k: key, t: action });
  };
  $o("skip").onclick = () => {
    $o("no").close();
    postponeTask(hub.currentView?.task);
  };
  $o("wt").oninput = renderNoForm;
  $o("no").onclick = (e) => {
    const b = e.target.closest("[data-pick],[data-len]");
    if (!b) return;
    if (b.dataset.pick) $o("wt").value = b.dataset.pick;
    else wantMin = Number(b.dataset.len);
    renderNoForm();
  };
  $o("nof").onsubmit = (e) => {
    e.preventDefault();
    const x = hub.currentView?.task;
    if (!x) return;
    const t = tidy($o("wt").value);
    if (t) {
      hub.L.rewards[x.id] = { t: t.slice(0, 40), m: wantMin };
      hub.L.wants = learnWant(hub.L.wants, t.slice(0, 40));
      hub.queueStateChange(["rewards", "wants"]);
    }
    $o("no").close();
    hub.beginRun(x.id);
  };

  // Use bank dialog
  $c("bank").onclick = () => {
    const bank = hub.getBank();
    if (bank <= 0) return;
    $o("ut").value = hub.L.wants[0] || "";
    useMin = Math.min(30, bank);
    renderUseForm();
    $o("use").showModal();
  };
  $o("usx").onclick = () => $o("use").close();
  $o("ut").oninput = renderUseForm;
  $o("use").onclick = (e) => {
    const b = e.target.closest("[data-pick],[data-len]");
    if (!b) return;
    if (b.dataset.pick) $o("ut").value = b.dataset.pick;
    else useMin = Number(b.dataset.len);
    renderUseForm();
  };
  $o("usf").onsubmit = async (e) => {
    e.preventDefault();
    const t = tidy($o("ut").value);
    if (!t || useMin > hub.getBank()) return;
    hub.L.wants = learnWant(hub.L.wants, t.slice(0, 40));
    openPlay(t.slice(0, 40), useMin);
    await recordSpend(t.slice(0, 40), useMin);
    hub.queueStateChange(["wants", "timer"]);
    $o("use").close();
    render();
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

  window.addEventListener?.("message", onYoutubeMessage);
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
    fetchSplit();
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
    onTasksComplete,
    setWeather(kind) {
      weather = kind;
      render();
    },
    destroy() {
      replan.destroy();
      daily.destroy();
      sky.destroy();
      clearInterval(interval);
      clearInterval(minuteInterval);
      clearTimeout(hub.countdownTimer);
      clearTimeout(toastTimer);
      clearTimeout(hub.flushTimer);
      stopCatVideo();
      window.removeEventListener?.("message", onYoutubeMessage);
    },
  };
}
