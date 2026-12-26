// Minutes after midnight at which the owner's day begins (0 to 720). Until then it
// is still "today", while every stored date and time stays the real one.
let dayStart = 0;
export const MAX_DAY_START = 720;
export const getDayStart = () => dayStart;
export function setDayStart(minutes) {
  dayStart = Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_DAY_START ? minutes : 0;
}
const early = (time) =>
  !!time && Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) < dayStart;
const plus = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
// The owner's day a real date and time belongs to, and the way back.
export const ownDay = (date, time) => (date && early(time) ? plus(date, -1) : date);
export const realDate = (date, time) => (date && early(time) ? plus(date, 1) : date);
// Days the owner spent resting. What was planned for one shows up on the next day that
// was not, so resting never turns a task into an overdue one. Stored dates stay as they are.
let restDays = new Set();
export function setRestDays(days = []) {
  restDays = new Set(days);
}
export const getRestDays = () => [...restDays];
const afterRest = (date) => {
  while (restDays.has(date)) date = plus(date, 1);
  return date;
};
// Sorts 01:00 after 23:00 while both belong to the same day.
export const timeKey = (time) =>
  early(time) ? String(Number(time.slice(0, 2)) + 24) + time.slice(2) : time || "";
// "Today" with an hour before the day starts means the coming night.
export const plannedDate = (old, date, time, today = iso()) =>
  date === today && (!old || old.d !== date || old.time !== time) ? realDate(date, time) : date;
// How long a task takes: what the owner picked, else ten minutes for each open
// subtask, else fifty. Only a picked length is ever stored, so the automatic one
// follows the subtasks.
export const DEFAULT_LENGTH = 50;
let finishedSteps = {};
// Finished subtasks leave the list, so the card's own count tells them apart from
// a task that never had any.
export const setFinishedSteps = (steps) => (finishedSteps = steps || {});
export const openSubtasks = (x, chk = []) =>
  (x.sub || []).filter((s) => !s.checked && !chk.includes(s.id)).length;
export const autoLength = (x, chk) =>
  x.sub?.length || finishedSteps[x.id] > 0
    ? Math.max(1, openSubtasks(x, chk)) * 10
    : DEFAULT_LENGTH;
export const taskLength = (x, chk) => x.len ?? autoLength(x, chk);
// The lengths to offer; null is the automatic one.
export function lengthChoices(x, chk) {
  const auto = autoLength(x, chk);
  return auto === DEFAULT_LENGTH && !x.sub?.length
    ? [10, 30, null, 90]
    : [null, ...[10, 30, 50, 90].filter((m) => m !== auto)];
}
export const pickedLength = (choice, len, auto) => (len ?? auto) === (choice ?? auto);
export const clampLength = (value) => Math.max(5, Math.min(600, Math.round(value)));
export function iso(n = 0, now = new Date()) {
  return new Date(now.getTime() + 9 * 3600000 - dayStart * 60000 + n * 86400000)
    .toISOString()
    .slice(0, 10);
}
export const at = (s) => {
    const [y, m, d] = s.split("-");
    return new Date(y, m - 1, d);
  },
  off = (s) => Math.round((at(s) - at(iso(0))) / 864e5),
  md = (s) => {
    const d = at(s);
    return `${d.getMonth() + 1}/${d.getDate()} ${"일월화수목금토"[d.getDay()]}`;
  };
export const day = (x) => afterRest(ownDay(x.d, x.time)) || x.dl;
export function group(x, today = iso()) {
  const d = day(x);
  return !d ? 2 : d < today ? 3 : d === today || x.dl === today ? 0 : 1;
}
export const rk = (x) => x.rank || 9,
  chain =
    (...f) =>
    (a, b) => {
      for (const g of f) {
        const p = g(a),
          q = g(b);
        if (p < q) return -1;
        if (p > q) return 1;
      }
      return 0;
    };
export const byRank = chain(
    rk,
    (x) => !x.star,
    (x) => day(x) || "9",
    (x) => timeKey(x.time) || "99",
  ),
  sorts = [
    byRank,
    chain(
      (x) => day(x) || "9",
      (x) => timeKey(x.time) || "99",
      rk,
      (x) => !x.star,
    ),
    (a, b) =>
      Number(!a.createdAt) - Number(!b.createdAt) ||
      String(b.createdAt || b.updatedAt || "").localeCompare(
        a.createdAt || a.updatedAt || "",
      ),
  ];
export const split = (a, f) => {
  const m = new Map();
  a.forEach((x) => {
    const k = f(x);
    m.has(k) ? m.get(k).push(x) : m.set(k, [x]);
  });
  return [...m];
};
export function tree(rows) {
  const items = rows.map((x) => ({
    id: x.id,
    parentId: x.parentId,
    t: x.title,
    d: x.dueDate === "unscheduled" ? "" : x.dueDate || "",
    len: x.durationMin ?? null,
    time: x.dueTime || "",
    m: x.notes || "",
    dl: x.deadline || "",
    rank: x.rank || 0,
    star: !!x.starred,
    arc: x.archived,
    position: x.position,
    createdAt: x.createdAt,
    updatedAt: x.updatedAt,
    sub: [],
  }));
  const roots = new Map(items.filter((x) => !x.parentId).map((x) => [x.id, x]));
  const result = items.filter((x) => {
    const p = roots.get(x.parentId);
    if (!p) return true;
    p.sub.push(x);
    return false;
  });
  for (const x of result) x.sub.sort(chain((s) => s.position));
  return result;
}
export function selected(items, tab, checked, today = iso()) {
  return items
    .filter((x) => !x.arc && (tab === 4 || group(x, today) === tab))
    .flatMap((x) =>
      checked.includes(x.id)
        ? [x.id]
        : x.sub.map((s) => s.id).filter((id) => checked.includes(id)),
    );
}
export function patch(old, x, today = iso()) {
  const out = {};
  for (const [key, name, empty] of [
    ["t", "title", ""],
    ["time", "due_time", null],
    ["d", "due_date", "unscheduled"],
    ["dl", "deadline", null],
    ["star", "starred", false],
    ["rank", "rank", 0],
    ["m", "notes", ""],
  ]) {
    if (old?.[key] !== x[key]) out[name] = x[key] || empty;
  }
  if ((old?.len ?? null) !== (x.len ?? null)) out.duration_min = x.len ?? null;
  if (x.time && !x.d && (out.due_time || out.due_date)) out.due_date = realDate(today, x.time);
  if ("notes" in out) out.notes_changed = true;
  return out;
}
export function slots(events, tasks, date, now = new Date()) {
  if (!Array.isArray(events)) return [];
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const busy = events
    .filter((e) => !e.isAllDay && (!e.dateKst || e.dateKst === date))
    .map((e) => [mins(e.start), mins(e.end)]);
  for (const x of tasks)
    if (x.time && !x.arc && (x.d || iso(0, now)) === date)
      busy.push([mins(x.time), mins(x.time) + 60]);
  const free = [];
  for (let h = 14; h < 23; h++) {
    if (Date.parse(date + "T" + h + ":00:00+09:00") < now.getTime()) continue;
    if (!busy.some(([a, b]) => a < (h + 1) * 60 && b > h * 60)) free.push(h);
  }
  const pick = [];
  for (const h of free) if (!pick.length || h - pick.at(-1) >= 2) pick.push(h);
  return [...new Set([...pick, ...free])]
    .slice(0, 3)
    .sort()
    .map((h) => h + ":00");
}
export const dead = (x) => {
  if (!x.dl) return "";
  const k = off(x.dl);
  return k < 0
    ? `<span class="dl over">마감 ${-k == 1 ? "하루" : -k + "일"} 지남</span>`
    : k < 2
      ? `<span class="dl hot">${k ? "내일" : "오늘"} 마감</span>`
      : `<span class="dl">마감 ${md(x.dl)}, ${k}일 남음</span>`;
};
export function dates(deadline) {
  const sat = (6 - at(iso()).getDay() + 7) % 7;
  return [
    [0, "오늘"],
    [1, "내일"],
    [sat < 2 ? sat + 7 : sat, ""],
  ].filter(([k]) => !deadline || iso(k) <= deadline);
}
