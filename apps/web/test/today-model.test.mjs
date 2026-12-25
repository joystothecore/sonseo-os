import test from "node:test";
import assert from "node:assert/strict";
import { setDayStart, setRestDays, group } from "../public/tasks-model.js";
import {
  eventNow,
  fromServer,
  gapTask,
  lightTasks,
  minutesLeft,
  moodLine,
  pickSituation,
  planRows,
  rowTime,
  todayRows,
  tomorrowRows,
  toServer,
} from "../public/today-model.js";

const MONDAY = "2027-01-04";
const at = (hhmm, day = MONDAY) => Date.parse(`${day}T${hhmm}:00+09:00`);
const task = (id, o = {}) => ({ id, t: id, d: MONDAY, time: "", dl: "", rank: 0, sub: [], m: "", len: null, ...o });
const event = (id, start, end, o = {}) => ({ id, summary: id, start, end, dateKst: MONDAY, endDateKst: MONDAY, ...o });
const names = (rows) => rows.map((r) => `${rowTime(r)} ${r.t}`);

test("modes use the server's word for rest and keep a gentle line for each", () => {
  assert.deepEqual(["normal", "low", "rest"].map(toServer), ["normal", "low", "recovery"]);
  assert.deepEqual(["recovery", "low", "normal", undefined].map(fromServer), ["rest", "low", "normal", "normal"]);
  assert.equal(moodLine("rest", "내가 적은 이유"), "쉬는 날은 못 한 일로 세지 않아요");
});

test("time left is measured from the owner's day start", () => {
  setDayStart(0);
  assert.equal(minutesLeft(at("22:00")), 120);
  setDayStart(8 * 60);
  assert.equal(minutesLeft(at("22:00")), 600);
  assert.equal(minutesLeft(at("01:00")), 420);
  assert.equal(minutesLeft(at("08:00")), 1440);
  setDayStart(0);
});

test("the day lists what is left, all-day events first and untimed tasks last", () => {
  const state = {
    items: [task("a", { time: "09:00" }), task("b", { rank: 2 }), task("c", { rank: 1 }), task("now", { rank: 1 }), task("later", { d: "2027-01-05" })],
    chk: [],
    events: [event("past", "08:00", "09:00"), event("dinner", "19:00", "20:00"), event("holiday", "00:00", "23:59", { isAllDay: true })],
    today: MONDAY,
  };
  const rows = todayRows({ ...state, now: 600, except: "now" });
  assert.deepEqual(names(rows), ["하루 holiday", "09:00 a", "19:00 dinner", "오늘 c", "오늘 b"]);
  assert.deepEqual(names(todayRows({ ...state, now: 600, tasks: false })), ["하루 holiday", "19:00 dinner"]);
  assert.deepEqual(names(tomorrowRows(state)), ["오늘 later"]);
});

test("a night after midnight still belongs to the day before", () => {
  setDayStart(8 * 60);
  const night = event("night", "01:00", "02:00", { dateKst: "2027-01-05", endDateKst: "2027-01-05" });
  const dawn = event("dawn", "05:00", "06:00");
  const rows = planRows([night, dawn], MONDAY);
  assert.deepEqual(rows.map((r) => [r.t, r.s]), [["night", 1500]]);
  assert.equal(rowTime(rows[0]), "01:00");
  assert.equal(eventNow([night], MONDAY, 1520).t, "night");
  setDayStart(0);
});

test("events marked free or all day never count as going on", () => {
  assert.equal(eventNow([event("x", "10:00", "11:00", { isFree: true })], MONDAY, 620), null);
  assert.equal(eventNow([event("x", "00:00", "23:59", { isAllDay: true })], MONDAY, 620), null);
  assert.equal(eventNow([event("x", "10:00", "11:00")], MONDAY, 660), null);
});

test("a weekday gap offers a task that fits before the next set time", () => {
  const base = { chk: [], events: [event("meeting", "14:30", "15:00")], today: MONDAY, now: 13 * 60, except: "now" };
  const items = [task("now", { len: 20 }), task("long", { len: 120, rank: 1 }), task("short", { len: 30, rank: 2 })];
  const found = gapTask({ ...base, items });
  assert.deepEqual([found.task.id, found.gap, found.until], ["short", 90, 870]);
  assert.equal(gapTask({ ...base, items, now: 11 * 60 }), null, "more than three hours is not a gap");
  assert.equal(gapTask({ ...base, items, now: 14 * 60 + 25 }), null, "a few minutes are not a gap");
  assert.equal(gapTask({ ...base, items, events: [] }), null);
  const saturday = "2027-01-02";
  assert.equal(
    gapTask({ ...base, today: saturday, items: [task("s", { d: saturday, len: 10 })], events: [event("m", "14:30", "15:00", { dateKst: saturday, endDateKst: saturday })] }),
    null,
  );
});

test("one situation at a time, and none on low energy or rest days", () => {
  const calm = { mode: "normal", greet: false, busy: false, event: null, first: null, opened: 10, snoozed: false, done: 0, left: 900, closed: false, kept: false, reviewed: false, late: 0, gap: null };
  const pick = (o) => pickSituation({ ...calm, ...o });
  assert.equal(pick({}), null);
  assert.equal(pick({ event: {}, first: {}, late: 2 }), "event");
  assert.equal(pick({ first: {} }), "wake");
  assert.equal(pick({ first: {}, opened: 61 }), "first");
  assert.equal(pick({ first: {}, snoozed: true }), null);
  assert.equal(pick({ first: {}, done: 1, late: 1 }), "late");
  assert.equal(pick({ left: 120 }), "bed");
  assert.equal(pick({ left: 120, kept: true }), "closing");
  assert.equal(pick({ left: 120, closed: true, reviewed: true }), null);
  assert.equal(pick({ left: 200 }), "closing");
  assert.equal(pick({ late: 1, gap: {} }), "late");
  assert.equal(pick({ gap: {} }), "gap");
  for (const o of [{ mode: "low" }, { mode: "rest" }, { busy: true }, { greet: true }]) assert.equal(pick({ late: 1, gap: {}, ...o }), null);
});

test("tasks planned for days of rest move on instead of becoming overdue", () => {
  const today = "2027-01-06";
  const x = task("rested", { d: "2027-01-04" });
  assert.equal(group(x, today), 3);
  setRestDays(["2027-01-04", "2027-01-05"]);
  assert.equal(group(x, today), 0);
  assert.equal(group(task("older", { d: "2027-01-03" }), today), 3);
  setRestDays([]);
});

test("low energy lists only what fits in half an hour", () => {
  const items = [task("big", { rank: 1 }), task("b", { len: 30, rank: 2 }), task("a", { len: 10, rank: 1 })];
  assert.deepEqual(lightTasks({ items, chk: [] }, MONDAY).map((x) => x.id), ["a", "b"]);
});
