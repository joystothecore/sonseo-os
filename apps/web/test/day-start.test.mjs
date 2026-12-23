import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  getDayStart,
  group,
  iso,
  ownDay,
  patch,
  plannedDate,
  realDate,
  setDayStart,
  sorts,
} from "../public/tasks-model.js";
import { pickCurrent, pickQueue, todayKst, todayTopTasks } from "../public/now-model.js";
import {
  auto,
  changes,
  dayMinute,
  defaultEnd,
  endLabel,
  free,
  late,
  options,
  place,
} from "../public/replan-model.js";

const D = "2026-12-23",
  E = "2026-12-24",
  F = "2026-12-25";
const kst = (s) => Date.parse(s + ":00+09:00");
const item = (id, d, time = "", extra = {}) => ({ id, t: id, d, time, dl: "", len: null, sub: [], ...extra });
const ids = (list) => list.map((x) => x.id);
afterEach(() => setDayStart(0));

test("today lasts until the day start, across a year end", () => {
  setDayStart(420);
  assert.equal(todayKst(kst("2026-12-24T00:00")), D);
  assert.equal(todayKst(kst("2026-12-24T06:59")), D);
  assert.equal(todayKst(kst("2026-12-24T07:00")), E);
  assert.equal(todayKst(kst("2027-01-01T03:00")), "2026-12-31");
  assert.equal(iso(1, new Date(kst("2027-01-01T03:00"))), "2027-01-01");
  setDayStart(0);
  assert.equal(todayKst(kst("2026-12-24T00:00")), E);
});
test("only whole minutes from 00:00 to 12:00 are accepted", () => {
  for (const bad of [-1, 721, 1.5, "420", null, undefined, NaN]) {
    setDayStart(420);
    setDayStart(bad);
    assert.equal(getDayStart(), 0);
  }
  setDayStart(720);
  assert.equal(getDayStart(), 720);
});
test("night tasks belong to the evening before and sort after it", () => {
  setDayStart(420);
  const night = item("night", E, "01:00"),
    list = [night, item("late", D, "23:00"), item("noon", D, "12:00"), item("next", E, "07:00"), item("old", D, "06:59")];
  assert.deepEqual(ids(todayTopTasks(list, D)), ["night", "late", "noon"]);
  assert.equal(group(list[3], D), 1);
  assert.equal(group(list[4], D), 3);
  assert.deepEqual(ids(todayTopTasks(list, D).sort(sorts[1])), ["noon", "late", "night"]);
  assert.deepEqual(ids(pickQueue(list, [], "23:30", D)), ["late", "noon", "night"]);
  assert.deepEqual(ids(pickQueue(list, [], "02:00", D)), ["night", "late", "noon"]);
  assert.equal(pickCurrent({ items: [night], nowHHMM: "23:30", today: D }).later, true);
  assert.equal(pickCurrent({ items: [night], nowHHMM: "01:30", today: D }).later, false);
});
test("dates stay real when saved", () => {
  setDayStart(420);
  assert.equal(realDate(E, "20:00"), E);
  assert.equal(realDate(E, "01:00"), F);
  assert.equal(realDate(E, ""), E);
  assert.equal(ownDay(F, "01:00"), E);
  // 오늘 + 03:00 is the coming night, but an untouched or explicitly dated one stays.
  assert.equal(plannedDate(null, D, "03:00", D), E);
  assert.equal(plannedDate(null, E, "03:00", D), E);
  assert.equal(plannedDate(null, D, "07:00", D), D);
  assert.equal(plannedDate(item("a", D, "03:00"), D, "03:00", D), D);
  assert.equal(plannedDate(item("a", D, "20:00"), D, "03:00", D), E);
  assert.equal(patch(null, item("a", "", "03:00"), D).due_date, E);
  assert.equal(patch(null, item("a", "", "20:00"), D).due_date, D);
});
test("replanning works at 02:00", () => {
  setDayStart(420);
  const items = [item("a", D, "20:00"), item("b", D, "21:00"), item("c", E, "01:00"), item("d", D, "23:00")];
  const p = { day: D, items, events: [], len: new Map(), now: dayMinute("02:00") };
  p.end = defaultEnd(p.now);
  assert.deepEqual([p.now, p.end, free(p)], [1560, 1860, 300]);
  assert.deepEqual(options(p), [1680, 1860]);
  assert.deepEqual(options(p).map(endLabel), ["새벽 4:00", "아침 07:00"]);
  assert.equal(late(items, p.now).length, 4);
  auto(p);
  assert.deepEqual(place(p).out.map((o) => o.s), [1560, 1620, 1680]);
  const rows = changes(p, ["a", "b"]);
  assert.deepEqual(rows.map((r) => [r.after.due_date, r.after.due_time]), [
    [E, "02:00"],
    [E, "03:00"],
    [F, "01:00"],
    [E, "23:00"],
  ]);
  const after = rows.map((r) => item(r.id, r.after.due_date, r.after.due_time));
  assert.deepEqual(ids(todayTopTasks(after, D)), ["a", "b"]);
  assert.deepEqual(ids(todayTopTasks(after, E)), ["c", "d"]);
});
test("replan choices around midnight and at the end of the day", () => {
  setDayStart(420);
  const p = { events: [], now: 1430 };
  assert.equal(defaultEnd(1439), 1440);
  assert.deepEqual(options(p), [1440, 1560, 1860]);
  assert.deepEqual(options({ ...p, now: 1850 }), [1860]);
  setDayStart(60);
  assert.deepEqual(options({ ...p, now: 1200 }), [1320, 1440, 1500]);
  assert.deepEqual(options({ ...p, now: 1445 }), [1500]);
});
