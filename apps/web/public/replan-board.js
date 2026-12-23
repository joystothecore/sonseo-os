import { esc, hm, nowKstHHMM, todayKst } from "./now-model.js";
import {
  autoLength,
  chain,
  clampLength,
  lengthChoices,
  openSubtasks,
  pickedLength,
  timeKey,
} from "./tasks-model.js";
import {
  dayMinute,
  defaultEnd,
  hhmm,
  endLabel,
  days,
  shift,
  until,
  options,
  candidates,
  late,
  free,
  place,
  auto,
  refit,
  calendar,
  changes,
  setLength,
} from "./replan-model.js";
import { createStore, outdated, failed, retryable } from "./replan-store.js";

export function mountReplan({
  tasks,
  api,
  storage,
  now,
  say,
  render,
  startFiveMin,
  card,
  overlay,
  reset,
  picks,
}) {
  const store = createStore({ tasks, storage, locks: navigator.locks, now, say, reset, render });
  const pane = overlay("rp"),
    body = overlay("rb"),
    line = card("rps"),
    button = card("rpb");
  function storageChanged(event) {
    if (event.key === "replan.live" || event.key === "replan.demo") render();
  }
  window.addEventListener("storage", storageChanged);
  const minute = () => dayMinute(nowKstHHMM(now()));
  let plan = null;
  const deadline = (x) =>
    !x.dl || x.dl > plan.day
      ? ""
      : x.dl === plan.day
        ? "오늘 마감"
        : "마감 " + days(plan.day, x.dl) + "일 지남";
  const rh = (b, a, r) =>
      `<div class="nt"><button class="home" type="button" data-r="${a}">${b}</button><span>${r}</span></div>`,
    rbt = (a, t, c = "pr", n) =>
      `<button type="button" class="ab ${c}" data-r="${a}">${t}${n ? `<span>${n}</span>` : ""}</button>`,
    rpk = (a, t, on, n) =>
      `<button type="button" class="pk" role="radio" data-r="${a}" aria-checked="${on}"><i></i><b>${t}</b><small>${n || ""}</small></button>`;
  const lengthText = (p, x) => {
    const set = setLength(p, x),
      subs = openSubtasks(x, p.chk);
    return (set === null && subs ? `하위 ${subs}개 ` : "") + hm(set ?? autoLength(x, p.chk));
  };
  // The calendar event running now, so a missing hour never looks like a mistake.
  const running = (p) =>
    p.events.filter((e) => e.s <= p.now && e.e > p.now).sort((a, b) => b.e - a.e)[0];
  const RP = {
    plan() {
      const p = plan,
        { out } = place(p),
        k = out.length,
        n = p.items.length - k,
        kept = p.events.filter((e) => e.e > p.now && e.s < p.end);
      const row = (x) => {
        const o = out.find((o) => o.x === x),
          i = p.items.indexOf(x),
          when = o
            ? (p.now < 1440 && o.s >= 1440 ? "자정 넘어 " : "오늘 ") + hhmm(o.s)
            : "내일" + (x.time ? " " + x.time : ""),
          due = deadline(x),
          text = `<b>${esc(x.t)}</b><span>${when}, ${lengthText(p, x)}</span>${due ? `<small>${due}</small>` : ""}`;
        return (
          `<div class="dy ${o ? "t" : ""}">` +
          (o
            ? `<button type="button" class="nm" data-r="one:${i}" aria-label="${esc(x.t)}, 걸리는 시간 고치기">${text}</button>`
            : `<div class="nm">${text}</div>`) +
          `<div class="tg2" role="group" aria-label="${esc(x.t)}"><button type="button" data-r="add:${i}" aria-pressed="${!!o}">오늘</button><button type="button" data-r="del:${i}" aria-pressed="${!o}">내일</button></div></div>`
        );
      };
      const rows = [...p.items].sort(chain((x) => timeKey(x.time) || "99"));
      const section = (title, list) =>
        list.length ? `<h4 class="sm">${title}</h4><div>${list.map(row).join("")}</div>` : "";
      return (
        rh("처음으로", "close", "지금 " + hhmm(p.now)) +
        `<h3 tabindex="-1">오늘 할 것만 남겨요</h3><div class="lf"><span>${endLabel(p.end)}까지 ${hm(free(p))}, 오늘 ${k}개</span><button type="button" data-r="until">바꾸기</button></div>` +
        section("시간이 지난 일", rows.filter((x) => p.late.has(x.id))) +
        section("아직 남은 일", rows.filter((x) => !p.late.has(x.id))) +
        (kept.length
          ? `<p class="inf">${kept.map((e) => hhmm(e.s) + " " + esc(e.t)).join(", ")} 시간은 비워 뒀어요.</p>`
          : "") +
        `<div class="en">${rbt("save", !k ? `${n}개 모두 내일로 보내기` : n ? `${n}개는 내일로 보내고 시작` : "이대로 시작")}</div>`
      );
    },
    one() {
      const p = plan,
        x = p.items.find((x) => x.id == p.id),
        d = p.d,
        o = place(p).out.find((o) => o.x.id == p.id),
        auto = autoLength(x, p.chk),
        subs = openSubtasks(x, p.chk),
        choices = lengthChoices(x, p.chk),
        own = p.own || !choices.some((m) => pickedLength(m, d, auto));
      return (
        rh("뒤로", "plan", o ? hhmm(o.s) : "") +
        `<h3 tabindex="-1">${esc(x.t)}</h3><h4>얼마나 걸릴까요?</h4><div role="radiogroup" aria-label="걸리는 시간">${choices.map((m) => rpk("d:" + (m ?? "auto"), hm(m ?? auto), !own && pickedLength(m, d, auto), m ? "" : subs ? `하위 할 일 ${subs}개` : "기본")).join("")}${rpk("own", "직접 정하기", own)}${own ? `<input class="wi" id="rn" type="number" inputmode="numeric" min="5" max="600" value="${d ?? auto}" aria-label="걸리는 시간, 분">` : ""}</div><h4>순서와 날짜</h4>${rbt("first", "제일 먼저 하기", "sb")}${rbt("drop", "내일로 보내기", "sb")}<div class="en">${rbt("ok", "다 고쳤어요")}</div>`
      );
    },
    until() {
      const p = plan,
        e = p.e,
        opt = options(p),
        own = p.own || !opt.includes(e);
      return (
        rh("뒤로", p.from, "지금 " + hhmm(plan.now)) +
        `<h3 tabindex="-1">오늘은<br>언제까지 할까요?</h3><div role="radiogroup" aria-label="끝나는 시각" style="margin-top:14px">${opt.map((v) => rpk("e:" + v, endLabel(v) + "까지", !own && e == v, hm(free(p, v)))).join("")}${rpk("own", "직접 정하기", own, own ? hm(free(p, e)) : "")}${own ? `<input class="wi" id="rt" type="time" value="${hhmm(e)}" aria-label="끝나는 시각">` : ""}</div><p class="inf">${running(p) ? `지금 '${esc(running(p).t)}' 일정이 ${endLabel(running(p).e)}까지 있어요.<br>` : ""}캘린더 일정 시간은 이미 뺐어요.${p.now < 1440 ? "<br>자정을 넘긴 일은 내일 날짜로 저장돼요." : ""}</p><div class="en">${rbt("re", "이 시간으로 다시 짜기")}</div>`
      );
    },
    fail: failure,
    last() {
      const x = plan.items[0];
      return (
        rh("처음으로", "close", "지금 " + hhmm(plan.now)) +
        `<h3 tabindex="-1">${hm(free(plan))} 남았어요.<br>하나만 5분 할까요?</h3><p class="bt1">${[x.rank && esc(x.rank) + "순위", deadline(x)].filter(Boolean).join(", ")}</p><p class="bt2">${esc(x.t)}</p><div class="en">${rbt("five", "5분만 하기")}${rbt("none", "오늘은 여기까지", "sb", "남은 일은 내일로 보내요")}${rbt("until", "더 늦게까지 할래요", "qt")}</div>`
      );
    },
  };

  function failure() {
    const r = store.record,
      bad = failed(r),
      n = r.rows.filter(x => x.status === "done").length;
    const reasons = {
      changed: "다른 곳에서 바뀌었어요",
      missing: "없어진 할 일이에요",
      unknown: "저장됐는지 확인하지 못했어요",
      pending: r.undo ? "되돌리지 못했어요" : "아직 오늘에 있어요",
    };
    return (
      rh("처음으로", "leave", (n + bad.length) + "개 중 " + n + "개 저장") +
      '<h3 tabindex="-1">' +
      (r.undo ? "되돌리지 못한 일 " + bad.length + "개" : bad.length + "개는<br>아직 못 옮겼어요") +
      "</h3>" +
      (n
        ? '<p class="inf" style="margin-top:6px;font-size:16px">나머지 ' + n + "개는 잘 저장됐어요.</p>"
        : "") +
      bad
        .map(
          (x) =>
            '<div class="sl" style="grid-template-columns:minmax(0,1fr) auto;margin-top:22px;border:0"><span>' +
            esc(store.name(x)) +
            "</span><small>" +
            reasons[x.status] +
            "</small></div>",
        )
        .join("") +
      '<div class="en">' +
      (bad.some(retryable) ? rbt("retry", "다시 시도") : "") +
      (r.undo ? "" : rbt("undo", "전부 되돌리기", "sb")) +
      rbt("leave", "이대로 두기", "qt") +
      "</div>"
    );
  }
  function show(step, focus) {
    plan.step = step;
    pane.hidden = false;
    body.innerHTML = RP[step]
      ? RP[step]()
      : rh("처음으로", "close", "") +
        (step === "loading"
          ? '<h3 tabindex="-1">일정을 확인하고 있어요</h3>'
          : '<h3 tabindex="-1">캘린더 일정을 불러오지 못했어요</h3><p class="inf">일정을 확인한 뒤 다시 짤 수 있어요</p><div class="en">' +
            rbt("reload", "다시 불러오기") +
            "</div>");
    if (!focus) pane.scrollTop = 0;
    body.querySelector(focus || "h3")?.focus({ preventScroll: true });
  }
  function close() {
    plan = null;
    pane.hidden = true;
    body.replaceChildren();
    render();
    card("fin").focus({ preventScroll: true });
  }
  // The calendar as last read. The greeting shows the time it leaves for today.
  let seen = null;
  async function schedule(day) {
    const mine = (seen = { day, at: now(), events: seen?.day === day ? seen.events : null, busy: true });
    let events = null;
    try {
      const res = await api("/api/schedule?start=" + shift(day, -7) + "&end=" + shift(day, 2), {
        timeoutMs: 20000,
      });
      events = calendar(res, day);
    } catch {}
    Object.assign(mine, { events, failed: !events, busy: false });
    return events;
  }
  function peek(day) {
    if (seen?.day === day && (seen.busy || now() - seen.at < (seen.failed ? 60_000 : 300_000))) return;
    schedule(day).then(render);
  }
  const old = (state) => state.liveMode && !state.supportsDuration;
  async function open() {
    if (store.busy) {
      close();
      return say("저장하고 있어요. 잠시 뒤 다시 눌러 주세요");
    }
    const state = tasks.getState(),
      day = todayKst(now()),
      items = candidates(state, day, picks());
    if (!state.replanReady || store.busy || !items.length || state.blocked || !state.initialLoaded)
      return close();
    if (old(state)) {
      close();
      return say(outdated);
    }
    const p = (plan = {
      day,
      items: structuredClone(items),
      chk: state.chk,
      end: 1440,
      len: new Map(),
      late: new Set(late(items, minute(), state.chk).map((x) => x.id)),
    });
    show("loading");
    render();
    const events = await schedule(day);
    if (p !== plan) return;
    if (day !== todayKst(now())) return open();
    if (!events) return show("error");
    p.events = events;
    p.now = minute();
    p.end = defaultEnd(p.now);
    auto(p);
    show(p.step);
  }
  function save(ids) {
    const state = tasks.getState(),
      day = todayKst(now()),
      current = minute();
    if (!state.replanReady || state.blocked || !state.initialLoaded || old(state)) return open();
    const items = candidates(state, day, picks());
    if (!items.length) {
      close();
      return say("시간이 지나서 다시 맞췄어요");
    }
    if (plan.day !== day) return open();
    const slots = place(plan, ids).out;
    plan.chk = state.chk;
    const fresh = place({ ...plan, now: current }, ids);
    if (
      JSON.stringify(plan.items) !== JSON.stringify(items) ||
      slots.some((o) => o.s < current) ||
      fresh.no.length ||
      (plan.step === "plan" && free({ ...plan, now: current }) <= 30)
    ) {
      plan.items = structuredClone(items);
      plan.now = current;
      plan.late = new Set(late(items, current, state.chk).map((x) => x.id));
      if (current >= 1440 && plan.end <= current) plan.end = defaultEnd(current);
      const lost = refit(plan, ids);
      if (free(plan) <= 30) auto(plan);
      show(plan.step);
      return say(
        "시간이 지나서 다시 맞췄어요" + (lost ? ". " + lost + "개는 내일로 넘겼어요" : ""),
      );
    }
    store.start("save", changes({ ...plan, now: current }, ids), close);
  }
  body.oninput = (e) => {
    if (e.target.id === "rt" && e.target.value) {
      plan.e = until(e.target.value, plan.now);
      body.querySelector('[data-r="own"] small').textContent = hm(free(plan, plan.e));
    }
  };
  body.onclick = (e) => {
    const b = e.target.closest("[data-r]"),
      p = plan;
    if (!p || !b || !body.contains(b)) return;
    overlay("toast").hidden = true;
    const [a, v] = b.dataset.r.split(":"),
      stay = () => show(p.step, '[data-r="' + b.dataset.r + '"]');
    if ((a === "retry" || a === "undo") && old(tasks.getState())) return say(outdated);
    if (a !== "close" && p.day && p.day !== todayKst(now())) return open();
    switch (a) {
      case "close":
        return close();
      case "reload":
        return open();
      case "plan":
      case "last":
        return show(a);
      case "until":
        p.from = p.step;
        // Asking for more time from the short-day screen starts at the first later choice.
        p.e = (p.from === "last" ? options(p).find((e) => free(p, e) > 30) : null) ?? p.end;
        p.own = false;
        return show("until");
      case "e":
        p.e = +v;
        p.own = false;
        return stay();
      case "re":
        if (overlay("rt") && !overlay("rt").value) return overlay("rt").focus();
        if (p.from === "last" && free(p, p.e) <= 30)
          return say("이 시각까지는 " + hm(free(p, p.e)) + " 남아요. 더 늦은 시각을 골라 주세요");
        p.end = p.e;
        auto(p);
        return show(p.step);
      case "one": {
        const x = p.items[+v];
        p.id = x.id;
        p.d = setLength(p, x);
        p.own = false;
        return show("one");
      }
      case "d":
        p.d = v === "auto" ? null : +v;
        p.own = false;
        return stay();
      case "own":
        p.own = true;
        show(p.step);
        (overlay("rn") || overlay("rt")).focus();
        return overlay("rn")?.select();
      case "ok":
      case "first": {
        const input = overlay("rn");
        if (input && (!input.value || !Number.isFinite(input.valueAsNumber))) return input.focus();
        p.len.set(p.id, input ? clampLength(input.valueAsNumber) : p.d);
        if (a === "first") p.keep = [p.id, ...p.keep.filter((i) => i !== p.id)];
        const lost = refit(p);
        if (lost) say("시간이 모자라서 " + lost + "개는 내일로 넘겼어요");
        return show("plan");
      }
      case "drop":
        p.keep = p.keep.filter((i) => i !== p.id);
        return show("plan");
      case "add": {
        if (p.keep.includes(p.items[+v].id)) return;
        const k = [...p.keep, p.items[+v].id];
        if (place(p, k).no.length)
          return say("시간이 모자라요. 하나를 빼거나 끝나는 시각을 바꿔 주세요");
        p.keep = k;
        return stay();
      }
      case "del":
        p.keep = p.keep.filter((i) => i !== p.items[+v].id);
        return stay();
      case "save":
        return save(p.keep);
      case "none":
        return save([]);
      case "retry":
      case "undo":
        return store.start(a, null, close);
      case "leave":
        store.leave();
        return close();
      case "five":
        close();
        return startFiveMin(p.items[0].id, render);
    }
  };
  button.onclick = () => (store.undo ? store.start("undo", null, close) : !store.busy && open());
  function sync(state, day, timer) {
    if (state.replanReady) store.sync(state, day);
    const r = store.record,
      undo = store.undo?.day === day ? store.undo : null,
      n = undo?.rows.filter((x) => x.send).length;
    const count = late(candidates(state, day, picks()), minute(), state.chk).length;
    const ready = !!state.replanReady && !timer && state.initialLoaded && !state.blocked;
    if (ready && count && !plan && !store.busy && !old(state)) peek(day);
    // Without the calendar nothing can be planned, so the card stays usable and
    // the line below it offers another try.
    const current = seen?.day === day ? seen : null;
    const greet = ready && count > 0 && !old(state) && !(current?.failed);
    const left =
      greet && current?.events
        ? free({ now: minute(), end: defaultEnd(minute()), events: current.events })
        : null;
    line.hidden = !ready || !(undo || (count && !greet));
    card("rpt").textContent = undo
      ? n
        ? "내일로 " + n + "개 보냈어요"
        : "오늘을 다시 짰어요"
      : "시간이 지난 일 " + count + "개";
    button.textContent = undo ? "되돌리기" : "오늘 다시 짜기";
    if (plan?.day && store.checking) {
      plan = null;
      pane.hidden = true;
    }
    if (plan?.step === "fail" && !store.busy && (!r || !failed(r).length)) {
      plan = null;
      pane.hidden = true;
    }
    if (
      !timer &&
      !store.busy &&
      r &&
      failed(r).length &&
      !plan &&
      document.getElementById("tab-today").classList.contains("active")
    ) {
      plan = {};
      show("fail");
    }
    if (plan?.day && plan.day !== day)
      queueMicrotask(() => {
        if (plan?.day && plan.day !== todayKst(now())) open();
      });
    pane.getRootNode().host.toggleAttribute("data-replan", !!plan);
    return { open: !!plan, greet, left, finished: !!n && undo.rows.every((x) => x.send) };
  }
  return {
    sync,
    open,
    close() {
      if (plan && !store.busy) close();
    },
    invalidate: store.invalidate,
    destroy() {
      window.removeEventListener("storage", storageChanged);
    },
  };
}
