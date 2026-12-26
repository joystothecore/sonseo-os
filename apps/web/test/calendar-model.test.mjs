import test from "node:test";
import assert from "node:assert/strict";
import { columns, eventRows, mainRow, period, snap, step, taskRows, title, tone } from "../public/calendar-model.js";
import { setDayStart, setRestDays } from "../public/tasks-model.js";

const today = "2026-12-24";
const task = (id, d, time, more = {}) => ({ id, t: id, d, time, rank: 0, len: 30, dl: "", sub: [], ...more });
const read = (items, more = {}) => taskRows({ items, chk: more.chk || [] }, { today, from: "2026-12-21", to: "2026-12-27", ...more });

test("months keep whole weeks from Monday, with six rows when needed", () => {
  assert.deepEqual([period("month", "2027-05-15").days.length, period("month", "2027-05-15").from], [42, "2027-04-26"]);
  assert.equal(period("month", "2027-02-01").days.length, 28);
  assert.equal(period("month", today).days.length, 35);
  for (let m = 1; m <= 12; m++) {
    const p = period("month", `2026-${String(m).padStart(2, "0")}-10`);
    assert.equal(p.days.length % 7, 0);
    assert.ok(p.from <= `2026-${String(m).padStart(2, "0")}-01`);
  }
  assert.deepEqual(period("week", "2026-12-27").days, period("week", "2026-12-21").days);
  assert.equal(step("month", "2027-01-31", 1), "2027-02-28");
  assert.equal(step("month", "2026-12-31", 1), "2027-01-31");
  assert.equal(title("week", today, today), "12-21 (월) ~ 12-27 (일)");
});

test("an event past midnight shows on both days and is picked up from the first", () => {
  const rows = eventRows({ id: "e", dateKst: today, start: "23:00", endDateKst: "2026-12-25", end: "01:30", summary: "s" }, today);
  assert.deepEqual(rows.map((r) => [r.date, r.s, r.len, r.lock]), [[today, 1380, 60, null], ["2026-12-25", 0, 90, "tail"]]);
  assert.equal(rows[0].full, 150);
  assert.equal(eventRows({ id: "e", dateKst: today, start: "23:00", endDateKst: "2026-12-25", end: "00:00" }, today).length, 1);
  const [whole] = eventRows({ id: "e", dateKst: today, start: "00:00", end: "23:59", isAllDay: true }, today);
  assert.deepEqual([whole.s, whole.lock], [null, "all_day"]);
});

test("the tray lists missed, then put off, then untimed tasks", (t) => {
  t.after(() => { setDayStart(0); setRestDays([]); });
  // The groups follow the real clock, so the dates here are far in the past or the future.
  const rows = read([
    task("later", "2999-01-02", ""), task("free", "", ""), task("put", "", ""), task("missed", "2020-01-02", "10:00"),
    task("set", "2999-01-01", "09:00"), task("checked", "", ""), task("kept", "2020-01-02", "", { arc: true })
  ], { put: { put: "x" }, from: "2999-01-01", to: "2999-01-07", chk: ["checked"] });
  assert.deepEqual(rows.tray.map((r) => [r.id, r.note]), [["missed", "못 함, 1/2"], ["put", "미룸"], ["later", "시간 없음, 1/2"], ["free", "시간 없음"]]);
  assert.deepEqual(rows.placed.map((r) => [r.id, r.date, r.s]), [["later", "2999-01-02", null], ["set", "2999-01-01", 540]]);
  assert.deepEqual(read([task("far", "2999-01-02", "")]).tray, []);
});

test("overlapping blocks share the width, and short ones still count as half an hour", () => {
  const laid = columns([{ id: "a", s: 600, len: 60 }, { id: "b", s: 630, len: 10 }, { id: "c", s: 645, len: 30 }, { id: "d", s: 660, len: 30 }, { id: "e", s: 900, len: 5 }, { id: "x", s: null }]);
  const of = Object.fromEntries(laid.map((r) => [r.id, [r.col, r.cols]]));
  assert.deepEqual(of, { a: [0, 3], b: [1, 3], c: [2, 3], d: [0, 3], e: [0, 1] });
});

test("a month cell names an event first, else the highest rank still to do", () => {
  const plan = { kind: "plan", id: "p", s: 1200 };
  const tail = { kind: "plan", id: "t", s: 0, lock: "tail" };
  const low = { kind: "task", id: "l", s: 500, rank: 3 };
  const high = { kind: "task", id: "h", s: 900, rank: 1 };
  assert.equal(mainRow([low, high, tail, plan]).id, "p");
  assert.equal(mainRow([low, high]).id, "h");
  assert.equal(mainRow([{ ...high, done: true }, low]).id, "l");
  assert.equal(mainRow([]), null);
});

test("drops land on half hours inside the day", () => {
  assert.deepEqual([-40, 14, 16, 1439].map(snap), [0, 0, 30, 1410]);
});

test("events follow the owner's colour rule, tasks only when they have a deadline", () => {
  const color = (colorId) => tone(eventRows({ id: "e", dateKst: today, start: "10:00", end: "11:00", colorId }, today)[0]);
  const rule = { lavender: [undefined, null, "1", "3", "99"], rose: ["4"], coral: ["6", "11"], amber: ["5"], teal: ["2", "7"], sage: ["10"], sky: ["8", "9"] };
  for (const [name, ids] of Object.entries(rule)) for (const id of ids) assert.equal(color(id), `c-${name}`, String(id));
  assert.equal(tone({ kind: "task", raw: { dl: "2026-12-30" } }), "c-gold");
  assert.equal(tone({ kind: "task", raw: { dl: "" } }), "");
  assert.equal(tone({ kind: "task", done: true, raw: { dl: "2026-12-30" } }), "");
});
