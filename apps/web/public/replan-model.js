import { autoLength, chain, getDayStart, realDate, rk, taskLength, timeKey } from "./tasks-model.js";
import { todayTopTasks, addMinutesHHMM } from "./now-model.js";

export const mm = (time) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error("time");
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
};
// Minutes since 00:00 of the plan's date; hours before the day starts belong to its night.
export const dayMinute = (time) => mm(time) + (mm(time) < getDayStart() ? 1440 : 0);
export const defaultEnd = (now) => (now < 1440 ? 1440 : 1440 + getDayStart());
export const hhmm = (m) => addMinutesHHMM("00:00", ((m % 1440) + 1440) % 1440);
export const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export const days = (day, base) => (Date.parse(day) - Date.parse(base)) / 86400000;
export const endLabel = (e) => {
  if (e === 1440) return "00:00";
  if (e < 1440 && e !== 120) return hhmm(e);
  if (getDayStart() && e % 1440 >= 360 && e % 1440 <= 720)
    return (e % 1440 < 720 ? "아침 " : "낮 ") + hhmm(e);
  return e % 1440 < 360 ? "새벽 " + hhmm(e).slice(1) : "내일 " + hhmm(e);
};
export const until = (time, now) => {
  let end = mm(time);
  while (end <= now) end += 1440;
  return end;
};
export function options(p) {
  const last = 1440 + getDayStart();
  if (p.now >= 1440) {
    const later = [1560, 1680, last].filter((e) => e < last && free(p, e) > 30);
    return [...later, last];
  }
  const ends = getDayStart()
    ? [1320, 1440, ...(last > 1560 ? [1560] : []), last]
    : [1320, 1440, p.now < 120 ? 120 : 1560];
  return ends.filter((e) => e === 1440 || free(p, e) > 30);
}
export const candidates = ({ items, chk }, day, picks = new Set()) =>
  todayTopTasks(items, day)
    .filter((x) => !x.parentId && !chk.includes(x.id))
    .sort(
      chain(
        (x) => !(x.dl && x.dl <= day),
        (x) => !picks.has(x.id),
        rk,
        (x) => !x.star,
        (x) => timeKey(x.time) || "99",
        (x) => x.id,
      ),
    );
export const late = (items, now, chk) =>
  items.filter((x) => x.time && dayMinute(x.time) + taskLength(x, chk) <= now);
// The length picked by hand, on this screen or before; null when there is none.
export const setLength = (p, x) => (p.len.has(x.id) ? p.len.get(x.id) : (x.len ?? null));
const lengthOf = (p, x) => setLength(p, x) ?? autoLength(x, p.chk);
export function calendar(res, day) {
  const data = res?.data;
  if (!res?.ok || !data?.ok || data.degraded || !Array.isArray(data.events)) throw Error("schedule");
  return data.events
    .filter((e) => !e.isAllDay && !e.isFree)
    .map((e) => {
      const s = days(e.dateKst, day) * 1440 + mm(e.start),
        end = days(e.endDateKst, day) * 1440 + mm(e.end);
      if (!Number.isFinite(s + end) || end < s) throw Error("range");
      return { s, e: end, t: e.summary };
    })
    .sort((a, b) => a.s - b.s);
}
export function free(p, end = p.end) {
  let cursor = p.now,
    total = 0;
  for (const e of p.events) {
    total += Math.max(0, Math.min(end, e.s) - cursor);
    cursor = Math.max(cursor, e.e);
  }
  return total + Math.max(0, end - cursor);
}
const up = (m) => Math.ceil(m / 10) * 10;
export function place(p, ids = p.keep) {
  const out = [],
    no = [];
  for (const id of ids) {
    const x = p.items.find((x) => x.id === id),
      d = lengthOf(p, x);
    const starts = [
      up(p.now),
      ...p.events.map((e) => e.e).filter((m) => m > p.now),
      ...out.map((o) => up(o.s + o.d + 10)),
    ];
    const s = starts
      .sort((a, b) => a - b)
      .find(
        (m) =>
          m + d <= p.end &&
          p.events.every((e) => m >= e.e || m + d <= e.s) &&
          out.every((o) => m >= o.s + o.d + 10 || m + d + 10 <= o.s),
      );
    if (s == null) no.push(x);
    else out.push({ x, s, d });
  }
  return { out: out.sort((a, b) => a.s - b.s), no };
}
export function auto(p) {
  p.keep = [];
  for (const x of p.items) {
    if (p.keep.length === 3) break;
    if (!place(p, [...p.keep, x.id]).no.length) p.keep.push(x.id);
  }
  p.step = free(p) <= 30 ? "last" : "plan";
}
// Keeps what was picked by hand and only drops what no longer fits.
export function refit(p, ids = p.keep) {
  p.keep = ids.filter((id) => p.items.some((x) => x.id === id));
  const { no } = place(p);
  p.keep = p.keep.filter((id) => !no.some((x) => x.id === id));
  return no.length;
}
export const values = (x) => ({
  due_date: x.d || "unscheduled",
  due_time: x.time || null,
  duration_min: x.len ?? null,
});
export function changes(p, ids) {
  const { out } = place(p, ids);
  return p.items.map((x) => {
    const o = out.find((o) => o.x === x),
      before = values(x);
    const after = o
      ? { due_date: shift(p.day, Math.floor(o.s / 1440)), due_time: hhmm(o.s), duration_min: setLength(p, x) }
      : { ...before, due_date: realDate(shift(p.day, 1), x.time) };
    return { id: x.id, before, after, send: !o, status: "pending" };
  });
}
