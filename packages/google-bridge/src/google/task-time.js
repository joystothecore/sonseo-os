// The time of day written in a task: in its notes, its due date or its title.
import { KST_OFFSET_MS } from "./shared.js";

const timeLine = /^SONSEO_TIME_KST=((?:[01]\d|2[0-3]):[0-5]\d)(\r\n|\n|\r|$)/m;

export function extractTaskTimeKst({ due = "", title = "", notes = "" } = {}) {
  let m = String(notes ?? "").match(timeLine);
  if (m) return m[1];

  const dueStr = String(due ?? "").trim();
  if (dueStr && !/T00:00:00(?:\.000)?(?:Z|\+00:00|\+09:00)$/i.test(dueStr)) {
    const ms = Date.parse(dueStr);
    if (Number.isFinite(ms)) {
      const kstIso = new Date(ms + KST_OFFSET_MS).toISOString();
      const hhmm = kstIso.slice(11, 16);
      if (hhmm !== "00:00") return hhmm;
    }
  }

  const titleStr = String(title ?? "");
  m = titleStr.match(/\[([01]?\d|2[0-3]):([0-5]\d)\]/);
  if (m) return `${String(Number(m[1])).padStart(2, "0")}:${m[2]}`;

  m = titleStr.match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?:\s|$|~|-)/);
  if (m) return `${String(Number(m[1])).padStart(2, "0")}:${m[2]}`;

  m = titleStr.match(/(오전|오후)\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/);
  if (m) {
    let hour = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0;
    if (hour >= 1 && hour <= 12 && min >= 0 && min <= 59) {
      if (m[1] === "오후" && hour < 12) hour += 12;
      if (m[1] === "오전" && hour === 12) hour = 0;
      return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    }
  }

  return null;
}
