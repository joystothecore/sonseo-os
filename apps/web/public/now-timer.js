// Starting, pausing and counting the timer, and the screen shown while a task is being done.
import { moment } from "./overdue-model.js";
import { lightRing, ringSvg } from "./pixel-ui.js";
import {
  hm,
  mmss,
  nowKstHHMM,
  pickCurrent,
  firstStep,
  planLabel,
  timerFinished,
  pauseRun,
  resumeRun,
  runElapsedMs,
  timed,
  timerRemainingMs,
  todayKst,
} from "./now-model.js";

export function addTimer(hub) {
  const { tasks, onNavigateToday, onFiveEnd, nowFn, uuid, connected, api, ovRoot, $c, $o } = hub;
  Object.assign(hub, { holdRun, beginRun, endFive, startFiveMin, countIn, focusText, tick });

  hub.countdownTimer = null;
  let ideaDraft = null;
  hub.countCancel = null;

  function holdRun() {
    const R = hub.L.timer.run;
    if (!R) return;
    const now = nowFn();
    const left = R.five ? 0 : timerRemainingMs(R, now);
    hub.L.timer.rem = left > 0 ? { id: R.id, ms: left, dur: R.dur, min: R.min } : null;
    hub.L.timer.ms[R.id] = (hub.L.timer.ms[R.id] || 0) + runElapsedMs(R, now);
    hub.L.timer.last = R.id;
    hub.L.timer.run = null;
  }

  function beginRun(id, min = 0) {
    const rem = hub.L.timer.rem?.id === id ? hub.L.timer.rem : null;
    const now = nowFn();
    const dur = (min || hub.L.plan.w) * 60_000;
    hub.L.timer.rem = null;
    hub.L.timer.peek = false;
    hub.L.timer.run = {
      id,
      at: now,
      ...(min || rem?.min ? { min: min || rem.min } : {}),
      ...(rem
        ? { end: now + rem.ms, dur: rem.dur }
        : dur
          ? { end: now + dur, dur }
          : {}),
    };
    $o("back").hidden = true;
    $o("js").textContent = "";
    hub.queueStateChange(["timer"]);
    hub.render();
    $o("foc").scrollTop = 0;
    $o("fb").focus({ preventScroll: true });
  }

  // Keeps the restart tab's five-minute history going, once per timer and only on the device that started it.
  function endFive(outcome, reason = null) {
    const title = hub.L.fiveTitle;
    if (!title) return;
    hub.L.fiveTitle = null;
    hub.persistLocal();
    onFiveEnd({ title, outcome, reason });
  }

  function startFiveMin(targetTaskId = null, onCancel = null, chosen = null) {
    onNavigateToday();
    const tState = tasks.getState();
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      pass: hub.pass,
      last: hub.L.timer.last,
      runId: targetTaskId || hub.L.timer.run?.id || null,
      stepsMap: hub.L.timer.steps,
      nowHHMM: nowKstHHMM(nowFn()),
      today: todayKst(nowFn()),
    });
    if (!view.task) {
      tasks.edit?.(null);
      return;
    }
    const title = view.step?.t ?? view.task.t;
    const action = chosen?.k === view.key ? chosen.t : firstStep(hub.L.firsts, title, Boolean(view.step));
    countIn(action || title, () => {
      hub.stopCatVideo();
      hub.L.timer.aft = null;
      hub.L.timer.rem = null;
      beginRun(view.task.id, 5);
      hub.L.timer.run.five = true;
      // Doing the subtask itself needs no smaller action before it: 완료 checks it off.
      if (action && action !== title) hub.L.timer.run.fa = { k: view.key, t: action };
      hub.L.fiveTitle = view.task.t;
      hub.L.timer.run.dur = 300_000;
      hub.L.timer.run.end = hub.L.timer.run.at + 300_000;
      hub.queueStateChange(["timer"]);
      hub.render();
    }, onCancel);
  }

  // Three seconds to breathe, or to change one's mind, before the timer starts.
  function countIn(text, start, onCancel = null) {
    hub.countCancel = onCancel;
    hub.readyAudio();
    $o("cw").textContent = text;
    $o("cnt").showModal();
    $o("cx").focus();
    let k = 3;
    const cn = $o("cn");
    const step = () => {
      if (!k) {
        hub.countCancel = null;
        $o("cnt").close();
        return start();
      }
      cn.textContent = String(k);
      [...$o("cdr").children].forEach((d, i) => d.classList.toggle("off", i >= k));
      k--;
      cn.classList.remove("go");
      void cn.offsetWidth;
      cn.classList.add("go");
      hub.buzz();
      hub.countdownTimer = setTimeout(step, 1000);
    };
    clearTimeout(hub.countdownTimer);
    step();
  }

  // A flower for every ten minutes, or a heart for each of the five.
  function drawRunRing(R, left) {
    const each = R.five ? 60_000 : 600_000;
    const all = Math.floor(R.dur / each);
    const key = `${R.five ? "five" : "run"}:${R.dur}`;
    const host = $o("arc");
    if (host.dataset.key !== key) {
      host.dataset.key = key;
      host.innerHTML = ringSvg({
        dots: R.five ? 25 : 50,
        dot: R.five ? 8 : 6,
        mark: R.five ? "heart" : "flower",
        marks: Array.from({ length: all }, (_, i) => ((i + 1) * each) / R.dur),
      });
    }
    const past = Math.max(0, R.dur - left);
    lightRing(host.firstChild, past / R.dur);
    const n = Math.floor(past / each);
    const text = R.five
      ? n ? `${n}분 회복했어` : "1분마다 하트가 켜져"
      : n ? `꽃 ${n}송이 피었어` : all ? "10분마다 꽃이 피어" : "";
    if ($o("cap").textContent !== text) $o("cap").textContent = text;
  }

  function pauseButton(button, shown, paused) {
    const label = paused ? "이어서 하기" : "일시정지";
    button.hidden = !shown;
    if (button.textContent === label) return;
    const path = paused
      ? "M1 0h2v8h-2zM3 1h1v6h-1zM4 2h1v4h-1zM5 3h2v2h-2z"
      : "M1 0h2v8h-2zM5 0h2v8h-2z";
    button.innerHTML = `<svg viewBox="0 0 8 8" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="${path}"/></svg>${label}`;
  }

  function togglePause() {
    const R = hub.L.timer.run;
    if (!R) return;
    hub.buzz();
    hub.readyAudio();
    $o("back").hidden = true;
    hub.L.timer.run = (R.hz ? resumeRun : pauseRun)(R, nowFn());
    hub.queueStateChange(["timer"]);
    tick();
  }

  function showingFirst(run, now) {
    return Boolean(run?.five && run.fa && run.fa.k === hub.currentView?.key &&
      timerRemainingMs(run, now) > 0);
  }

  function focusText(run, now) {
    const view = hub.currentView;
    if (!view?.task || view.task.id !== run.id) return;
    const title = view.step?.t ?? view.task.t;
    const first = showingFirst(run, now);
    const big = first ? run.fa.t : title;
    const over = run.five && timerFinished(run, now);
    const pic = `/assets/icons/${run.five ? "heart" : "flower"}.svg`;
    if (!$o("fdi").src.endsWith(pic)) $o("fdi").src = pic;
    const put = (id, text) => {
      const node = $o(id);
      if (node.textContent !== text) node.textContent = text;
    };
    put("fw", first ? title : view.step
      ? `${view.task.t}, ${view.totalSteps}단계 중 ${view.doneSteps + 1}단계`
      : view.totalSteps ? "단계를 모두 끝냈어요" : "");
    put("fb", big);
    $o("fb").classList.toggle("long", big.length > 18);
    if ($o("g2").hidden !== first) $o("g2").hidden = first;
    if ($o("five").hidden !== !run.five) $o("five").hidden = !run.five;
    put("fdt", first ? "했어요" : view.step && view.remainingSteps > 1 ? "완료하고 다음 단계" : "완료");
    put("fvt", over ? "5분 해냈어요. 여기서 그만해도 돼요."
      : run.hz ? "멈춰 있어요. 돌아오면 이어서 해요."
      : first ? "이것만 하면 시작한 거예요."
      : run.st ? "시작했어요! 이대로 조금만 더 해요." : "이 5분만 하면 돼요.");
  }

  function tick() {
    const now = nowFn();
    const clock = $c("clock");
    if (clock) {
      const { date, time } = moment(now);
      if (clock.textContent !== `${date} ${time}`) clock.textContent = `${date} ${time}`;
    }
    const R = hub.L.timer.run;
    if (R) {
      const ms = timerRemainingMs(R, now);
      if (R.end && !R.five && timerFinished(R, now)) {
        const id = R.id;
        const peek = hub.L.timer.peek;
        holdRun();
        hub.L.timer.peek = false;
        hub.L.timer.rem = null;
        hub.L.timer.aft = { id, peek, step: "ask", min: 30, did: Math.round((R.dur || 0) / 60_000) };
        hub.ringBell();
        if ($o("tim").open) $o("tim").close();
        hub.queueStateChange(["timer"]);
        hub.render();
        return;
      }
      const m = Math.floor(((hub.L.timer.ms[R.id] || 0) + runElapsedMs(R, now)) / 60_000);
      const tLabel = m ? `${m}분째` : "방금 시작";
      const over = Boolean(R.five && R.end && ms === 0);
      const clocked = timed(R);
      if (over && !R.rung) {
        R.rung = true;
        hub.ringBell();
        endFive("completed");
      }
      $o("tmr").hidden = !clocked;
      $o("foc").classList.toggle("hz", Boolean(R.hz));
      pauseButton($o("ps1"), clocked && !over, R.hz);
      pauseButton($o("ps2"), !clocked, R.hz);
      if (clocked) {
        $o("left").textContent = mmss(ms);
        drawRunRing(R, ms);
      }
      $o("pln").hidden = Boolean(R.five);
      $o("kit").hidden = !R.five || over;
      $o("foc").classList.toggle("five", Boolean(R.five));
      $o("plw").textContent = R.min ? `${R.min}분 하는 중` : hub.L.plan.w ? planLabel(hub.L.plan) : "시간 없이 하는 중";
      $o("more").hidden = !over;
      $o("fin2").hidden = !over;
      $o("fd").hidden = over;
      $o("jot").hidden = over && !$o("ji").value && ovRoot.activeElement !== $o("ji");
      $o("f2t").textContent = hub.currentView?.step ? "이 단계 해냄" : "내가 해냄";
      const paused = R.hz ? Math.floor((now - R.hz) / 60_000) : 0;
      $o("ft").textContent = !R.hz ? `하는 중, ${tLabel}` : paused > 0 ? `멈춘 지 ${hm(paused)}` : "잠깐 멈췄어요";
      focusText(R, now);
      if (hub.L.timer.peek && !hub.L.timer.won) {
        $c("nh").textContent = R.hz ? "멈춤" : "하는 중";
        $c("why").textContent = !clocked ? tLabel : over ? "5분 해냈어요" : `${mmss(ms)} 남음`;
        hub.finText(R.hz ? "이어서 하기" : "하던 일로 돌아가기");
        $c("other").hidden = true;
        $c("hate").hidden = true;
      }
    }

    const a = hub.L.timer.aft;
    if (a) {
      const ms = a.end ? Math.max(0, a.end - now) : 0;
      if (a.end && !ms && !a.rung) {
        a.rung = true;
        hub.ringBell();
        hub.queueStateChange(["timer"]);
      }
      if (!a.peek) {
        const ring = $o("aarc")?.firstChild;
        if (ring && a.step === "ask") {
          const early = a.early && a.run?.dur;
          lightRing(ring, early ? a.run.left / a.run.dur : 1);
          $o("al").textContent = mmss(early ? a.run.left : 0);
        } else if (ring) {
          lightRing(ring, a.end ? ms / (a.dur || 1) : 0);
          $o("al").textContent = mmss(ms);
        }
        const at = $o("at");
        if (a.step === "rest") {
          if (at) at.textContent = ms ? "쉬는 중" : "쉬는 시간 끝";
          const arh = $o("arh");
          if (!ms && arh) arh.textContent = "다 쉬었어요";
        }
        if (a.step === "cat" && at) {
          at.textContent = ms ? `${mmss(ms)} 남음` : "쉬는 시간 끝";
        }
      } else if (!hub.L.timer.won) {
        $c("nh").textContent = a.end ? "쉬는 중" : a.early ? "멈춤" : "시간 끝";
        $c("why").textContent = !a.end
          ? "다 했는지 알려 주세요"
          : ms
            ? `${mmss(ms)} 남음`
            : "다 쉬었어요";
        hub.finText("보던 화면으로 돌아가기");
        $c("other").hidden = true;
        $c("hate").hidden = true;
      }
    }

    const p = hub.L.timer.play;
    if (p?.end) {
      const ms = Math.max(0, p.end - now);
      $c("pt").textContent = mmss(ms);
      lightRing($c("parc").firstChild, ms / (p.dur || 1));
      if (!ms) {
        $c("sub").textContent = "노는 시간이 끝났어요.";
        if (!p.rung) {
          p.rung = true;
          hub.ringBell();
        }
      }
    }
  }

  $o("h1").onclick = () => {
    hub.L.timer.peek = true;
    hub.queueStateChange(["timer"]);
    hub.render();
    scrollTo(0, 0);
    $c("fin").focus({ preventScroll: true });
  };

  let ignoreDoneUntil = 0;
  $o("fd").onclick = () => {
    if (!hub.currentView?.task || !hub.L.timer.run || performance.now() < ignoreDoneUntil) return;
    if (showingFirst(hub.L.timer.run, nowFn())) {
      ignoreDoneUntil = performance.now() + 600;
      delete hub.L.timer.run.fa;
      hub.L.timer.run.st = true;
      hub.buzz();
      hub.queueStateChange(["timer"]);
      hub.render();
      $o("fb").focus({ preventScroll: true });
      return;
    }
    if (hub.currentView.step) {
      hub.finishCurrent(true, hub.currentView.task, hub.currentView.step);
      return;
    }
    const R = hub.L.timer.run;
    const left = timed(R) ? Math.max(1000, timerRemainingMs(R, nowFn())) : 0;
    holdRun();
    hub.L.timer.rem = null;
    hub.L.timer.aft = {
      id: R.id,
      step: "ask",
      early: true,
      min: 30,
      did: 0,
      run: { left, dur: R.dur, five: R.five, fa: R.fa, st: R.st, min: R.min, hz: Boolean(R.hz) },
    };
    hub.queueStateChange(["timer"]);
    hub.render();
  };

  $o("ps1").onclick = $o("ps2").onclick = togglePause;

  $o("fin2").onclick = () => {
    if (!hub.currentView?.task) return;
    hub.finishCurrent(Boolean(hub.currentView.step), hub.currentView.task, hub.currentView.step);
  };

  $o("more").onclick = () => {
    if (!hub.L.timer.run) return;
    hub.readyAudio();
    delete hub.L.timer.run.fa;
    hub.L.timer.run.end = nowFn() + 300_000;
    hub.L.timer.run.dur = 300_000;
    hub.L.timer.run.rung = false;
    hub.queueStateChange(["timer"]);
    tick();
    $o("fs").focus({ preventScroll: true });
  };

  $o("fs").onclick = () => {
    if (!hub.L.timer.run) return;
    const R = hub.L.timer.run;
    const left = timerRemainingMs(R, nowFn());
    holdRun();
    hub.L.timer.rem = null;
    hub.L.timer.aft = {
      id: R.id,
      step: "why",
      stop: true,
      min: 30,
      run: { left, dur: R.dur, five: R.five, fa: R.fa, st: R.st, min: R.min, hz: Boolean(R.hz) },
    };
    hub.queueStateChange(["timer"]);
    hub.render();
  };

  $o("jot").onsubmit = async (e) => {
    e.preventDefault();
    const title = $o("ji").value.trim();
    if (!title) return;
    $o("ji").value = "";
    $o("ji").blur();
    const res = await tasks.addNoDate(title);
    $o("js").textContent = res.ok
      ? "날짜 없음에 넣었어요. 하던 일로 돌아가요."
      : "할 일로 넣지 못했어요.";
    if (!res.ok && !$o("ji").value) $o("ji").value = title;
  };

  $o("jw").onclick = async () => {
    const text = $o("ji").value.trim();
    if (!text) return $o("ji").focus();
    $o("ji").value = "";
    $o("ji").blur();
    if (!connected()) {
      $o("js").textContent = "아이디어에 적어 뒀어요. 하던 일로 돌아가요.";
      return;
    }
    if (ideaDraft?.text !== text) ideaDraft = { text, key: uuid() };
    const res = await api("/api/memos", {
      method: "POST",
      timeoutMs: 15000,
      headers: { "Idempotency-Key": ideaDraft.key },
      body: JSON.stringify({ kind: "idea", content: text }),
    });
    $o("js").textContent = res?.ok
      ? "아이디어에 적어 뒀어요. 하던 일로 돌아가요."
      : "아이디어를 저장하지 못했어요.";
    if (res?.ok) ideaDraft = null;
    else if (!$o("ji").value) $o("ji").value = text;
  };

  $o("cx").onclick = () => {
    const fn = hub.countCancel;
    hub.countCancel = null;
    $o("cnt").close();
    fn?.();
  };
  $o("cnt").onclose = () => clearTimeout(hub.countdownTimer);
}
