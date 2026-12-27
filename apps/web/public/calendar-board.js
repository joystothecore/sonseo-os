// The calendar tab: a day, a week or a month, and dragging things to another time.
import { esc, plantText, dayPlantData } from "./now-model.js";
import { plantImage } from "./pixel-ui.js";
import { values } from "./replan-model.js";
import { dates, iso } from "./tasks-model.js";
import {
  LOCKS, byTime, clock, columns, deadlineNote, doneRow, eventRows, mainRow, minute, period,
  shortDate, snap, span, step, taskRows, title, weekday, tone,
} from "./calendar-model.js";

const HOUR = { day: 64, week: 40 };
const LENGTHS = [30, 60, 120];
const PUT = "sonseo.calendar.put.v1";
const CHECK = '<svg class="ck" viewBox="0 0 8 7" width="10" height="9" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M7 0h1v2H7v1H6v1H5v1H4v1H3v1H2V6H1V5H0V3h1v1h1v1h1V4h1V3h1V2h1V1h1z"/></svg>';
const arrow = (d) => `<svg viewBox="0 0 8 8" width="12" height="12" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
const mondayDay = (date) => `${shortDate(date)} ${weekday(date)}`;

export function mountCalendar(host, {
  api, connected, tasks, nowFn = Date.now, storage = globalThis.localStorage,
  day, energy, onOpenEvent, demoEvents, onEventsChanged,
}) {
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<link rel="stylesheet" href="/now.css"><link rel="stylesheet" href="/calendar.css">
<main id="cal" data-view="week"><header id="ctop"><h2>캘린더</h2><button type="button" id="cadd" class="pb" aria-label="추가"><svg viewBox="0 0 10 10" width="22" height="22" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M4 1h2v3h3v2H6v3H4V6H1V4h3z"/></svg></button></header>
<div id="calendarViewToggle" class="seg" role="tablist" aria-label="보기">${[["day", "일간"], ["week", "주간"], ["month", "월간"]].map(([v, t]) => `<button type="button" role="tab" data-view="${v}">${t}</button>`).join("")}</div>
<div id="cnav"><button type="button" id="cprev" aria-label="이전">${arrow("M6 0v8H5V7H4V6H3V5H2V3h1V2h1V1h1V0z")}</button><strong id="cwhen"></strong><button type="button" id="cnext" aria-label="다음">${arrow("M2 0v8h1V7h1V6h1V5h1V3H5V2H4V1H3V0z")}</button><button type="button" id="tdy" class="pb">오늘</button></div>
<p id="cnote" role="status" hidden><span></span><button type="button" class="tx">다시 부르기</button></p>
<div id="view"></div></main>
<div id="ghost" aria-hidden="true"></div>
<div id="cmsg" role="status" hidden></div>
<dialog id="fin1" class="sheet" aria-labelledby="finh"><div class="hd"><h2 id="finh"></h2><button type="button" data-close aria-label="닫기">✕</button></div><p class="hint" id="finp"></p><button class="go" type="button" id="fing"></button><button class="skip" type="button" id="fine">고치기</button></dialog>
<dialog id="ad" class="sheet" aria-labelledby="adh"><div class="hd"><h2 id="adh">일정 추가</h2><button type="button" data-close aria-label="닫기">✕</button></div><form id="adf">
<div class="ch two2"><button type="button" aria-pressed="true">약속</button><button type="button" aria-pressed="false" id="adt">할 일</button></div>
<input id="ads" class="in" maxlength="160" autocomplete="off" placeholder="일정 제목" aria-label="일정 제목">
<label for="add-d">날짜</label><input id="add-d" class="in" type="date" required><div class="ch" id="adc"></div>
<label for="add-s">시작</label><input id="add-s" class="in" type="time" required><div class="ch" id="asc"></div>
<label for="add-l">길이 <span id="adl"></span></label><div class="ch" id="alc"></div><input id="add-l" class="in" type="number" inputmode="numeric" min="5" max="1440" aria-label="길이(분)" hidden>
<p class="hint" id="ade" role="status"></p><button class="go" type="submit">추가</button></form></dialog>
<dialog id="pt" class="sheet" aria-labelledby="pth"><div class="hd"><h2 id="pth">패턴 보기</h2><button type="button" data-close aria-label="닫기">✕</button></div><div class="ch two2" id="ptc"><button type="button" data-p="weekly" aria-pressed="false">7일</button><button type="button" data-p="monthly" aria-pressed="false">30일</button></div><div id="ptr" role="status"></div></dialog>`;
  const $ = (id) => root.getElementById(id);
  const realToday = () => new Date(nowFn() + 9 * 3_600_000).toISOString().slice(0, 10);
  const nowMinute = () => Math.floor(((nowFn() + 9 * 3_600_000) % 86_400_000) / 60_000);

  let view = "week";
  let date = realToday();
  let events = [];
  let covered = null; // The dates the events in memory answer for.
  let done = [];
  let plants = new Map();
  let trouble = "";
  let seq = 0;
  let flash = null;
  let moved = null; // What the last move did, with its undo.
  let scrolls = { day: null, week: null };
  let rows = new Map();
  let drag = null;
  let hold = null;
  let quietUntil = 0;
  let stale = false;
  let put = {};
  try {
    put = JSON.parse(storage?.getItem(PUT) || "{}") || {};
  } catch {}
  const markPut = (id, on) => {
    if (on) put[id] = iso();
    else delete put[id];
    const live = new Set(tasks.getState().items.map((x) => x.id));
    if (tasks.getState().initialLoaded) put = Object.fromEntries(Object.entries(put).filter(([k]) => live.has(k)));
    try {
      storage?.setItem(PUT, JSON.stringify(put));
    } catch {}
  };

  let msgTimer;
  function say(text) {
    clearTimeout(msgTimer);
    $("cmsg").textContent = text;
    $("cmsg").hidden = false;
    msgTimer = setTimeout(() => ($("cmsg").hidden = true), 4500);
  }
  const visible = () => host.getClientRects().length > 0;

  // ---- Reading ----
  const get = async (path) => {
    const r = await api(path, { timeoutMs: 20000 }).catch(() => null);
    return r?.ok && r.data?.ok ? r.data : null;
  };
  let asking = ""; // The dates being read right now.
  async function load() {
    const run = ++seq;
    if (!connected()) {
      asking = "";
      covered = null;
      trouble = "";
      return render();
    }
    const { from, to } = period(view, date);
    asking = `${from} ${to}`;
    const rest = Promise.all([
      get(`/api/tasks/done?from=${from}&to=${to}`),
      from <= iso() ? get(`/api/now?from=${from}&to=${to < iso() ? to : iso()}`) : null,
    ]);
    const plan = await get(`/api/schedule?start=${step("day", from, -1)}&end=${to}`);
    if (run !== seq) return;
    asking = "";
    // A move that is still being saved knows more than this answer.
    if (writing) return;
    trouble = plan && !plan.degraded ? "" : "구글 캘린더를 불러오지 못했어요";
    if (!trouble) {
      events = plan.events || [];
      covered = { from, to };
    }
    render();
    // Finished tasks take Google longer than the events, so the events do not wait for them.
    const [finished, garden] = await rest;
    if (run !== seq || writing) return;
    if (finished) done = [...done.filter((t) => t.dueDate < from || t.dueDate > to), ...finished.tasks];
    for (const d of garden?.days || []) plants.set(d.day, d);
    render();
  }
  let reloadTimer;
  const reload = (ms = 1500) => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => visible() && load(), ms);
  };

  // ---- Everything on the screen, by date ----
  function gather() {
    const { from, to, days } = period(view, date);
    const state = tasks.getState();
    const today = iso();
    const rest = energy() === "rest";
    const list = taskRows(state, { today, from, to, put });
    const open = new Set(state.items.map((x) => x.id));
    const plans = (connected() ? events : demoEvents()).flatMap((e) => eventRows(e, realToday()));
    const all = [
      ...plans,
      // A day of rest shows only events; what is already done stays.
      ...list.placed.filter((r) => !rest || r.date < today),
      ...done.filter((t) => !open.has(t.id)).map(doneRow),
    ];
    const by = new Map(days.map((d) => [d, []]));
    for (const r of all) by.get(r.date)?.push(r);
    for (const l of by.values()) l.sort(byTime);
    return { from, to, days, by, tray: rest ? [] : list.tray, today };
  }
  const plantOf = (d) => {
    const own = iso();
    if (d !== own && !plants.has(d)) return null;
    const p = dayPlantData(d, own, plants, day.stats());
    return p.future ? null : { ...p, img: plantText(p.done, p.total - p.done) };
  };
  const plantImg = (p, w) =>
    `<img class="pl" src="/assets/icons/plant-${plantImage(p.img.stage, p.img.full)}.svg" width="${w}" height="${w * 1.25}" alt="${p.done}개 해냄">`;

  // ---- Drawing ----
  function block(r, h, cols) {
    const dim = energy() === "low" && r.kind === "task" && !r.done && r.id !== day.task();
    const height = (Math.max(30, r.len) / 60) * h - 2;
    const style = `top:${(r.s / 60) * h + 1}px;height:${height}px;left:calc(100% * ${r.col} / ${cols});width:calc(100% / ${cols} - 2px)`;
    const time = r.full > r.len && r.lock !== "tail" ? `${clock(r.s)}~${clock(r.s + r.full)}` : span(r.s, r.len);
    return `<button type="button" class="bl ${r.kind} ${tone(r)}${r.done ? " done" : ""}${dim ? " dim" : ""}${cols > 1 ? " sm" : ""}${height < 30 ? " short" : ""}${flash === r.id ? " new" : ""}" data-k="${key(r)}" style="${style}"><span>${r.done ? CHECK : ""}${esc(r.t)}</span><small>${time}</small></button>`;
  }
  const key = (r) => {
    const k = `${r.kind}|${r.id}|${r.date}|${r.done ? 1 : 0}|${r.why ?? ""}`;
    rows.set(k, r);
    return esc(k);
  };
  const line = (d, h) => (d === realToday() ? `<i class="nl" style="top:${(nowMinute() / 60) * h}px"></i>` : "");
  const hours = (h, label) => Array.from({ length: 24 }, (_, i) => `<b style="top:${i * h + 2}px">${label(i)}</b>`).join("");
  const allDay = (list) => list.filter((r) => r.kind === "plan" && r.s == null);

  function drawDay({ by, tray, today }) {
    const list = by.get(date);
    const p = plantOf(date) || { done: 0, img: { stage: 0, full: false } };
    const left = list.filter((r) => r.kind === "task" && !r.done).length;
    const own = date === today;
    const [head, text] =
      own && energy() === "low"
        ? ["하나만 해도 돼요", "나머지는 흐리게 해 뒀어요"]
        : date >= today && energy() === "rest"
          ? ["푹 쉬어요", "쉬는 날, 약속만 보여요"]
          : date > today
            ? ["아직 심기 전이에요", `할 일 ${left}개`]
            : own
              ? [p.img.title, p.img.subtitle]
              : [p.done ? `${p.done}개 해냈어요` : "기록이 없는 날이에요", mondayDay(date)];
    const h = HOUR.day;
    const whole = allDay(list);
    return `<section id="pc">${plantImg(p, 48)}<div><h3>${esc(head)}</h3><p>${esc(text)}</p></div><button type="button" class="lnk" data-do="garden">정원 보기</button></section>
<section id="tt" data-no-swipe="true">${whole.length ? `<div class="whole">${whole.map((r) => `<button type="button" class="bl plan ${tone(r)}" data-k="${key(r)}">${esc(r.t)}</button>`).join("")}</div>` : ""}<div class="wg"><div class="wb" style="height:${24 * h}px">${hours(h, (i) => clock(i * 60))}<div class="col" data-day="${date}">${line(date, h)}${columns(list).map((r) => block(r, h, r.cols)).join("")}</div></div></div></section>${drawTray(tray)}`;
  }
  function drawWeek({ days, by, tray, today }) {
    const h = HOUR.week;
    const real = realToday();
    const head = days
      .map((d) => {
        const p = d <= today ? plantOf(d) : null;
        const whole = allDay(by.get(d));
        return `<button type="button" class="${d === real ? "td" : ""}" data-go="${d}" aria-label="${mondayDay(d)} 일간 보기"><span>${weekday(d)} <b>${Number(d.slice(8))}</b></span>${p ? plantImg(p, 24) : "<u></u>"}${whole.length ? `<em class="${tone(whole[0])}" title="${esc(whole.map((r) => r.t).join(", "))}">${esc(whole[0].t)}${whole.length > 1 ? ` +${whole.length - 1}` : ""}</em>` : ""}</button>`;
      })
      .join("");
    const cols = days
      .map((d) => `<div class="col${d === real ? " td" : ""}" data-day="${d}">${line(d, h)}${columns(by.get(d)).map((r) => block(r, h, r.cols)).join("")}</div>`)
      .join("");
    return `<section id="tt" data-no-swipe="true"><div class="wh">${head}</div><div class="wg"><div class="wb" style="height:${24 * h}px">${hours(h, String)}${cols}</div></div></section>${drawTray(tray)}`;
  }
  const said = (other) => (moved ? `<span>${esc(moved.text)}</span>${moved.undo ? '<button type="button" class="undo" data-do="undo">되돌리기</button>' : ""}` : other);
  const trayCards = (tray) =>
    tray
      .map((r) => `<button type="button" class="cd k${r.why}" data-k="${key(r)}"><span>${esc(r.t)}</span><small>${esc(r.note)}</small></button>`)
      .join("");
  function drawTray(tray) {
    const rest = energy() === "rest";
    const cards = trayCards(tray);
    return `<section id="ty" class="ty" data-no-swipe="true"><header><h3>시간 잡을 일 ${tray.length}</h3><div>${said(`<small>${rest ? "쉬는 날, 약속만 보여요" : "꾹 눌러서 시간표로 끌기"}</small>`)}</div></header><div class="tl">${cards || `<p class="empty">${rest ? "쉬는 날에는 숨겨 뒀어요." : "시간 잡을 일이 없어요."}</p>`}</div></section>`;
  }
  function drawMonth({ days, by, tray, today }) {
    const month = date.slice(0, 7);
    let grown = 0;
    const cells = days
      .map((d) => {
        if (d.slice(0, 7) !== month) return `<div class="mc off"><span>${Number(d.slice(8))}</span></div>`;
        const p = d <= today ? plantOf(d) : null;
        if (p?.done) grown++;
        const r = mainRow(by.get(d));
        return `<button type="button" class="mc${d === date ? " sel" : ""}${d === realToday() ? " td" : ""}" data-md="${d}" aria-pressed="${d === date}" aria-label="${mondayDay(d)}, ${by.get(d).length}건"><span>${Number(d.slice(8))}</span><p>${p ? plantImg(p, 34) : ""}</p><small class="${r ? `${r.kind} ${tone(r)}` : ""}${r?.done ? " done" : ""}">${r ? esc(r.t) : ""}</small></button>`;
      })
      .join("");
    const list = by.get(date);
    const cards = list
      .map((r) => `<button type="button" class="cd ${r.kind} ${tone(r)}${r.done ? " done" : ""}" data-k="${key(r)}"><span>${r.done ? CHECK : ""}${esc(r.t)}</span><small>${r.kind === "plan" ? "약속" : "할 일"} ${r.allDay ? "하루 종일" : r.s == null ? "시간 없음" : clock(r.s)}</small></button>`)
      .join("");
    const loose = below === "tray";
    const rest = energy() === "rest";
    const none = loose ? (rest ? "쉬는 날에는 숨겨 뒀어요." : "시간 잡을 일이 없어요.") : rest && date >= today ? "쉬는 날, 약속만 보여요." : "일정이 없어요.";
    const tab = (id, text) => `<button type="button" data-below="${id}" aria-pressed="${below === id}">${text}</button>`;
    return `<section id="mo"><header><h3>화분 ${grown}포기</h3><button type="button" class="lnk" data-do="pattern">패턴 보기</button><button type="button" class="lnk" data-do="garden">정원 보기</button></header><div class="mg">${[..."월화수목금토일"].map((d) => `<b>${d}</b>`).join("")}${cells}</div></section>
<section class="ty${loose ? "" : " mt"}" data-no-swipe="true"><header><div class="two" role="group" aria-label="아래에 볼 목록">${tab("day", `${mondayDay(date)}, ${list.length}건`)}${tab("tray", `시간 잡을 일 ${tray.length}`)}</div>${loose ? "" : `<button type="button" class="lnk" data-go="${date}">일간 보기</button>`}</header>${moved ? `<div class="said">${said("")}</div>` : ""}<div class="tl">${(loose ? trayCards(tray) : cards) || `<p class="empty">${none}</p>`}</div></section>`;
  }

  // Under the month: what is on the chosen day, or what still has no date.
  let below = "day";
  let drawn = "";
  function render() {
    if (drag || hold) return void (stale = true);
    if (!visible()) return;
    const shown = `${view} ${date}`;
    const body = $("view");
    const old = body.querySelector(".wg");
    if (old && drawn) scrolls[drawn.split(" ")[0]] = old.scrollTop;
    const across = drawn === shown ? body.querySelector(".tl")?.scrollLeft || 0 : 0;
    rows = new Map();
    const all = gather();
    $("cal").dataset.view = view;
    for (const b of $("calendarViewToggle").children) b.setAttribute("aria-selected", String(b.dataset.view === view));
    $("cwhen").textContent = title(view, date, realToday());
    const waiting = connected() && !trouble && (!covered || all.from < covered.from || all.to > covered.to);
    $("cnote").hidden = !trouble && !waiting;
    $("cnote").firstChild.textContent = trouble || "일정을 불러오고 있어요";
    $("cnote").lastChild.hidden = !trouble;
    const focused = root.activeElement?.dataset?.k;
    body.innerHTML = { day: drawDay, week: drawWeek, month: drawMonth }[view](all);
    if (focused) body.querySelector(`[data-k="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    drawn = shown;
    body.querySelector(".tl").scrollLeft = across;
    const wg = body.querySelector(".wg");
    if (!wg) return;
    if (scrolls[view] == null) {
      const first = view === "day" && date !== realToday() ? all.by.get(date).find((r) => r.s != null)?.s ?? 540 : nowMinute();
      scrolls[view] = Math.max(0, (first / 60 - (view === "day" ? 1.2 : 3)) * HOUR[view]);
    }
    wg.scrollTop = scrolls[view];
  }
  function open(next, to = date) {
    const range = JSON.stringify(period(view, date));
    moved = null;
    flash = null;
    if (next === "day" && (view !== "day" || to !== date)) scrolls.day = null;
    view = next;
    date = to;
    render();
    if (range !== JSON.stringify(period(view, date)) || trouble) load();
  }

  // ---- Moving a task ----
  const failText = (code) =>
    ({
      TASK_CHANGED: "그사이 다른 곳에서 바뀌어서 다시 불러왔어요",
      TASK_CONFLICT: "그사이 다른 곳에서 바뀌어서 다시 불러왔어요",
      TASK_NOT_FOUND: "이미 없어진 할 일이에요",
      DISCONNECTED: "연결이 끊겨서 옮기지 못했어요",
      EVENT_CHANGED: "그사이 다른 곳에서 바뀌어서 다시 불러왔어요",
      EVENT_NOT_FOUND: "이미 없어진 약속이에요",
      EVENT_NOT_MOVABLE: "이 약속은 구글 캘린더에서 옮겨 주세요",
      GOOGLE_CALENDAR_WRITE_FORBIDDEN: "구글 캘린더에 쓸 권한이 없어요",
      GOOGLE_CALENDAR_READ_FAILED: "구글 캘린더에 연결하지 못해서 원래대로 돌렸어요",
    })[code] || "저장됐는지 확인하지 못했어요. 캘린더를 다시 확인해 주세요";

  function moveTask(id, to, mark) {
    const s = tasks.getState();
    const x = tasks.replan.find(id);
    if (!x) return false;
    if (s.blocked || (s.liveMode && !connected())) return say("연결 상태를 확인해 주세요"), false;
    const before = values(x);
    const old = { d: x.d, time: x.time };
    const wasPut = !!put[x.id];
    tasks.replan.touch([x.id]);
    Object.assign(x, to);
    markPut(x.id, mark);
    tasks.replan.refresh();
    const after = values(x);
    tasks.replan.enqueue(async () => {
      const r = await tasks.replan.update(id, { due_date: after.due_date, due_time: after.due_time, expected: before });
      if (r.ok) return;
      const now = tasks.replan.find(id);
      if (now && now.d === to.d && now.time === to.time) {
        Object.assign(now, old);
        markPut(now.id, wasPut);
        tasks.replan.refresh();
      }
      moved = null;
      flash = null;
      render();
      say(failText(r.code));
    });
    return () => moveTask(id, old, wasPut);
  }

  // ---- Moving an event ----
  let writing = 0;
  let tail = Promise.resolve();
  const place = (raw) => ({ dateKst: !raw.dateKst || raw.dateKst === "today" ? realToday() : raw.dateKst, start: raw.start, end: raw.end, endDateKst: raw.endDateKst });
  function moveEvent(raw, to) {
    const old = place(raw);
    const [row] = eventRows(raw, realToday());
    const total = row.s == null ? 0 : row.full;
    const s = minute(to.start);
    const next = { ...to, end: clock(s + total), endDateKst: step("day", to.dateKst, Math.floor((s + total) / 1440)) };
    Object.assign(raw, next);
    if (!connected()) return () => moveEvent(raw, { dateKst: old.dateKst, start: old.start });
    writing++;
    seq++;
    tail = tail.then(async () => {
      const r = await api(`/api/schedule/${encodeURIComponent(raw.id)}/move`, {
        method: "POST",
        timeoutMs: 30000,
        body: JSON.stringify({ approval_confirmed: true, date: next.dateKst, start: next.start, expected: { date: old.dateKst, start: old.start } }),
      }).catch(() => null);
      writing--;
      if (r?.ok && r.data?.ok) onEventsChanged();
      else {
        if (raw.dateKst === next.dateKst && raw.start === next.start) Object.assign(raw, old);
        moved = null;
        flash = null;
        render();
        say(failText(r?.data?.code));
      }
      if (!writing) reload(r?.data?.ok ? 1500 : 0);
    });
    return () => moveEvent(raw, { dateKst: old.dateKst, start: old.start });
  }

  function settle(r, to) {
    let undo;
    let text;
    if (to.tray) {
      undo = moveTask(r.id, { d: "", time: "" }, true);
      text = "미룬 일로 보냈어요";
    } else {
      const start = to.s == null ? "" : clock(to.s);
      undo = r.kind === "plan" ? moveEvent(r.raw, { dateKst: to.date, start }) : moveTask(r.id, { d: to.date, time: start }, false);
      const where = to.s == null || view === "month" ? mondayDay(to.date) : `${weekday(to.date)} ${start}`;
      text = `${where}로 옮겼어요${deadlineNote(r, to.date)}`;
    }
    if (!undo) return render();
    flash = to.tray ? null : r.id;
    moved = {
      text,
      undo() {
        moved = null;
        flash = null;
        undo();
        render();
      },
    };
    if (view === "month") date = to.date;
    render();
  }

  // ---- Picking up and dropping ----
  function lift() {
    if (!hold) return;
    const { r } = hold;
    const why = r.lock ? LOCKS[r.lock] : r.id.startsWith("local-") ? "추가하고 있어요. 잠시 뒤에 옮겨 주세요" : "";
    if (why) {
      letGo();
      quietUntil = Date.now() + 700;
      return say(why);
    }
    drag = hold;
    hold = null;
    $("cmsg").hidden = true;
    drag.el.classList.add("lift");
    navigator.vibrate?.(15);
    $("ghost").className = `on ${r.kind} ${tone(r)}`;
    drag.slot = document.createElement("div");
    drag.slot.className = "slot";
    drag.auto = setInterval(autoScroll, 30);
    move(drag.last);
  }
  const under = (x, y, sel) => root.elementsFromPoint(x, y).map((e) => e.closest(sel)).find(Boolean);
  // Near the top or bottom edge for a moment, the timetable scrolls on its own.
  function autoScroll() {
    const [x, y] = drag.last;
    const wg = root.querySelector(".wg");
    const box = wg ? wg.getBoundingClientRect() : { top: 56, bottom: innerHeight - 72, left: 0, right: innerWidth };
    const dir = x < box.left || x > box.right ? 0 : y > box.top - 10 && y < box.top + 40 ? -1 : y > box.bottom - 40 && y < box.bottom + 6 ? 1 : 0;
    if (dir !== drag.dir) Object.assign(drag, { dir, since: Date.now() });
    if (!dir || Date.now() - drag.since < 350) return;
    for (const e of wg ? [wg] : [document.scrollingElement, document.body]) e.scrollTop += dir * 7;
    move(drag.last);
  }
  function target([x, y]) {
    const { r } = drag;
    const old = (d) => d < iso() && "지난 날에는 못 놓아요";
    if (view === "month") {
      const cell = under(x, y, ".mc[data-md]");
      if (!cell) return { why: "날짜 위에 놓아 주세요" };
      const d = cell.dataset.md;
      return old(d) ? { why: old(d) } : { date: d, s: r.kind === "plan" ? r.from : r.s, cell };
    }
    if (under(x, y, "#ty")) {
      if (r.kind === "plan") return { why: "약속은 시간표 안에서 옮겨 주세요" };
      return { tray: true };
    }
    const wg = under(x, y, ".wg");
    if (!wg) return { why: "시간표 안에 놓아 주세요" };
    const col = [...wg.querySelectorAll(".col")].find((c) => {
      const b = c.getBoundingClientRect();
      return x >= b.left && x < b.right;
    }) || (view === "day" ? wg.querySelector(".col") : null);
    if (!col) return { why: "시간표 안에 놓아 주세요" };
    const d = col.dataset.day;
    if (old(d)) return { why: old(d) };
    return { date: d, col, s: snap(((y - col.getBoundingClientRect().top - drag.dy) / HOUR[view]) * 60) };
  }
  function move(p) {
    drag.last = p;
    const { r } = drag;
    const to = (drag.to = target(p));
    root.querySelectorAll(".over").forEach((e) => e.classList.remove("over"));
    to.cell?.classList.add("over");
    if (to.tray) $("ty").classList.add("over");
    if (to.col) {
      const h = HOUR[view];
      drag.slot.style.cssText = `top:${(to.s / 60) * h + 1}px;height:${(Math.max(30, Math.min(r.full, 1440 - to.s)) / 60) * h - 2}px`;
      to.col.append(drag.slot);
    } else drag.slot.remove();
    const g = $("ghost");
    const text = to.why || (to.tray ? (r.date ? "시간 잡을 일로" : "제자리") : view === "month" ? `${mondayDay(to.date)}${to.s == null ? "" : " " + clock(to.s)}` : `${weekday(to.date)} ${span(to.s, r.full)}`);
    g.innerHTML = `${esc(r.t)}<small>${text}</small>`;
    g.style.left = Math.max(4, Math.min(innerWidth - 4 - g.offsetWidth, p[0] - g.offsetWidth / 2)) + "px";
    g.style.top = Math.max(4, p[1] - g.offsetHeight - (to.col ? drag.dy + 26 : 30)) + "px";
  }
  function letGo() {
    clearTimeout(hold?.t);
    hold = null;
    if (!stale || drag) return;
    stale = false;
    render();
  }
  function drop(ok) {
    if (!drag) return letGo();
    const { r, to, auto, slot } = drag;
    clearInterval(auto);
    slot.remove();
    $("ghost").className = "";
    drag = null;
    quietUntil = Date.now() + 350;
    const stay = to?.tray ? !r.raw.d && !r.raw.time : to?.date === r.date && to?.s === r.s;
    if (ok && to && !to.why && !stay) settle(r, to);
    else render();
    stale = false;
  }
  const body = $("view");
  body.addEventListener("pointerdown", (e) => {
    if (drag || (e.pointerType === "mouse" && e.button)) return;
    const el = e.target.closest("[data-k]");
    const r = rows.get(el?.dataset.k);
    if (!r || r.done) return;
    clearTimeout(hold?.t);
    const p = [e.clientX, e.clientY];
    const dy = el.classList.contains("bl") && el.closest(".col") ? e.clientY - el.getBoundingClientRect().top : 0;
    hold = { el, r, start: p, last: p, dy, pointer: e.pointerId, t: setTimeout(lift, e.pointerType === "mouse" ? 180 : 320) };
  });
  window.addEventListener("pointermove", (e) => {
    const p = [e.clientX, e.clientY];
    if (drag) return e.pointerId === drag.pointer && move(p);
    if (!hold || e.pointerId !== hold.pointer) return;
    hold.last = p;
    if (Math.hypot(p[0] - hold.start[0], p[1] - hold.start[1]) <= 8) return;
    if (e.pointerType !== "mouse") return letGo();
    clearTimeout(hold.t);
    lift();
  });
  const mine = (e) => e.pointerId === (drag || hold)?.pointer;
  window.addEventListener("pointerup", (e) => mine(e) && drop(true));
  window.addEventListener("pointercancel", (e) => mine(e) && drop(false));
  document.addEventListener("touchmove", (e) => drag && e.preventDefault(), { passive: false });
  window.addEventListener("keydown", (e) => e.key === "Escape" && drag && drop(false));
  body.addEventListener("contextmenu", (e) => e.target.closest("[data-k]") && e.preventDefault());

  // ---- Taps ----
  let picked = null;
  function openRow(r) {
    if (r.kind === "plan") return onOpenEvent(r.raw);
    picked = r;
    $("finh").textContent = r.t;
    const when = r.date && r.date !== iso() ? mondayDay(r.date) + (r.s == null ? "" : ", ") : "";
    $("finp").textContent = [r.note || when + (r.s == null ? (when ? "" : "시간 없음") : span(r.s, r.len)), r.rank ? `${r.rank}순위` : ""].filter(Boolean).join(", ");
    $("fing").textContent = r.done ? "완료 취소" : "완료하기";
    $("fine").hidden = !!r.done;
    $("fin1").showModal();
  }
  body.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    // Letting go of something dragged also counts as a click on what is under it.
    if (!b || (Date.now() < quietUntil && b.dataset.do !== "undo")) return;
    const { k, go, md, do: act } = b.dataset;
    if (k) return openRow(rows.get(k));
    if (go) return open("day", go);
    if (b.dataset.below) {
      below = b.dataset.below;
      drawn = "";
      return render();
    }
    if (md) {
      below = "day";
      return open("month", md);
    }
    if (act === "undo") return moved?.undo();
    if (act === "garden") return day.garden();
    if (act === "pattern") return openPattern();
  });
  $("fing").onclick = async () => {
    const r = picked;
    $("fin1").close();
    navigator.vibrate?.(10);
    moved = null;
    flash = null;
    if (!r.done) {
      const x = r.raw;
      if (x.d) done = [...done.filter((t) => t.id !== r.id), { id: x.id, title: x.t, rank: x.rank, dueDate: r.date || x.d, dueTime: x.time, durationMin: r.len }];
      return tasks.complete([r.id]);
    }
    if (!connected()) return say("연결되면 완료를 취소할 수 있어요");
    say("완료를 취소하고 있어요");
    let ok = false;
    await tasks.replan.enqueue(async () => {
      const res = await tasks.replan.update(r.id, {}, "reopen");
      ok = !!res.ok;
      if (ok) done = done.filter((t) => t.id !== r.id);
    });
    say(ok ? "다시 할 일로 돌렸어요" : "완료를 취소하지 못했어요. 다시 눌러 주세요");
    render();
  };
  $("fine").onclick = () => {
    $("fin1").close();
    tasks.edit(picked.id);
  };
  $("cprev").onclick = () => open(view, step(view, date, -1));
  $("cnext").onclick = () => open(view, step(view, date, 1));
  $("tdy").onclick = () => {
    scrolls = { day: null, week: null };
    body.replaceChildren();
    drawn = "";
    open(view, realToday());
  };
  $("calendarViewToggle").onclick = (e) => {
    const v = e.target.closest("button")?.dataset.view;
    if (v && v !== view) open(v);
  };
  $("cnote").lastChild.onclick = load;
  root.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));

  // ---- Adding an event ----
  let len = 60;
  let own = false;
  let sending = false;
  let attempt = null;
  const chip = (name, value, text, on) => `<button type="button" data-${name}="${value}" aria-pressed="${on}">${text}</button>`;
  function drawAdd() {
    const d = $("add-d").value;
    const s = $("add-s").value;
    $("adc").innerHTML = dates().map(([n, t]) => chip("d", iso(n), t || mondayDay(iso(n)), iso(n) === d)).join("");
    $("asc").innerHTML = ["09:00", "14:00", "19:00"].map((t) => chip("s", t, t, t === s)).join("");
    $("alc").innerHTML = LENGTHS.map((m) => chip("l", m, m < 60 ? `${m}분` : `${m / 60}시간`, !own && m === len)).join("") + chip("l", "own", "직접", own);
    $("add-l").hidden = !own;
    $("adl").textContent = s && len >= 5 ? span(minute(s), len) : "";
  }
  function openAdd() {
    const today = realToday();
    const hour = Math.min(23, Math.floor(nowMinute() / 60) + 1);
    $("ads").value = "";
    $("add-d").value = view === "week" || date < today ? today : date;
    $("add-s").value = $("add-d").value === today ? clock(hour * 60) : "14:00";
    len = 60;
    own = false;
    attempt = null;
    $("ade").textContent = "";
    drawAdd();
    $("ad").showModal();
  }
  $("cadd").onclick = openAdd;
  $("adt").onclick = () => {
    $("ad").close();
    tasks.edit(null, { t: $("ads").value.trim(), d: $("add-d").value, time: $("add-s").value, len: own || len !== 60 ? len : null, rank: 0, star: false, sub: [] });
  };
  $("adf").onclick = (e) => {
    const data = e.target.closest("button")?.dataset || {};
    if (data.d) $("add-d").value = data.d;
    else if (data.s) $("add-s").value = data.s;
    else if (data.l) {
      own = data.l === "own";
      if (own) $("add-l").value = len;
      else len = Number(data.l);
    } else return;
    drawAdd();
    if (data.l === "own") $("add-l").focus();
  };
  $("add-d").onchange = $("add-s").onchange = drawAdd;
  $("add-l").oninput = () => {
    len = Math.min(1440, Math.round(Number($("add-l").value)) || 0);
    $("adl").textContent = len >= 5 ? span(minute($("add-s").value || "00:00"), len) : "";
  };
  $("ads").oninput = () => ($("ade").textContent = "");
  $("adf").onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    const summary = $("ads").value.trim();
    if (!summary) {
      $("ade").textContent = "제목을 적어 주세요";
      return $("ads").focus();
    }
    if (len < 5) return void ($("ade").textContent = "길이는 5분부터 정할 수 있어요");
    const start = $("add-s").value;
    const payload = { summary, dateKst: $("add-d").value, start, end: clock(minute(start) + len) };
    if (len === 1440) return void ($("ade").textContent = "24시간보다 짧게 정해 주세요");
    const text = `${mondayDay(payload.dateKst)} ${start}에 넣었어요`;
    if (!connected()) {
      demoEvents().push({ id: "demo-" + crypto.randomUUID(), ...payload, endDateKst: step("day", payload.dateKst, Math.floor((minute(start) + len) / 1440)) });
      $("ad").close();
      open(view, payload.dateKst);
      return say(text);
    }
    sending = true;
    $("ade").textContent = "넣고 있어요";
    // The same draft keeps its key, so pressing the button again cannot add it twice.
    const same = JSON.stringify(payload);
    if (attempt?.same !== same) attempt = { same, key: crypto.randomUUID() };
    const post = (path, data = {}) => api(path, { method: "POST", timeoutMs: 30000, body: JSON.stringify(data) }).catch(() => null);
    const card = await post("/api/approvals", { action_type: "calendar_create", payload, idempotency_key: attempt.key });
    const id = card?.ok && card.data?.approval?.id;
    const res = id ? await post(`/api/approvals/${encodeURIComponent(id)}/approve`) : null;
    sending = false;
    if (!res?.ok || !res.data?.ok) {
      $("ade").textContent = !id
        ? "넣지 못했어요. 적은 내용은 그대로 있어요"
        : res?.data?.code === "GOOGLE_CALENDAR_WRITE_FORBIDDEN"
          ? "구글 캘린더에 쓸 권한이 없어요"
          : "들어갔는지 확인하지 못했어요. 캘린더에서 먼저 확인해 주세요";
      if (id) load();
      return;
    }
    $("ad").close();
    flash = null;
    view === "month" || payload.dateKst > period(view, date).to || payload.dateKst < period(view, date).from ? open(view, payload.dateKst) : render();
    say(text);
    onEventsChanged();
    load();
  };

  // ---- The pattern window ----
  function openPattern() {
    $("ptr").innerHTML = '<p class="hint">기간을 고르면 그동안의 생활 패턴을 요약해 보여 줘요. 목표는 자동으로 바뀌지 않아요.</p>';
    for (const b of $("ptc").children) b.setAttribute("aria-pressed", "false");
    $("pt").showModal();
  }
  $("ptc").onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    for (const x of $("ptc").children) x.setAttribute("aria-pressed", String(x === b));
    $("ptr").innerHTML = '<p class="hint">불러오고 있어요</p>';
    const p = (await get(`/api/daily/patterns?period=${b.dataset.p}`))?.pattern;
    if (b.getAttribute("aria-pressed") !== "true") return;
    $("ptr").innerHTML = p
      ? `<dl><div><dt>기록한 날</dt><dd>${Number(p.metrics?.recorded_days) || 0}/${Number(p.window_days) || 0}일</dd></div><div><dt>하루 마무리</dt><dd>${Number(p.metrics?.evening_completed_days) || 0}일</dd></div></dl><p class="hint">${esc(p.gentle_insight || "")}</p><p class="hint">${esc(p.non_diagnostic_notice || "")}</p>`
      : '<p class="hint">패턴을 불러오지 못했어요. 연결을 확인해 주세요.</p>';
  };

  // ---- Keeping up ----
  let ids = "";
  tasks.subscribe((s) => {
    const next = s.items.map((x) => x.id).join();
    if (ids && ids !== next && connected()) reload(4000);
    ids = next;
    render();
  });
  const timer = setInterval(() => !root.querySelector("dialog[open]") && render(), 60_000);

  return {
    load,
    render,
    // Which day the tab will show when it opens next.
    aim(day) {
      view = "day";
      date = day;
      scrolls.day = null;
      drawn = "";
    },
    show() {
      moved = null;
      flash = null;
      render();
      const { from, to } = period(view, date);
      if (asking !== `${from} ${to}`) load();
    },
    today: realToday,
    destroy: () => clearInterval(timer),
  };
}
