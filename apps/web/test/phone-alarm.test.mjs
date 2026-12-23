import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { setDayStart } from "../public/tasks-model.js";
import { mountPhoneAlarm, phoneView } from "../public/phone-alarm.js";

const task = (id, o = {}) => ({ id, t: id, d: "", time: "", rank: 0, star: false, sub: [], ...o });
afterEach(() => setDayStart(0));

test("the phone gets dated tasks and the running one, in the server's shape", () => {
  const items = [
    task("timed", { d: "2026-12-24", time: "16:00", rank: 1, star: true }),
    task("untimed", { d: "2026-12-24" }),
    task("boxed", { d: "2026-12-24", time: "16:00", arc: true }),
    task("running"),
  ];
  setDayStart(420);
  const timer = { run: { id: "running", end: 5 }, aft: { id: "x", txt: "reason", end: 9 }, ms: { a: 1 } };
  const view = phoneView({ items, chk: ["c"] }, timer, "png", "2026-12-24");
  assert.deepEqual(view.tasks, [
    { id: "timed", title: "timed", dueDate: "2026-12-24", dueTime: "16:00", rank: 1, starred: true },
    { id: "running", title: "running", dueDate: "unscheduled", dueTime: null, rank: 0, starred: false },
  ]);
  assert.deepEqual(view.checked, ["c"]);
  assert.deepEqual(view.timer, { run: { id: "running", end: 5 }, aft: { end: 9 }, play: null });
  assert.equal(new Date(view.until).toISOString(), "2026-12-24T22:00:00.000Z");
});

test("nothing is shown or sent outside the phone app", () => {
  const alarm = mountPhoneAlarm({ phone: undefined });
  assert.equal(alarm.on, false);
  assert.equal(alarm.sync(null, true), false);
});
