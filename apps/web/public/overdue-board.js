import { dead, iso, md } from "./tasks-model.js";
import { esc, nowKstHHMM } from "./now-model.js";
import { STEP, change, put, received, result, saturday, snapshot, span, targets } from "./overdue-model.js";

const FAILED = ["changed", "missing", "unknown", "pending"];
const retryable = (l) => ["unknown", "pending"].includes(l.status);

// Goes through overdue tasks one at a time. The screen moves on at once and each
// choice is saved behind it, in the same queue as every other task change.
export function mountOverdue({ tasks, now, say, buzz, render, overlay, goHome, goList, openReplan }) {
  const io = tasks.replan,
    pane = overlay("ov"),
    body = overlay("ob");
  const picks = new Set();
  let S = null,
    waiting = [],
    pickedAt = 0;

  const list = () => {
    const { items, chk } = tasks.getState();
    return targets(items, chk);
  };
  const ready = () => {
    const s = tasks.getState();
    return s.initialLoaded && !s.blocked;
  };
  const saved = (s) => s.log.filter((l) => l.pick !== "skip");
  const failed = (s) => s.log.filter((l) => FAILED.includes(l.status));
  const chosenToday = (s) => s.log.filter((l) => l.pick === "today" && !["left", ...FAILED].includes(l.status));

  const head = (label, action, right = "") =>
      `<div class="nt"><button class="home" type="button" data-o="${action}">${label}</button><span>${right}</span></div>`,
    btn = (action, text, kind = "pr", note) =>
      `<button type="button" class="ab ${kind}" data-o="${action}">${text}${note ? `<span>${note}</span>` : ""}</button>`,
    radio = (value, text, note = "") =>
      `<button type="button" class="pk" role="radio" data-o="p:${value}" aria-checked="${S.p === value}"><i></i><b>${text}</b><small>${note}</small></button>`;
  const back = () => (S.from === "list" ? "지난 할 일" : "처음으로");
  const did = (l) =>
    l.pick === "today"
      ? "오늘로"
      : l.pick === "box"
        ? "보관함으로"
        : l.pick === "del"
          ? "삭제했어요"
        : l.pick === "skip"
          ? "그대로 두기"
          : !l.date
            ? "날짜 없이"
            : l.date === iso(1)
              ? "내일로"
              : md(l.date) + "요일로";
  const lastPick = () => {
    const l = S.log.at(-1);
    return l
      ? `<div class="oz"><span>${esc(l.title)}, ${did(l)}</span>${l.pick === "del" ? "" : '<button type="button" data-o="undo">되돌리기</button>'}</div>`
      : "";
  };

  const screens = {
    one() {
      const x = io.find(S.ids[S.i]),
        { from, end } = span(S.i, S.ids.length);
      return (
        head(back(), "close", `${end - from}개 중 ${S.i - from + 1}개`) +
        `<h3 tabindex="-1">이거, 아직 할까요?</h3><p class="od">${[x.d && md(x.d), x.rank && x.rank + "순위"].filter(Boolean).join(", ")}</p><p class="bt2 ${x.t.length > 18 ? "long" : ""}">${esc(x.t)}</p><div class="ox">${dead(x)}${x.sub.length ? `<p>하위 할 일 ${x.sub.length}개</p>` : ""}${x.m ? `<p>${esc(x.m)}</p>` : ""}</div>` +
        `<div class="en">${lastPick()}${btn("today", "오늘 할래")}${btn("later", "다른 날로", "sb")}<div class="o2">${btn("box", "버리기", "sb", "보관함에 넣기")}${btn("ask", "삭제하기", "sb", "완전히 지우기")}</div>${btn("skip", "모르겠어요, 넘기기", "qt")}</div>`
      );
    },
    ask() {
      const x = io.find(S.ids[S.i]);
      return (
        head("뒤로", "one") +
        `<h3 tabindex="-1">완전히 지울까요?</h3><p class="bt2 ${x.t.length > 18 ? "long" : ""}" style="margin-top:14px">${esc(x.t)}</p><p class="inf" style="font-size:16px">구글 할 일에서도 지워지고 되돌릴 수 없어요.${x.sub.length ? ` 하위 할 일 ${x.sub.length}개도 함께 지워요.` : ""}</p>` +
        `<div class="en">${btn("del", "삭제하기")}${btn("one", "그만두기", "sb")}</div>`
      );
    },
    day() {
      const x = io.find(S.ids[S.i]),
        none = S.p === "n";
      return (
        head("뒤로", "one") +
        `<h3 tabindex="-1">언제 할까요?</h3><p class="inf" style="margin-top:4px;font-size:16px">${esc(x.t)}</p><div role="radiogroup" aria-label="옮길 날" style="margin-top:14px">${radio("t", "내일", md(S.dates.t))}${radio("s", S.nextWeek ? "다음 토요일" : "이번 토요일", md(S.dates.s))}${radio("n", "날짜 없이 두기")}${radio("o", "직접 고르기")}${S.p === "o" ? `<input class="wi" id="od" type="date" min="${iso()}" value="${S.day}" aria-label="옮길 날짜">` : ""}</div>` +
        (none && x.dl && x.dl < iso() ? `<p class="inf">날짜 없이 두면 지난 마감일은 지워져요.</p>` : "") +
        `<div class="en">${btn("move", none ? "날짜 없이 두기" : "이날로 옮기기")}</div>`
      );
    },
    sum() {
      const rest = S.ids.length - S.i,
        count = (f) => S.log.filter(f).length;
      const rows = [
        ["오늘 할 일로", count((l) => l.pick === "today")],
        ["다른 날로", count((l) => l.pick === "day" && l.date)],
        ["날짜 없이", count((l) => l.pick === "day" && !l.date)],
        ["보관함으로", count((l) => l.pick === "box")],
        ["삭제", count((l) => l.pick === "del")],
        ["그대로 두기", count((l) => l.pick === "skip")],
      ].filter(([, n]) => n);
      return (
        head(back(), "close", rest ? rest + "개 남음" : "") +
        `<h3 tabindex="-1">${rest ? `${S.i}개 봤어요.<br>여기까지 해도 돼요` : "지난 할 일을<br>다 봤어요"}</h3><div class="ol">${rows.map(([t, n]) => `<div><span>${t}</span><b>${n}개</b></div>`).join("")}</div>` +
        `<div class="en">${lastPick()}${btn("done", rest ? "여기까지 하기" : "다 했어요")}${rest ? btn("more", `${Math.min(STEP, rest)}개 더 보기`, "sb") : ""}</div>`
      );
    },
    fail() {
      const bad = failed(S),
        all = saved(S).length,
        ok = all - bad.length;
      const reasons = {
        changed: "다른 곳에서 바뀌었어요",
        missing: "없어진 할 일이에요",
        unknown: "저장됐는지 확인하지 못했어요",
        pending: "아직 지난 할 일에 있어요",
      };
      return (
        head(back(), "leave", `${all}개 중 ${ok}개 저장`) +
        `<h3 tabindex="-1">${bad.length}개는<br>아직 못 옮겼어요</h3>` +
        (ok ? `<p class="inf" style="margin-top:6px;font-size:16px">나머지 ${ok}개는 잘 저장됐어요.</p>` : "") +
        `<div class="of">${bad.map((l) => `<div class="sl"><span>${esc(l.title)}</span><small>${reasons[l.status]}</small></div>`).join("")}</div>` +
        `<div class="en">${bad.some(retryable) ? btn("retry", "다시 시도") : ""}${btn("all", "전부 되돌리기", "sb")}${btn("leave", "이대로 두기", "qt")}</div>`
      );
    },
    fin() {
      const rows = chosenToday(S);
      return (
        head("처음으로", "home", "지금 " + nowKstHHMM(now())) +
        `<h3 tabindex="-1">오늘 할 일에<br>${rows.length}개를 넣었어요</h3><div class="ol">${rows.map((l) => `<div><b>${esc(l.title)}</b></div>`).join("")}</div><p class="inf" style="font-size:16px">남은 시간에 맞춰 언제 할지 정해 볼까요?</p>` +
        `<div class="en">${btn("plan", "오늘 다시 짜기")}${btn("home", "처음으로", "sb")}</div>`
      );
    },
    wait: () => head("처음으로", "home") + '<h3 tabindex="-1">고른 것을 저장하고 있어요</h3>',
  };

  function show(step, focus = "h3") {
    S.step = step;
    pane.hidden = false;
    body.innerHTML = screens[step]();
    if (focus === "h3") pane.scrollTop = 0;
    body.querySelector(focus)?.focus({ preventScroll: true });
  }
  function hide() {
    S = null;
    pane.hidden = true;
    body.replaceChildren();
  }
  function leave() {
    const s = S;
    hide();
    // A failure can appear long after the session was closed; stay where they are then.
    if (s.closed) return render();
    s.closed = true;
    if (s.from === "list") goList();
    else goHome();
  }

  function enqueue(s, job) {
    s.pending++;
    io.enqueue(job).then(() => {
      if (!--s.pending) settled(s);
    });
  }
  function settled(s) {
    if (s.undoFailed) {
      say(`${s.undoFailed}개는 되돌리지 못했어요`);
      s.undoFailed = s.reverted = 0;
    } else if (s.reverted) {
      say(s.reverted > 1 ? "삭제한 것 말고는 고르기 전으로 돌렸어요" : "고르기 전으로 돌렸어요");
      s.reverted = 0;
    }
    if (s.finished && failed(s).length) {
      s.wait = false;
      if (S === s) return show("fail");
      waiting.push(s);
    } else if (s.wait) return plan(s);
    else if (s.notice) say(`고른 ${s.notice}개는 저장했어요`);
    s.notice = 0;
    render();
  }

  function apply(l, side) {
    const x = io.find(l.id);
    if (x) {
      put(x, l[side]);
      x.arc = side === "after" && l.pick === "box";
    }
    if (l.pick === "del") {
      if (side === "after") l.restore = io.detach(l.id);
      else l.restore?.();
    }
    if (l.pick === "today") picks[side === "after" ? "add" : "delete"](l.id);
  }
  function save(s, l) {
    l.status = "queued";
    apply(l, "after");
    enqueue(s, async () => {
      if (l.undone) return;
      l.status = "sending";
      const verb = { box: "archive", del: "delete" }[l.pick] || "update";
      const r = await io.update(l.id, { ...l.fields, expected: l.before, ...(l.pick === "del" && { whole: true }) }, verb);
      l.id = io.resolve(l.id);
      l.status = result(r);
      // An old task can keep a time written in its title, so undo from what Google has.
      if (r.ok && r.task?.dueDate) l.after = received(r.task);
      if (l.status !== "done" && !l.undone) {
        apply(l, "before");
        io.refresh();
      }
    });
  }
  function revert(s, l) {
    const untouched = l.status === "queued";
    if (l.pick === "del" && l.status === "done") return;
    l.undone = true;
    apply(l, "before");
    if (untouched) return;
    enqueue(s, async () => {
      // Anything else never reached Google, or belongs to a newer edit.
      if (!["done", "unknown"].includes(l.status)) return;
      if (l.pick === "del") return;
      const fields = Object.fromEntries(Object.keys(l.fields).map((k) => [k, l.before[k]]));
      const r = await io.update(l.id, { ...fields, expected: l.after }, l.pick === "box" ? "unarchive" : "update");
      if (!r.ok) s.undoFailed++;
    });
  }

  function open(from = "home") {
    if (S) return;
    if (!ready()) return say("연결 상태를 확인해 주세요.");
    const ids = list().map((x) => x.id);
    if (!ids.length) return from === "home" ? goHome() : undefined;
    S = { ids, i: 0, log: [], from, pending: 0, undoFailed: 0, reverted: 0, notice: 0 };
    show("one");
    render();
  }
  // Tasks finished or moved elsewhere meanwhile are no longer asked about.
  function next(pause = false) {
    const live = new Set(list().map((x) => x.id));
    S.ids = S.ids.filter((id, i) => i < S.i || live.has(io.resolve(id)));
    show(S.i >= S.ids.length || (pause && S.i % STEP === 0) ? "sum" : "one");
  }
  function pick(kind, date) {
    if (!ready()) return say("연결 상태를 확인해 주세요.");
    const x = io.find(S.ids[S.i]);
    if (!x || !list().includes(x)) {
      say("다른 곳에서 바뀐 일이라 넘어갈게요");
      return next();
    }
    const before = snapshot(x),
      fields = kind === "skip" ? {} : change(x, kind, date),
      l = { id: x.id, title: x.t, pick: kind, date, fields, before, after: { ...before, ...fields }, status: "skip" };
    S.log.push(l);
    S.i++;
    pickedAt = performance.now();
    if (kind !== "skip") {
      io.touch([x.id]);
      save(S, l);
      io.refresh();
    }
    next(true);
  }
  function done() {
    S.finished = true;
    if (!S.pending && failed(S).length) return show("fail");
    if (S.closed || S.quit || !chosenToday(S).length) return leave();
    show("fin");
  }
  // Replanning must build on what was just saved, so it starts after the queue is empty.
  async function plan(s) {
    await tasks.load();
    if (S !== s || !s.wait) return;
    s.closed = true;
    hide();
    goHome();
    if (!ready()) return say("연결 상태를 확인해 주세요.");
    openReplan();
  }

  body.oninput = (e) => {
    if (e.target.id === "od" && e.target.value) S.day = e.target.value;
  };
  body.onclick = (e) => {
    const b = e.target.closest("[data-o]");
    if (!b || !S) return;
    const [action, value] = b.dataset.o.split(":");
    // The next task takes over the same spot, so a double tap must not answer for it.
    if (["today", "box", "skip", "later", "ask"].includes(action) && performance.now() - pickedAt < 350) return;
    overlay("toast").hidden = true;
    buzz();
    const s = S;
    switch (action) {
      case "today":
      case "box":
      case "skip":
      case "del":
        return pick(action);
      case "ask":
        return show(io.find(s.ids[s.i]) ? "ask" : "one");
      case "later": {
        if (!io.find(s.ids[s.i])) return pick("skip");
        const days = saturday();
        Object.assign(s, { p: "t", day: iso(1), dates: { t: iso(1), s: iso(days) }, nextWeek: days > 6 });
        return show("day");
      }
      case "one":
        return next();
      case "p":
        s.p = value;
        return show("day", value === "o" ? "#od" : `[data-o="p:${value}"]`);
      case "move": {
        if (s.p === "n") return pick("day", "");
        const input = overlay("od"),
          date = s.p === "o" ? input.value : s.dates[s.p];
        if (s.p === "o" && (!date || date < iso())) return input.focus();
        return date === iso() ? pick("today") : pick("day", date);
      }
      case "undo": {
        const l = s.log.pop();
        s.i--;
        if (l.pick !== "skip") {
          io.touch([l.id]);
          revert(s, l);
          io.refresh();
        }
        return next();
      }
      case "more":
        return next();
      case "done":
        return done();
      case "close": {
        const n = saved(s).length;
        s.finished = s.quit = true;
        if (!s.pending && failed(s).length) return show("fail");
        leave();
        if (n && s.pending) {
          s.notice = n;
          say(`고른 ${n}개를 저장하고 있어요`);
        } else if (n) say(`고른 ${n}개는 저장했어요`);
        return;
      }
      case "retry": {
        if (!ready()) return say("연결 상태를 확인해 주세요.");
        const again = failed(s).filter(retryable);
        for (const l of failed(s)) if (!retryable(l)) l.status = "left";
        io.touch(again.map((l) => l.id));
        for (const l of again) save(s, l);
        io.refresh();
        return done();
      }
      case "all": {
        const rows = saved(s).reverse();
        s.log = [];
        s.reverted = rows.some((l) => l.pick === "del" && l.status === "done") ? 2 : 1;
        io.touch(rows.map((l) => l.id));
        for (const l of rows) revert(s, l);
        io.refresh();
        return leave();
      }
      case "leave":
        for (const l of failed(s)) l.status = "left";
        return done();
      case "home":
        s.wait = false;
        s.from = "home";
        return leave();
      case "plan":
        s.wait = true;
        show("wait");
        if (!s.pending) plan(s);
    }
  };

  return {
    open,
    // Another screen takes over; what was picked is still saved.
    close() {
      if (!S) return;
      const s = S;
      hide();
      s.finished = s.quit = s.closed = true;
      s.wait = false;
      if (s.pending) s.notice = saved(s).length;
      else if (failed(s).length) waiting.push(s);
    },
    count: () => list().length,
    // Tasks just moved to today come first when the day is planned again.
    picks,
    sync(busy) {
      if (!S && !busy && waiting.length) {
        S = waiting.shift();
        show("fail");
      }
      return !!S;
    },
  };
}
