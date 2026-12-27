// The screens after the timer: done or not, why, going on, a rest, and the cat videos.
import { ringSvg } from "./pixel-ui.js";
import {
  CAT_VIDEOS,
  REFRESH_ITEMS,
  WHY,
  buildReasonEvent,
  esc,
  liveTasks,
  nextVideoIndex,
  nowKstHHMM,
  parseYoutubeMessage,
  pickCurrent,
  pauseRun,
  todayKst,
  youtubeEmbedUrl,
} from "./now-model.js";
import { icon, SMALL_RING } from "./now-html.js";

const ICON_SVG = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CAT_SVG = ICON_SVG(
  '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/><path d="M8 14v.5M16 14v.5M11.25 16.25h1.5L12 17z"/>',
);

export function addAfter(hub) {
  const { tasks, nowFn, uuid, connected, ovRoot, $c, $o } = hub;
  Object.assign(hub, { stopCatVideo, onYoutubeMessage, openLounge, renderAfter });

  let afterKey = "";
  let afterSig = "";
  // The cat video of a rest day. It belongs to no task and is not stored.
  hub.lounge = null;
  let videoActive = false;
  let videoFailed = false;
  let videoTried = new Set();
  let videoIframe = null;
  let videoListenTimer = null;
  let videoStatusText = "영상이 끝나면 여기서 멈춰요.";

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
    const a = hub.L.timer.aft || hub.lounge;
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
      if (a !== hub.lounge) hub.queueStateChange(["timer"]);
      renderCatBox(a);
    }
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
    hub.readyAudio();
    hub.lounge = { step: "cat", vid: nextVideoIndex(hub.lounge?.vid) };
    videoTried = new Set([hub.lounge.vid]);
    videoFailed = false;
    videoActive = true;
    videoStatusText = "영상이 끝나면 여기서 멈춰요.";
    videoIframe = null;
    $o("aft").dataset.s = "cat";
    $o("ab").innerHTML =
      `<div class="nt"><button class="home" data-af="shut" type="button">처음으로</button><span></span></div>` +
      `<div id="vd"></div><p class="vp" id="vp"></p>` +
      `<div class="en"><button class="ab sb" type="button" data-af="next">다른 영상 보기</button></div>`;
    renderCatBox(hub.lounge);
    hub.render();
    $o("ab").querySelector(".home").focus({ preventScroll: true });
  }
  function closeLounge() {
    hub.lounge = null;
    stopCatVideo();
    hub.render();
  }

  function renderAfter() {
    const a = hub.L.timer.aft;
    if (!a && hub.lounge) {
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
        `<div class="hq"><h3 tabindex="-1">${a.stop ? "그만두기 전에,<br>뭐 때문이에요?" : "괜찮아요,<br>뭐 때문이었어요?"}</h3><img src="${hub.plantFile}" width="60" height="75" alt="" /></div>` +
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
    if (b && hub.lounge && !hub.L.timer.aft) return b.dataset.af === "next" ? openLounge() : closeLounge();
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
      hub.render();
    };
    if (d.ad !== undefined) {
      hub.readyAudio();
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
      hub.render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
      return;
    }
    if (d.af === "ah") {
      stopCatVideo();
      a.peek = true;
      hub.queueStateChange(["timer"]);
      hub.render();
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
      hub.finishCurrent(Boolean(step), target, step);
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
      hub.postponeTask(target);
      return;
    }
    if (d.af === "rest") {
      hub.readyAudio();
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
          hub.render();
        }
      };
      hub.startFiveMin(restId, restoreRest);
      return;
    }
    if (d.af === "go") {
      hub.readyAudio();
      stopCatVideo();
      hub.L.timer.aft = null;
      hub.L.timer.rem = null;
      hub.beginRun(a.id, a.min);
    }
  };
}
