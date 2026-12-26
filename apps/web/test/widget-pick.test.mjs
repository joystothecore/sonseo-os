import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setDayStart, setRestDays, tree } from "../public/tasks-model.js";
import { pickCurrent, todayKst, todayTopTasks } from "../public/now-model.js";

// apps/android reads the same file (PickTest.java), so the widget and the card agree.
const cases = JSON.parse(readFileSync(new URL("./pick-cases.json", import.meta.url), "utf8"));
afterEach(() => {
  setDayStart(0);
  setRestDays();
});

for (const c of cases)
  test("now card and widget: " + c.why, () => {
    setDayStart(c.dayStart);
    setRestDays(c.rest);
    const today = todayKst(Date.parse(`2027-03-10T${c.now}:00+09:00`));
    const items = tree(
      c.tasks.map(([id, dueDate, time, rank, more]) => ({ id, title: id, dueDate, dueTime: time || null, rank, ...more })),
    );
    const view = pickCurrent({
      items, today, nowHHMM: c.now, chk: c.checked, pass: c.pass, last: c.last ?? null, runId: c.run ?? null,
    });
    assert.equal(view.task?.id ?? null, c.expect);
    assert.equal(todayTopTasks(items, today).length, c.left);
  });
