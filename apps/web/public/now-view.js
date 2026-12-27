// Draws the card and decides which screen is on top of it.
import { moment } from "./overdue-model.js";
import { phoneView } from "./phone-alarm.js";
import { group, setFinishedSteps } from "./tasks-model.js";
import { plantImage } from "./pixel-ui.js";
import * as PX from "./pixel-plants.js";
import { isNight } from "./sky.js";
import {
  dueText,
  esc,
  formatHeaderDate,
  hm,
  nowKstHHMM,
  pickCurrent,
  pickWish,
  plantText,
  safeHttpUrls,
  stripHttpUrls,
  todayKst,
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

export function addView(hub) {
  const { tasks, lockBackground, nowFn, connected, ovRoot, $c, $o } = hub;
  Object.assign(hub, { finText, render });

  hub.weather = "";
  let currentKey = "";
  hub.currentView = null;
  let plantKey = "";
  hub.plantFile = "/assets/icons/plant-1.svg";
  // The phone notice carries the plant as a picture, so it is also painted off screen.
  const plantCanvas = Object.assign(document.createElement("canvas"), { width: 32, height: 42 });
  // What the today tab puts on the card in place of the usual task.
  hub.instead = null;
  hub.pass = [];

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
    const mode = hub.daily.mode();
    const greet = !hub.front && mode === "normal" && (back || rp.greet);
    if (mode !== "normal") $c("rps").hidden = true;
    $c("now").classList.toggle("bk", greet);
    $c("now").classList.toggle("pl", Boolean(hub.L.timer.play));
    $c("nd").textContent = greet ? "" : formatHeaderDate(today);
    $c("wti").src = `/assets/icons/${/^(cloud|rain|snow)$/.test(hub.weather) ? `weather-${hub.weather}` : isNight(now) ? "moon" : "sun"}.svg`;
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      pass: hub.pass,
      last: hub.L.timer.last,
      runId: hub.L.timer.run?.id || hub.front,
      stepsMap: hub.L.timer.steps,
      nowHHMM,
      today,
    });
    hub.pass = view.pass;
    hub.currentView = view;
    if (!view.task) hub.front = null;

    const todayLeft = todayTopTasks(tState.items, today).length;
    const todayDone = hub.getDoneToday();
    const reviewing = hub.overdue.sync(inUse || rp.open);
    ovRoot.host.toggleAttribute("data-overdue", reviewing);
    const x = view.task;
    const step = view.step;
    const later = view.later;
    hub.daily.update({
      greet,
      busy: inUse,
      done: todayDone,
      chosen: Boolean(hub.front),
      ready: !unavailableTasks && (!connected() || tState.liveMode),
    });
    hub.instead =
      unavailableTasks || greet || inUse || hub.front
        ? null
        : hub.daily.card({ task: x, title: step?.t ?? x?.t, left: todayLeft, done: todayDone });
    // Nothing left today: say whether something was done, and offer what is written down.
    const idle =
      !unavailableTasks && !greet && !inUse && !hub.front && !x && !todayLeft && mode !== "rest" && !hub.instead?.big && !rp.finished && !rp.open;
    const counted = !connected() || (hub.serverAvailable && hub.countedDay === today);
    if (idle && counted) {
      const text = mode === "low" ? todayDone && "이만하면 충분해요" : todayDone ? "이제 마음 편히 쉬어도 돼요" : "화분은 그대로 있어요";
      if (text) hub.instead = { ...hub.instead, plant: { ...hub.instead?.plant, text } };
    }
    hub.suggest.sync(idle && !reviewing);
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
    if (!showFoc) hub.editing = null;
    $o("foc").hidden = !showFoc;
    if (showFoc) {
      hub.focusText(hub.L.timer.run, nowFn());
      hub.drawRunCards(x, step);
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
      const art = hub.picture(w.t, 64);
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
    const setting = hub.alarm.sync(
      ready && hub.alarm.on ? phoneView(tState, hub.L.timer, plantCanvas.toDataURL(), today, {
        ...hub.daily.known(),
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
}
