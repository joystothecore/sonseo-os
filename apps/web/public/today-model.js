// What the today tab shows for a moment of the owner's day. No fixed "morning" or
// "night": everything is measured from the day start the owner chose.
import { getDayStart, group, ownDay, taskLength } from "./tasks-model.js";
import { dayMinute, shift } from "./replan-model.js";
import { hm, liveTasks, nowKstHHMM, runsToday } from "./now-model.js";

export const ENERGY = Object.freeze({ normal: "일반", low: "저에너지", rest: "휴식" });
// The day record on the server calls a day of rest "recovery".
export const toServer = (mode) => (mode === "rest" ? "recovery" : mode);
export const fromServer = (mode) => (mode === "recovery" || mode === "rest" ? "rest" : mode === "low" ? "low" : "normal");

export const REASONS = Object.freeze({
  low: ["잠을 못 잤어요", "몸이 무거워요", "마음이 지쳤어요", "일이 너무 많아요"],
  rest: ["몸이 아파요", "마음이 지쳤어요", "약속이 많았어요", "푹 쉬고 싶어요"],
  normal: ["좀 나아졌어요", "푹 쉬었어요", "할 일이 생겼어요", "한번 해 볼래요"],
});
const SAY = {
  "잠을 못 잤어요": "잠이 모자란 날이에요",
  "몸이 무거워요": "몸을 먼저 챙겨요",
  "몸이 아파요": "몸부터 챙겨요",
  "마음이 지쳤어요": "마음도 쉬어야 해요",
  "일이 너무 많아요": "하나만 남기고 접었어요",
  "약속이 많았어요": "충전하는 날이에요",
};
export const moodLine = (mode, why) =>
  SAY[why] || (mode === "rest" ? "쉬는 날은 못 한 일로 세지 않아요" : "오늘은 하나만 해도 충분해요");

export const LIGHT_MINUTES = 30;
export const WAKE_MINUTES = 60;
export const CLOSING_MINUTES = 240;
export const BED_MINUTES = 120;

// Minutes since 00:00 of the owner's day, so 01:00 can be 1500.
export const nowMinute = (ms) => dayMinute(nowKstHHMM(ms));
export const minutesLeft = (ms) => 1440 + getDayStart() - nowMinute(ms);
const pad = (n) => String(n).padStart(2, "0");
export const clock = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

const MINUTE = /^([01]\d|2[0-3]):[0-5]\d$/;
const daysBetween = (a, b) => (Date.parse(a) - Date.parse(b)) / 86400000;

// Calendar events that touch the owner's `day`, in minutes since its 00:00.
export function planRows(events, day) {
  const from = getDayStart();
  const rows = [];
  for (const raw of Array.isArray(events) ? events : []) {
    const date = !raw.dateKst || raw.dateKst === "today" ? day : String(raw.dateKst).slice(0, 10);
    const base = { id: `plan:${raw.id}:${date}`, kind: "plan", t: raw.summary || "제목 없는 일정", raw };
    if (raw.isAllDay) {
      const last = raw.endDateKst ? String(raw.endDateKst).slice(0, 10) : date;
      if (date <= day && day <= last) rows.push({ ...base, allDay: true, s: from, e: from + 1440 });
      continue;
    }
    if (!MINUTE.test(raw.start || "")) continue;
    const s = daysBetween(date, day) * 1440 + minute(raw.start);
    const e = MINUTE.test(raw.end || "")
      ? daysBetween(raw.endDateKst ? String(raw.endDateKst).slice(0, 10) : date, day) * 1440 + minute(raw.end)
      : s + 60;
    if (s < from + 1440 && Math.max(e, s + 1) > from) rows.push({ ...base, s, e: Math.max(e, s) });
  }
  return rows;
}
const minute = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const order = (a, b) => Number(!a.allDay) - Number(!b.allDay) || (a.s ?? 9999) - (b.s ?? 9999) || (a.rank || 9) - (b.rank || 9);
const taskRow = (x, chk) => ({
  id: x.id,
  kind: "task",
  t: x.t,
  rank: x.rank,
  s: x.time ? dayMinute(x.time) : null,
  e: x.time ? dayMinute(x.time) + taskLength(x, chk) : null,
  len: taskLength(x, chk),
  raw: x,
});

export const openTasks = ({ items, chk }, today) =>
  liveTasks(items).filter((x) => runsToday(x, today) && !chk.includes(x.id));

// What is left of today: events not over yet and tasks not done, except the one on the card.
export function todayRows({ items, chk, events, today, now, except = null, tasks = true }) {
  const plans = planRows(events, today).filter((r) => r.e > now);
  const todo = tasks ? openTasks({ items, chk }, today).filter((x) => x.id !== except).map((x) => taskRow(x, chk)) : [];
  return [...plans, ...todo].sort(order);
}
export function tomorrowRows({ items, chk, events, today, tasks = true }) {
  const day = shift(today, 1);
  const todo = tasks
    ? liveTasks(items).filter((x) => x.d && ownDay(x.d, x.time) === day && !chk.includes(x.id)).map((x) => taskRow(x, chk))
    : [];
  return [...planRows(events, day), ...todo].sort(order);
}
export const rowTime = (r) => (r.allDay ? "하루" : r.s == null ? "오늘" : clock(((r.s % 1440) + 1440) % 1440));

// The event going on now, and what comes next at a set time.
export const eventNow = (events, today, now) =>
  planRows(events, today)
    .filter((r) => !r.allDay && !r.raw.isFree && r.s <= now && now < r.e)
    .sort((a, b) => b.s - a.s)[0] || null;

// On a weekday, a task that fits before the next thing with a set time.
export function gapTask({ items, chk, events, today, now, except }) {
  const weekday = new Date(today + "T00:00:00Z").getUTCDay();
  if (weekday === 0 || weekday === 6) return null;
  const next = todayRows({ items, chk, events, today, now }).find((r) => !r.allDay && !r.raw.isFree && r.s > now);
  const gap = next ? next.s - now : 0;
  if (gap < 10 || gap > 180) return null;
  const fits = liveTasks(items)
    .filter((x) => x.id !== except && x.id !== next.id && !chk.includes(x.id) && !x.id.startsWith("local-"))
    .filter((x) => (runsToday(x, today) || group(x, today) === 2) && taskLength(x, chk) <= gap)
    .sort((a, b) => Number(!runsToday(a, today)) - Number(!runsToday(b, today)) || (a.rank || 9) - (b.rank || 9) || taskLength(a, chk) - taskLength(b, chk));
  return fits[0] ? { task: fits[0], gap, until: next.s, len: taskLength(fits[0], chk) } : null;
}

// At most one extra card, in this order. `null` shows none.
export function pickSituation({ mode, greet, busy, event, first, opened, snoozed, done, left, closed, kept, reviewed, late, gap }) {
  if (busy || mode !== "normal") return null;
  if (event) return "event";
  if (greet) return null;
  if (first && !done && !snoozed) return opened < WAKE_MINUTES ? "wake" : "first";
  if (left <= BED_MINUTES && !closed && !kept) return "bed";
  if (left <= CLOSING_MINUTES && !reviewed) return "closing";
  if (late) return "late";
  return gap ? "gap" : null;
}

export const lightTasks = (state, today) =>
  openTasks(state, today)
    .filter((x) => taskLength(x, state.chk) <= LIGHT_MINUTES)
    .sort((a, b) => (a.rank || 9) - (b.rank || 9) || taskLength(a, state.chk) - taskLength(b, state.chk));

export const gapLine = (g) => `${clock(g.until)}까지 ${hm(g.gap)} 비어요`;
