import { at, chain, day, group, iso, realDate, rk } from "./tasks-model.js";
import { values } from "./replan-model.js";

export const STEP = 5;

// The overdue tasks worth asking about, in the order they are shown.
export const targets = (items, chk, today = iso()) =>
  items
    .filter(
      (x) =>
        !x.arc && !x.parentId && !x.id.startsWith("local-") && !chk.includes(x.id) && group(x, today) === 3,
    )
    .sort(chain(rk, (x) => !x.star, (x) => -Date.parse(day(x)), (x) => x.id));

// Where the current group of five begins and ends.
export const span = (i, total) => {
  const from = Math.floor(i / STEP) * STEP;
  return { from, end: Math.min(total, from + STEP) };
};

// Days until the Saturday to offer. On Friday and Saturday it is the next one.
export function saturday(today = iso()) {
  const days = 6 - at(today).getDay();
  return days < 2 ? days + 7 : days;
}

export const snapshot = (x) => ({ ...values(x), deadline: x.dl || null });

export const received = (task) => ({
  due_date: task.dueDate,
  due_time: task.dueTime ?? null,
  duration_min: task.durationMin ?? null,
  deadline: task.deadline ?? null,
});

// What a choice changes: "today", "day" with a date ("" for none), or "box".
export function change(x, pick, date, today = iso()) {
  if (pick === "box" || pick === "del") return {};
  if (pick === "today") return { due_date: today, due_time: null };
  if (date) return { due_date: realDate(date, x.time) };
  return {
    due_date: "unscheduled",
    due_time: null,
    // A past deadline would keep the task overdue.
    ...(x.dl && x.dl < today && { deadline: null }),
  };
}

export function put(x, v) {
  x.d = v.due_date === "unscheduled" ? "" : v.due_date;
  x.time = v.due_time || "";
  x.dl = v.deadline || "";
}

export const result = (r) =>
  r.ok
    ? "done"
    : {
        TASK_CHANGED: "changed",
        TASK_NOT_FOUND: "missing",
        PROVIDER_WRITE_UNCERTAIN_NO_RETRY: "unknown",
        TASK_SUBTASKS_DETACHED: "unknown",
      }[r.code] || "pending";

// "12월 24일 목요일 00:36" for a moment, in Korean time.
export function moment(ms) {
  const d = new Date(ms + 9 * 3600000);
  return {
    date: `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${"일월화수목금토"[d.getUTCDay()]}요일`,
    time: d.toISOString().slice(11, 16),
  };
}
