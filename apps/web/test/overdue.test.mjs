import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { group, setDayStart } from "../public/tasks-model.js";
import { candidates } from "../public/replan-model.js";
import { change, moment, put, result, saturday, snapshot, span, targets } from "../public/overdue-model.js";

const D = "2026-12-23"; // Wednesday
const task = (id, o = {}) => ({ id, t: id, d: "", time: "", dl: "", m: "", rank: 0, star: false, len: null, sub: [], ...o });
const after = (x, ...pick) => {
  const next = structuredClone(x);
  put(next, { ...snapshot(x), ...change(x, ...pick) });
  return next;
};
afterEach(() => setDayStart(0));

test("only open overdue tasks are asked about, by rank, star and most recent day", () => {
  const items = [
    task("none", { d: "2026-12-22" }),
    task("old", { d: "2026-12-10", rank: 1 }),
    task("recent", { d: "2026-12-22", rank: 1 }),
    task("star", { d: "2026-12-01", rank: 1, star: true }),
    task("deadline", { dl: "2026-12-20", rank: 2 }),
    task("checked", { d: "2026-12-22", rank: 1 }),
    task("boxed", { d: "2026-12-22", rank: 1, arc: true }),
    task("today", { d: D, rank: 1 }),
    task("undated"),
    task("local-new", { d: "2026-12-22" }),
  ];
  assert.deepEqual(targets(items, ["checked"], D).map((x) => x.id), ["star", "recent", "old", "deadline", "none"]);
});

test("a task before the day start is overdue only after its own day", () => {
  setDayStart(420);
  const x = task("night", { d: D, time: "01:00" });
  assert.equal(targets([x], [], "2026-12-22").length, 0);
  assert.equal(targets([x], [], D).length, 1);
  assert.deepEqual(change(x, "day", "2026-12-25", D), { due_date: "2026-12-26" });
});

test("groups of five", () => {
  assert.deepEqual(span(0, 3), { from: 0, end: 3 });
  assert.deepEqual(span(4, 12), { from: 0, end: 5 });
  assert.deepEqual(span(5, 12), { from: 5, end: 10 });
  assert.deepEqual(span(11, 12), { from: 10, end: 12 });
});

test("Friday and Saturday offer the next Saturday", () => {
  assert.equal(saturday("2026-12-23"), 3);
  assert.equal(saturday("2026-12-24"), 2);
  assert.equal(saturday("2026-12-25"), 8);
  assert.equal(saturday("2026-12-26"), 7);
  assert.equal(saturday("2026-12-27"), 6);
});

test("each choice leaves the overdue list and keeps what it should", () => {
  const past = task("a", { d: "2026-12-20", time: "15:00", dl: "2026-12-21" });
  assert.deepEqual(change(past, "today", undefined, D), { due_date: D, due_time: null });
  assert.equal(after(past, "today", undefined, D).dl, "2026-12-21");
  const moved = after(past, "day", "2026-12-26", D);
  assert.deepEqual([moved.d, moved.time, moved.dl], ["2026-12-26", "15:00", "2026-12-21"]);
  const none = after(past, "day", "", D);
  assert.deepEqual([none.d, none.time, none.dl], ["", "", ""]);
  assert.equal(group(none, D), 2);
  const later = task("b", { d: "2026-12-20", dl: "2026-12-30" });
  assert.equal("deadline" in change(later, "day", "", D), false);
  assert.equal(after(later, "day", "", D).dl, "2026-12-30");
  assert.deepEqual(change(past, "box"), {});
});

test("tasks just picked for today come before rank when replanning, after deadlines", () => {
  const items = [
    task("first", { d: D, rank: 1 }),
    task("picked", { d: D, rank: 3 }),
    task("due", { d: D, dl: D }),
  ];
  const order = (picks) => candidates({ items, chk: [] }, D, picks).map((x) => x.id);
  assert.deepEqual(order(), ["due", "first", "picked"]);
  assert.deepEqual(order(new Set(["picked"])), ["due", "picked", "first"]);
});

test("save results and the greeting's Korean date", () => {
  assert.equal(result({ ok: true }), "done");
  assert.equal(result({ code: "TASK_CHANGED" }), "changed");
  assert.equal(result({ code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" }), "unknown");
  assert.equal(result({}), "pending");
  assert.deepEqual(moment(Date.parse("2026-12-23T15:36:00Z")), { date: "12월 24일 목요일", time: "00:36" });
});
