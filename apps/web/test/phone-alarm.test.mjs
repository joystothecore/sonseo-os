import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { setDayStart, setRestDays } from "../public/tasks-model.js";
import { mountPhoneAlarm, phoneView } from "../public/phone-alarm.js";

const task = (id, o = {}) => ({ id, t: id, d: "", time: "", rank: 0, star: false, sub: [], ...o });
afterEach(() => {
  setDayStart(0);
  setRestDays();
});

test("the phone gets every open task and the timer, in the server's shape", () => {
  const items = [
    task("timed", { d: "2026-12-24", time: "16:00", rank: 1, star: true }),
    task("untimed", { d: "2026-12-24", dl: "2026-12-25" }),
    task("boxed", { d: "2026-12-24", time: "16:00", arc: true }),
    task("running"),
  ];
  setDayStart(420);
  const timer = { run: { id: "running", end: 5 }, aft: { id: "x", txt: "reason", end: 9 }, last: "timed", ms: { a: 1 } };
  const view = phoneView({ items, chk: ["c"] }, timer, "png", "2026-12-24");
  assert.deepEqual(view.tasks, [
    { id: "timed", title: "timed", dueDate: "2026-12-24", dueTime: "16:00", deadline: null, rank: 1, starred: true },
    { id: "untimed", title: "untimed", dueDate: "2026-12-24", dueTime: null, deadline: "2026-12-25", rank: 0, starred: false },
    { id: "running", title: "running", dueDate: "unscheduled", dueTime: null, deadline: null, rank: 0, starred: false },
  ]);
  assert.deepEqual(view.checked, ["c"]);
  assert.deepEqual(view.timer, { run: { id: "running", end: 5 }, aft: { end: 9 }, play: null, last: "timed" });
  assert.equal(new Date(view.until).toISOString(), "2026-12-24T22:00:00.000Z");
});

test("what the page has not read yet goes to the phone as null", () => {
  const empty = { items: [], chk: [] };
  const early = phoneView(empty, {}, "png", "2026-12-24");
  assert.deepEqual([early.done, early.mode, early.events, early.seen], [null, null, null, null]);
  setRestDays(["2026-12-23"]);
  const event = (o) => ({ id: "e", summary: "점심", dateKst: "2026-12-24", start: "12:00", end: "13:00", ...o });
  const view = phoneView(empty, {}, "png", "2026-12-24", {
    pass: ["a"], done: 3, mode: "low", seen: "2026-12-24",
    events: [event(), event({ isAllDay: true }), event({ isFree: true }), event({ dateKst: "2026-12-25", summary: "저녁" })],
  });
  const at = (time) => Date.parse(`2026-12-${time}:00+09:00`);
  assert.deepEqual(view.events, [
    { t: "점심", s: at("24T12:00"), e: at("24T13:00") },
    { t: "저녁", s: at("25T12:00"), e: at("25T13:00") },
  ]);
  assert.deepEqual([view.rest, view.pass, view.done, view.mode, view.seen], [["2026-12-23"], ["a"], 3, "low", "2026-12-24"]);
});

test("nothing is shown or sent outside the phone app", () => {
  const alarm = mountPhoneAlarm({ phone: undefined });
  assert.equal(alarm.on, false);
  assert.equal(alarm.sync(null, true), false);
});
