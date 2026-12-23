import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { tree, group } from "../public/tasks-model.js";
import { todayTopTasks, pickQueue } from "../public/now-model.js";
import {
  candidates,
  late,
  auto,
  endLabel,
  place,
  refit,
  changes,
  calendar,
  options,
  until,
  free,
  shift,
} from "../public/replan-model.js";
import { lengthChoices, setFinishedSteps, taskLength } from "../public/tasks-model.js";
import { payload, parseRecord, compare } from "../public/replan-store.js";

const day = "2026-12-31",
  next = "2027-01-01";
const item = (id, extra = {}) => ({ id, d: day, len: null, time: "09:00", ...extra });
const plan = (extra = {}) => ({
  items: ["1", "2", "3", "4"].map((id) => item(id)),
  day,
  now: 601,
  end: 1440,
  events: [],
  len: new Map(),
  ...extra,
});
test("today excludes future work even when dial deadline is today", () => {
  const rows = tree([{ id: "a", durationMin: null, dueDate: next, deadline: day }]);
  assert.equal(rows[0].len, null);
  assert.equal(group(rows[0], day), 0);
  assert.deepEqual(todayTopTasks(rows, day), []);
  assert.deepEqual(pickQueue(rows, [], "09:00", day), []);
});
test("deadline, rank, star, time, id and eligibility", () => {
  const items = [
    item("z", { dl: day }),
    item("b", { rank: 1 }),
    item("c", { rank: 1, star: true }),
    item("a"),
    item("e", { time: "" }),
    item("d", { d: "2026-12-30" }),
    item("f", { arc: true }),
    item("g", { parentId: "a" }),
    item("h"),
  ];
  const list = candidates({ items, chk: ["h"] }, day);
  assert.deepEqual(
    list.map((x) => x.id),
    ["z", "c", "b", "a", "e"],
  );
  assert.equal(late(list, 590).length, 4);
});
test("round, gap, default, manual fourth, skip too long", () => {
  const p = plan();
  auto(p);
  assert.deepEqual(
    place(p).out.map((x) => x.s),
    [610, 670, 730],
  );
  assert.equal(place(p, [...p.keep, "4"]).out.length, 4);
  p.end = 780;
  assert.equal(place(p, [...p.keep, "4"]).no.length, 1);
  p.len.set("1", 300);
  auto(p);
  assert.deepEqual(p.keep, ["2", "3", "4"]);
});
test("a passed start keeps the hand-picked tasks and drops only what no longer fits", () => {
  const p = plan({ now: 1189 });
  p.keep = ["4", "2", "3", "1"];
  p.now = 1191;
  assert.equal(refit(p), 0);
  assert.deepEqual(p.keep, ["4", "2", "3", "1"]);
  p.now = 1261;
  assert.equal(refit(p), 1);
  assert.deepEqual(p.keep, ["4", "2", "3"]);
  p.items = p.items.filter((x) => x.id !== "2");
  assert.equal(refit(p), 0);
  assert.deepEqual(p.keep, ["4", "3"]);
});
test("length is picked, else ten minutes per open subtask, else fifty", () => {
  const sub = (id) => ({ id, sub: [] });
  const x = item("a", { sub: [sub("s1"), sub("s2"), sub("s3")] });
  assert.equal(taskLength(item("b", { sub: [] })), 50);
  assert.equal(taskLength(x), 30);
  assert.equal(taskLength(x, ["s1"]), 20);
  assert.equal(taskLength(x, ["s1", "s2", "s3"]), 10);
  assert.equal(taskLength({ ...x, len: 90 }, ["s1"]), 90);
  setFinishedSteps({ b: 2 });
  assert.equal(taskLength(item("b", { sub: [] })), 10);
  setFinishedSteps({});
  assert.deepEqual(lengthChoices(x), [null, 10, 50, 90]);
  assert.deepEqual(lengthChoices(item("b", { sub: [] })), [10, 30, null, 90]);
  // 09:00 and thirty minutes of subtasks: late from 09:30, not 09:50.
  assert.equal(late([x], 569).length, 0);
  assert.equal(late([x], 570).length, 1);

  const p = plan({ items: [x, item("b", { len: 90 }), item("c")], chk: [] });
  assert.deepEqual(place(p, ["a", "b", "c"]).out.map((o) => o.d), [30, 90, 50]);
  p.len.set("b", null);
  p.len.set("c", 20);
  const rows = changes(p, ["a", "b", "c"]);
  assert.deepEqual(rows.map((r) => r.after.duration_min), [null, null, 20]);
  assert.equal(rows[1].before.duration_min, 90);
});
test("events marked free take no time and end labels name the right part of the day", () => {
  const shift = { dateKst: day, start: "17:10", endDateKst: next, end: "04:00", summary: "근무" };
  const read = (e) => calendar({ ok: true, data: { ok: true, events: [e] } }, day);
  assert.deepEqual(read({ ...shift, isFree: true }), []);
  assert.equal(read({ ...shift, isFree: false })[0].e, 1680);
  assert.equal(read(shift)[0].e, 1680);
  assert.deepEqual(
    [90, 120, 1320, 1440, 1560, 1799, 1800, 1920].map(endLabel),
    ["01:30", "새벽 2:00", "22:00", "00:00", "새벽 2:00", "새벽 5:59", "내일 06:00", "내일 08:00"],
  );
});
test("clip and merge calendar overlaps across days, ignore all day, reject degraded and invalid ends", () => {
  const event = { dateKst: "2026-12-30", start: "22:00", endDateKst: day, end: "01:00" };
  const read = (events, degraded = false) =>
    calendar({ ok: true, data: { ok: true, events, degraded } }, day);
  const events = read([
    event,
    { ...event, dateKst: day, start: "00:15", end: "02:00" },
    { isAllDay: true },
  ]);
  assert.equal(free(plan({ now: 0, events })), 1320);
  assert.equal(free(plan({ events: read([{ ...event, endDateKst: next }]) })), 0);
  assert.equal(free(plan({ now: 0, events: read([{ ...event, end: "00:00" }]) })), 1440);
  assert.throws(() => read([{ ...event, endDateKst: null }]));
  assert.throws(() => read([{ ...event, dateKst: day }]));
  assert.throws(() => read([], true));
  assert.throws(() => calendar({ ok: false }, day));
});
test("30/31 minutes, dawn, midnight, year/month rollover and date-only sends", () => {
  const p = plan({ now: 1410 });
  auto(p);
  assert.equal(p.step, "last");
  p.now--;
  auto(p);
  assert.equal(p.step, "plan");
  assert.deepEqual(options(plan({ now: 30 })), [1320, 1440, 120]);
  assert.equal(until("00:30", 30), 1470);
  assert.equal(shift("2026-02-28", 1), "2026-03-01");
  p.end = 1560;
  p.now = 1439;
  auto(p);
  const rows = changes(p, p.keep);
  assert.deepEqual(rows[0].after, { due_date: next, due_time: "00:00", duration_min: null });
  assert.deepEqual(payload(rows[3]), { due_date: next, expected: rows[3].before });
  assert.equal(compare(rows[0], p.items[0]), "pending");
  assert.equal(compare(rows[0], null), "missing");
  assert.equal(parseRecord("bad"), null);
});
test("screen, JS and cache agree, missing or stale HTML reloads just once before boot", () => {
  const read = (f) => readFileSync(new URL("../public/" + f, import.meta.url), "utf8");
  const js = read("app.js"),
    sw = read("sw.js"),
    version = read("index.html").match(/data-screen="(\d+)"/)[1];
  assert.equal(js.match(/SCREEN_VERSION = "(\d+)"/)[1], version);
  assert.equal(sw.match(/shell-v(\d+)/)[1], version);
  for (const file of ["replan-model", "replan-store", "replan-board"])
    assert.ok(sw.includes("/" + file + ".js"));
  const src = js.slice(js.indexOf("const SCREEN_VERSION"), js.indexOf("function startApp()"));
  let reload = 0,
    boot = 0;
  const marks = new Map(),
    ctx = {
      document: { documentElement: { dataset: {} }, body: {} },
      location: {
        reload() {
          reload++;
        },
      },
      startApp() {
        boot++;
      },
      sessionStorage: { getItem: (k) => marks.get(k), setItem: (k, v) => marks.set(k, v) },
    };
  vm.runInNewContext(src, { ...ctx });
  ctx.document.documentElement.dataset.screen = "37";
  vm.runInNewContext(src, { ...ctx });
  ctx.sessionStorage = null;
  vm.runInNewContext(src, { ...ctx });
  assert.equal(reload, 1);
  assert.equal(boot, 0);
  assert.match(ctx.document.body.textContent, /새 버전/);
  ctx.document.documentElement.dataset.screen = version;
  vm.runInNewContext(src, { ...ctx });
  assert.equal(boot, 1);
});

test("event boundaries allow touching, overlaps are excluded and midnight remains selectable", () => {
  const p = plan({ events: [{s: 660,e: 690},{s: 680,e: 705}] });
  auto(p);
  assert.deepEqual(place(p).out.map(o => o.s), [610,705,770]);
  assert.deepEqual(options(plan({now:1290})), [1440,1560]);
  assert.deepEqual(options(plan({now:1289})), [1320,1440,1560]);
  assert.deepEqual(options(plan({now:1439})), [1440,1560]);
  const x = item("a", {d:"", dl:day,time:""});
  const [row] = changes(plan({items:[x]}), ["a"]);
  assert.deepEqual(payload(row).expected, {due_date:"unscheduled",due_time:null,duration_min:null});
});
