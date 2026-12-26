// What the calendar draws. Everything here is on real dates and clock times: an owner whose
// day starts late still finds 01:00 on the date it falls on, as in Google Calendar.
import { autoLength, day, group, md, ownDay, realDate, taskLength } from "./tasks-model.js";
import { shift } from "./replan-model.js";
import { liveTasks } from "./now-model.js";

export const SNAP = 30;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const minute = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (n) => String(n).padStart(2, "0");
export const clock = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
export const span = (s, len) => `${clock(s)}~${clock(s + len)}`;
export const weekday = (date) => "일월화수목금토"[new Date(date + "T00:00:00Z").getUTCDay()];
export const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

const monday = (date) => shift(date, -((new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7));
export function period(view, date) {
  if (view === "day") return { from: date, to: date, days: [date] };
  let from = monday(date);
  let count = 7;
  if (view === "month") {
    const first = date.slice(0, 8) + "01";
    const last = shift(step("month", first, 1), -1);
    from = monday(first);
    count = Math.ceil(((Date.parse(last) - Date.parse(from)) / 86_400_000 + 1) / 7) * 7;
  }
  const days = Array.from({ length: count }, (_, i) => shift(from, i));
  return { from, to: days.at(-1), days };
}
export function step(view, date, n) {
  if (view !== "month") return shift(date, view === "week" ? n * 7 : n);
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
export function title(view, date, today) {
  if (view === "month") return `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`;
  if (view === "day") return `${date} (${weekday(date)})${date === today ? " · 오늘" : ""}`;
  const { from, to } = period("week", date);
  return `${from.slice(5)} (월) ~ ${to.slice(5)} (일)`;
}

// One event as rows, one for each date it touches. Only the first can be picked up.
export function eventRows(raw, today) {
  const date = !raw.dateKst || raw.dateKst === "today" ? today : String(raw.dateKst).slice(0, 10);
  const base = { id: "plan:" + raw.id, kind: "plan", t: raw.summary || "제목 없는 일정", raw, lock: raw.lock ?? null, rank: 0 };
  if (raw.isAllDay || !HHMM.test(raw.start || "")) return [{ ...base, date, s: null, len: 0, allDay: true, lock: "all_day" }];
  const s = minute(raw.start);
  const last = raw.endDateKst && raw.endDateKst !== "today" ? String(raw.endDateKst).slice(0, 10) : date;
  const e = HHMM.test(raw.end || "")
    ? Math.max(s, ((Date.parse(last) - Date.parse(date)) / 86_400_000) * 1440 + minute(raw.end))
    : s + 60;
  const rows = [];
  for (let n = 0; n === 0 || n * 1440 < e; n++) {
    rows.push({ ...base, date: shift(date, n), s: n ? 0 : s, len: Math.min(e, (n + 1) * 1440) - (n ? n * 1440 : s), full: e - s, from: s, ...(n && { lock: "tail" }) });
  }
  return rows;
}

// The owner's colour rule, by the colour an event has in Google Calendar. Tasks have no
// colour there: one with a deadline takes the deadline colour, any other the task colour.
const TONES = { 4: "rose", 6: "coral", 11: "coral", 5: "amber", 2: "teal", 7: "teal", 10: "sage", 8: "sky", 9: "sky" };
export const tone = (r) =>
  r.done ? "" : r.kind === "plan" ? `c-${TONES[r.raw?.colorId] || "lavender"}` : r.raw?.dl ? "c-gold" : "";

// The date a task sits on. Something planned for a day of rest moves on to the next day.
export function taskDate(x) {
  if (!x.d) return "";
  const own = ownDay(x.d, x.time);
  const kept = day(x);
  return kept === own ? x.d : realDate(kept, x.time);
}
const taskRow = (x, chk, more) => {
  const len = taskLength(x, chk);
  return { id: x.id, kind: "task", t: x.t, rank: x.rank || 0, dl: x.dl, len, full: len, raw: x, ...more };
};

// Tasks on the calendar and, in `tray`, those still looking for a time.
export function taskRows({ items, chk }, { today, from, to, put = {} }) {
  const placed = [];
  const tray = [];
  for (const x of liveTasks(items)) {
    if (chk.includes(x.id)) continue;
    const late = group(x, today) === 3 && !!x.d;
    const date = taskDate(x);
    if (late) tray.push(taskRow(x, chk, { date: "", s: null, why: 0, note: `못 함, ${shortDate(x.d)}` }));
    else if (date && x.time) placed.push(taskRow(x, chk, { date, s: minute(x.time) }));
    else {
      if (date) placed.push(taskRow(x, chk, { date, s: null }));
      const why = !date && put[x.id] ? 1 : 2;
      const note = why === 1 ? "미룸" : `시간 없음${date ? `, ${date === today ? "오늘" : shortDate(date)}` : ""}`;
      if (!date || date === today || (date >= from && date <= to)) tray.push(taskRow(x, chk, { date, s: null, why, note }));
    }
  }
  tray.sort((a, b) => a.why - b.why || (a.raw.d || "9").localeCompare(b.raw.d || "9") || (a.rank || 9) - (b.rank || 9));
  return { placed, tray };
}
export const doneRow = (t) => ({
  id: t.id, kind: "task", done: true, t: t.title, rank: t.rank || 0, date: t.dueDate,
  s: HHMM.test(t.dueTime || "") ? minute(t.dueTime) : null, len: t.durationMin || autoLength({}), raw: t,
});

export const byTime = (a, b) => (a.s ?? (a.allDay ? -1 : 9999)) - (b.s ?? (b.allDay ? -1 : 9999)) || (a.rank || 9) - (b.rank || 9);

// Side by side columns for whatever overlaps. Short ones still take up half an hour.
export function columns(rows) {
  const out = [];
  let run = [];
  let end = -1;
  const close = () => {
    const ends = [];
    for (const r of run) {
      const free = ends.findIndex((e) => e <= r.s);
      r.col = free < 0 ? ends.length : free;
      ends[r.col] = r.s + Math.max(SNAP, r.len);
    }
    for (const r of run) out.push({ ...r, cols: ends.length });
    run = [];
  };
  for (const r of rows.filter((r) => r.s != null).sort((a, b) => a.s - b.s || b.len - a.len)) {
    if (r.s >= end) close();
    run.push({ ...r });
    end = Math.max(end, r.s + Math.max(SNAP, r.len));
  }
  close();
  return out;
}

// The one line a month cell has room for.
export const mainRow = (rows) =>
  rows.filter((r) => r.kind === "plan").sort((a, b) => Number(a.lock === "tail") - Number(b.lock === "tail") || byTime(a, b))[0] ||
  [...rows].sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.rank || 9) - (b.rank || 9) || byTime(a, b))[0] ||
  null;

export const snap = (m) => Math.max(0, Math.min(1440 - SNAP, Math.round(m / SNAP) * SNAP));
export const deadlineNote = (row, date) => (row.dl && date > row.dl ? `, 마감 ${md(row.dl)}보다 뒤예요` : "");
export const LOCKS = Object.freeze({
  repeats: "반복되는 약속은 구글 캘린더에서 옮겨 주세요",
  guests: "초대한 사람이 있는 약속은 구글 캘린더에서 옮겨 주세요",
  read_only: "이 약속은 구글 캘린더에서만 바꿀 수 있어요",
  all_day: "하루 종일 일정은 구글 캘린더에서 옮겨 주세요",
  tail: "어제부터 이어진 약속이에요. 시작한 날에서 옮겨 주세요",
});
