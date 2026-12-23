import { esc, hm, nowKstHHMM, todayKst } from "./now-model.js";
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
  // The calendar event running now, so a missing hour never looks like a mistake.
  const running = (p) =>
    p.events.filter((e) => e.s <= p.now && e.e > p.now).sort((a, b) => b.e - a.e)[0];
  const RP = {
    plan() {
      const p = plan,
        { out } = place(p),
        go = plan.items.filter((x) => !p.keep.includes(x.id)),
        k = out.length;
      const L = [...out, ...p.events.filter((e) => e.e > plan.now && e.s < p.end)].sort(
        (a, b) => a.s - b.s,
      );
      return (
        rh("처음으로", "close", "지금 " + hhmm(plan.now)) +
        `<h3 tabindex="-1">${k ? `오늘은<br>이 ${k}개만 해요` : "오늘은 쉬고<br>내일 해요"}</h3><div class="lf"><span>${endLabel(p.end)}까지 ${hm(free(p))} 남음</span><button type="button" data-r="until">바꾸기</button></div><div>${L.map((o) => (o.x ? `<button type="button" class="sl" data-r="one:${p.items.indexOf(o.x)}"><b>${hhmm(o.s)}</b><span>${esc(o.x.t)}</span><small>${hm(o.d)}${p.now < 1440 && o.s >= 1440 ? "<br>내일 날짜" : ""}</small></button>` : `<div class="sl e"><b>${hhmm(o.s)}</b><span>${esc(o.t)}</span><small>일정</small></div>`)).join("")}</div>` +
        (go.length
          ? `<h4>내일로 보낼 일 ${go.length}개</h4><div>${go.map((x) => `<div class="tm"><span>${esc(x.t)}${deadline(x) ? `<small>${deadline(x)}</small>` : ""}</span><button type="button" data-r="add:${p.items.indexOf(x)}" aria-label="${esc(x.t)} 오늘 할래">오늘 할래</button></div>`).join("")}</div><p class="inf">미루기 횟수에는 안 들어가요</p>`
          : "") +
        `<div class="en">${rbt("save", k ? "이대로 하기" : "전부 내일로 보내기")}</div>`
      );
    },
    one() {
      const p = plan,
        x = p.items.find((x) => x.id == p.id),
        d = p.d,
        o = place(p).out.find((o) => o.x.id == p.id),
        own = p.own || ![30, 50, 90].includes(d);
      return (
        rh("다시 짠 오늘", "plan", o ? hhmm(o.s) : "") +
        `<h3 tabindex="-1">${esc(x.t)}</h3><h4>얼마나 걸릴까요?</h4><div role="radiogroup" aria-label="걸리는 시간">${[30, 50, 90].map((m) => rpk("d:" + m, hm(m), !own && d == m, m == 50 ? "기본" : "")).join("")}${rpk("own", "직접 정하기", own)}${own ? `<input class="wi" id="rn" type="number" inputmode="numeric" min="5" max="600" value="${d}" aria-label="걸리는 시간, 분">` : ""}</div><h4>순서와 날짜</h4>${rbt("first", "제일 먼저 하기", "sb")}${rbt("drop", "내일로 보내기", "sb")}<div class="en">${rbt("ok", "다 고쳤어요")}</div>`
      );
    },
    until() {
      const p = plan,
        e = p.e,
        opt = options(p),
        own = p.own || !opt.includes(e);
      return (
        rh(p.from == "last" ? "뒤로" : "다시 짠 오늘", p.from, "지금 " + hhmm(plan.now)) +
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
  const old = (state) => state.liveMode && !state.supportsDuration;
  async function open() {
    const state = tasks.getState(),
      day = todayKst(now()),
      items = candidates(state, day, picks());
    if (!state.replanReady || store.busy || !items.length || state.blocked || !state.initialLoaded)
      return close();
    if (old(state)) {
      close();
      return say(outdated);
    }
    const p = (plan = { day, items: structuredClone(items), end: 1440, len: new Map() });
    show("loading");
    render();
    const res = await api("/api/schedule?start=" + shift(day, -7) + "&end=" + shift(day, 2), {
      timeoutMs: 20000,
    });
    if (p !== plan) return;
    if (day !== todayKst(now())) return open();
    try {
      p.events = calendar(res, day);
    } catch {
      return show("error");
    }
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
    const fresh = place({ ...plan, now: current }, ids);
    if (
      JSON.stringify(plan.items) !== JSON.stringify(items) ||
      slots.some((o) => o.s < current) ||
      fresh.no.length ||
      (plan.step === "plan" && free({ ...plan, now: current }) <= 30)
    ) {
      plan.items = structuredClone(items);
      plan.now = current;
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
        p.d = p.len.get(x.id) ?? x.len ?? 50;
        p.own = false;
        return show("one");
      }
      case "d":
        p.d = +v;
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
        p.len.set(p.id, input ? Math.max(5, Math.min(600, Math.round(input.valueAsNumber))) : p.d);
        if (a === "first") p.keep = [p.id, ...p.keep.filter((i) => i !== p.id)];
        const lost = refit(p);
        if (lost) say("시간이 모자라서 " + lost + "개는 내일로 넘겼어요");
        return show("plan");
      }
      case "drop":
        p.keep = p.keep.filter((i) => i !== p.id);
        return show("plan");
      case "add": {
        const k = [...p.keep, p.items[+v].id];
        if (place(p, k).no.length)
          return say("시간이 모자라요. 하나를 빼거나 끝나는 시각을 바꿔 주세요");
        p.keep = k;
        return show("plan");
      }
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
    const count = late(candidates(state, day, picks()), minute()).length;
    line.hidden =
      !state.replanReady || timer || !state.initialLoaded || state.blocked || !(undo || count);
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
    return { open: !!plan, finished: !!n && undo.rows.every((x) => x.send) };
  }
  return {
    sync,
    open,
    invalidate: store.invalidate,
    destroy() {
      window.removeEventListener("storage", storageChanged);
    },
  };
}
