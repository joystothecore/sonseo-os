import test from "node:test";
import assert from "node:assert/strict";
import { createLiveGoogleCalendarTasks, createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { handleTasks, handleTaskAction } from "../src/handlers/tasks.js";
import { handleSchedule } from "../src/handlers/schedule.js";

const oauthClient = { getAccessToken: async () => "fixture" };
const expected = { due_date: "2026-12-23", due_time: "14:00", duration_min: null };
const next = { due_date: "2026-12-24", expected };
const memo = "sample\r\nsecond\r\n";
const other = "SONSEO_CREATED=2026-12-01T00:00:00Z\r\n";

function fixture(fields = {}, archived = false, conflict = false) {
  const row = { id: "p", title: "★ [14:00] sample", notes: other + memo,
    due: "2026-12-23T00:00:00.000Z", etag: "fresh", deadline: { date: { year: 2026, month: 12, day: 25 } }, ...fields };
  const writes = [];
  const calendarTasks = createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async (url, init) => {
    if (url.includes("/users/@me/lists")) return Response.json({ items: [{ id: "list", title: archived ? "보관함" : "2순위" }] });
    if (init.method === "GET") return Response.json({ items: url.includes("/list/tasks") ?
      [row, { id: "c", title: "child", parent: "p", notes: "SONSEO_PRIORITY=3" }] : [] });
    const body = JSON.parse(init.body);
    writes.push({ url, body, method: init.method, match: new Headers(init.headers).get("If-Match") });
    if (conflict) return new Response(null, { status: 412 });
    if (init.method === "PUT") for (const key of Object.keys(row)) delete row[key];
    return Response.json(Object.assign(row, body));
  } });
  const runtime = { calendarTasks };
  async function update(payload, code = "TASK_UPDATED", verb = "update") {
    const res = await handleTaskAction({ method: "POST", requestId: "test", runtime,
      taskActionMatch: ["", "p", verb], safeAudit: async () => {},
      request: new Request("https://example.invalid/api/tasks/p/update", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ approval_confirmed: true, ...payload })
      }) });
    const data = await res.json();
    assert.equal(data.code, code);
    assert.equal(res.status, ["TASK_UPDATED", "TASK_ARCHIVED", "TASK_UNARCHIVED"].includes(code) ? 200 : 400);
    return data.task;
  }
  const list = async () => (await handleTasks({ method: "GET", runtime })).json();
  return { row, writes, list, update };
}

test("duration metadata round trips without leaking or normalizing CRLF", async () => {
  const { row, list, update } = fixture();
  assert.equal((await list()).tasks[0].durationMin, null);
  for (const n of [5, 600, 50]) {
    assert.equal((await update({ duration_min: n })).durationMin, n);
    assert.equal(row.notes, "SONSEO_DURATION_MIN=" + n + "\n" + other + memo);
    const [task] = (await list()).tasks;
    assert.equal(task.notes, memo);
    assert.equal(task.durationMin, n);
  }
  assert.equal((await update({ notes: "edited" })).durationMin, 50);
  assert.equal((await update({ duration_min: null })).durationMin, null);
  assert.ok(!row.notes.includes("SONSEO_DURATION_MIN"));
  assert.equal((await list()).tasks[0].notes, "edited");
});

test("a new task keeps the picked length and refuses an invalid one", async () => {
  const runtime = { calendarTasks: createSyntheticCalendarTasks() };
  const create = async (key, fields) => {
    const res = await handleTasks({ method: "POST", requestId: "test", runtime, safeAudit: async () => {},
      request: new Request("https://example.invalid/api/tasks", {
        method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ approval_confirmed: true, title: "sample", notes: memo, ...fields })
      }) });
    return res.json();
  };
  const { task } = await create("one", { duration_min: 90 });
  assert.equal(task.durationMin, 90);
  assert.equal(task.notes, memo);
  const listed = (await (await handleTasks({ method: "GET", runtime })).json()).tasks.find(t => t.id === task.id);
  assert.equal(listed.durationMin, 90);
  assert.equal(listed.notes, memo);
  assert.equal((await create("two", {})).task.durationMin, null);
  assert.equal((await create("three", { duration_min: null })).task.durationMin, null);
  for (const [i, n] of [4, 601, "50", false].entries())
    assert.equal((await create("bad" + i, { duration_min: n })).code, "INVALID_TASK_DURATION");
});

test("only canonical reserved lines, strict update type and combined size limit", async () => {
  const notes = "SONSEO_DURATION_MIN=050\r\nSONSEO_DURATION_MIN=50.0";
  const f = fixture({ notes });
  const [task] = (await f.list()).tasks;
  assert.equal(task.notes, notes);
  assert.equal(task.durationMin, null);
  for (const n of [4, 601, "50", 5.1, false, {}]) await f.update({ duration_min: n }, "INVALID_TASK_DURATION");
  await f.update({ notes: "SONSEO_DURATION_MIN=30" }, "INVALID_TASK_NOTES");
  assert.equal(f.writes.length, 0);
  const space = 8192 - "SONSEO_DURATION_MIN=50\n".length;
  const full = fixture({ notes: "a".repeat(space) });
  await full.update({ duration_min: 50 });
  assert.equal(full.row.notes.length, 8192);
  const long = fixture({ notes: "a".repeat(space + 1) });
  await long.update({ duration_min: 50 }, "TASK_NOTES_TOO_LONG");
  assert.equal(long.writes.length, 0);
});

test("expected compares displayed time, preserves edits, siblings and other metadata", async () => {
  const f = fixture({ title: "★ [14:00] changed", notes: other + memo + "changed" });
  const task = await f.update({ ...next, due_time: "16:00", duration_min: 90 });
  assert.equal(task.title, "[14:00] changed");
  assert.equal(task.dueTime, "16:00");
  assert.equal(task.durationMin, 90);
  assert.equal(task.deadline, "2026-12-25");
  assert.equal(task.starred, true);
  assert.equal(task.rank, 2);
  assert.equal(task.notes, memo + "changed");
  assert.ok(f.row.notes.endsWith(other + memo + "changed"));
  const child = (await f.list()).tasks.find(t => t.id === "c");
  assert.equal(child.parentId, "p");
  assert.equal(child.rank, 3);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].match, "fresh");
  assert.equal(f.writes[0].method, "PATCH");
  assert.deepEqual(Object.keys(f.writes[0].body).sort(), ["due", "notes"]);
  await f.update({ ...next, due_time: "16:00", duration_min: 90 });
  assert.equal(f.writes.length, 1);
});

test("date-only changes preserve raw notes and retries compare only requested values", async () => {
  const notes = other + "SONSEO_DURATION_MIN=45\r\nSONSEO_TIME_KST=12:00\r\n" + memo;
  const f = fixture({ notes });
  const snapshot = { ...expected, due_time: "12:00", duration_min: 45 };
  await f.update({ ...next, expected: snapshot });
  assert.deepEqual(f.writes[0].body, { due: "2026-12-24T00:00:00.000Z" });
  assert.equal(f.row.notes, notes);
  const current = await f.update(next);
  assert.equal(current.durationMin, 45);
  assert.equal(current.dueTime, "12:00");
  assert.equal(f.writes.length, 1);
  await f.update({ due_time: "18:00", expected: { ...snapshot, due_date: next.due_date } });
  assert.equal(f.row.notes, notes.replace("12:00", "18:00"));
});

test("completed, archived, deleted and stale values never write", async () => {
  for (const f of [fixture({ status: "completed" }), fixture({}, true)]) {
    await f.update({ due_date: expected.due_date, expected }, "TASK_CHANGED");
    assert.equal(f.writes.length, 0);
  }
  const deleted = fixture({ deleted: true });
  await deleted.update(next, "TASK_NOT_FOUND");
  assert.equal(deleted.writes.length, 0);
  for (const diff of [{ due_date: "unscheduled" }, { due_time: null }, { duration_min: 5 }]) {
    const f = fixture();
    const current = await f.update({ ...next, expected: { ...expected, ...diff } }, "TASK_CHANGED");
    assert.equal(current.id, "p");
    assert.equal(current.dueTime, "14:00");
    assert.equal(f.writes.length, 0);
  }
  const conflict = fixture({}, false, true);
  await conflict.update(next, "TASK_CONFLICT");
  assert.equal(conflict.writes.length, 1);
});

test("expected requires a complete valid snapshot and scheduling-only changes", async () => {
  const f = fixture();
  for (const invalid of [null, [], {}, ...Object.keys(expected).map(k => ({ ...expected, [k]: undefined })),
    ...[{ due_date: "today" }, { due_date: "2026-02-29" }, { due_time: "24:00" },
      { duration_min: "50" }, { duration_min: 601 }].map(d => ({ ...expected, ...d }))]) {
    await f.update({ ...next, expected: invalid }, "INVALID_TASK_EXPECTED");
  }
  for (const key of ["title", "notes", "rank", "starred", "deadline"]) {
    await f.update({ ...next, [key]: null }, "INVALID_TASK_EXPECTED");
  }
  assert.equal(f.writes.length, 0);
});

test("a snapshot naming the deadline may clear it in the same write", async () => {
  const full = { ...expected, deadline: "2026-12-25" };
  const clear = { due_date: "unscheduled", due_time: null, deadline: null };
  const f = fixture({ title: "sample", notes: "SONSEO_TIME_KST=14:00\n" + memo });
  await f.update({ ...clear, expected: { ...full, deadline: "2026-12-24" } }, "TASK_CHANGED");
  await f.update({ ...clear, expected: { ...full, deadline: "2026-02-30" } }, "INVALID_TASK_EXPECTED");
  assert.equal(f.writes.length, 0);
  const task = await f.update({ ...clear, expected: full });
  assert.deepEqual([task.dueDate, task.dueTime, task.deadline], ["unscheduled", null, null]);
  assert.equal(task.notes, memo);
  assert.equal(f.writes.length, 1);
  await f.update({ ...clear, expected: full });
  assert.equal(f.writes.length, 1);
  await f.update({ due_date: full.due_date, due_time: full.due_time, deadline: full.deadline,
    expected: { ...full, ...clear } });
  assert.equal((await f.list()).tasks[0].deadline, "2026-12-25");
});

test("archiving with a snapshot refuses changed tasks and repeats safely", async () => {
  const full = { ...expected, deadline: "2026-12-25" };
  const f = fixture();
  await f.update({ expected: { ...full, due_date: "2026-12-22" } }, "TASK_CHANGED", "archive");
  await f.update({ expected: {} }, "INVALID_TASK_EXPECTED", "archive");
  await f.update({ expected: full }, "TASK_UNARCHIVED", "unarchive");
  await fixture({ status: "completed" }).update({ expected: full }, "TASK_CHANGED", "archive");
  const boxed = fixture({}, true);
  await boxed.update({ expected: full }, "TASK_ARCHIVED", "archive");
  await boxed.update({}, "INVALID_ARCHIVE_STATE", "archive");
  assert.equal(f.writes.length + boxed.writes.length, 0);
});

test("legacy preview is ignored even with duration and unguarded edits still work", async () => {
  const f = fixture();
  for (const extra of [{}, { duration_min: 50 }]) {
    const result = await f.update({ title: "new", due_date: "unscheduled", due_time: null, notes: "preview", ...extra });
    assert.equal(result.notes, memo);
    assert.equal(result.dueDate, "unscheduled");
  }
  await f.update({ duration_min: null, expected: { due_date: "unscheduled", due_time: null, duration_min: 50 } });
});

async function schedule(calendarTasks, query = "?start=2026-12-30&end=2027-01-02") {
  const res = await handleSchedule({ method: "GET", runtime: { calendarTasks }, nowFn: Date.now,
    url: new URL("https://example.invalid/api/schedule" + query) });
  return res.json();
}

test("schedule retains order and times across KST midnight, year end and all-day slices", async () => {
  const items = ["2026-12-30T22:00:00Z", "2026-12-31T15:00:00Z", "2027-01-02T17:00:00Z", undefined, "bad"]
    .map((dateTime, i) => ({ id: "e" + i, start: { dateTime: i ? "2026-12-31T14:00:00Z" : "2026-12-30T14:00:00Z" }, end: { dateTime } }));
  items.push({ id: "day", start: { date: "2026-12-31" }, end: { date: "2027-01-02" } });
  const data = await schedule(createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async () => Response.json({ items }) }));
  assert.equal(data.count, 7);
  assert.deepEqual(data.events.map(e => [e.dateKst, e.start, e.endDateKst, e.end]), [
    ["2026-12-30", "23:00", "2026-12-31", "07:00"],
    ["2026-12-31", "23:00", "2027-01-01", "00:00"],
    ["2026-12-31", "23:00", "2027-01-03", "02:00"],
    ...Array(2).fill(["2026-12-31", "23:00", null, "09:00"]),
    ["2026-12-31", "00:00", "2026-12-31", "23:59"],
    ["2027-01-01", "00:00", "2027-01-01", "23:59"]
  ]);
});

test("events marked free in Google Calendar are reported as free", async () => {
  const time = { start: { dateTime: "2026-12-31T08:10:00Z" }, end: { dateTime: "2026-12-31T19:00:00Z" } };
  const items = [{ id: "a", transparency: "transparent", ...time }, { id: "b", transparency: "opaque", ...time }, { id: "c", ...time },
    { id: "d", transparency: "transparent", start: { date: "2026-12-31" }, end: { date: "2027-01-01" } }];
  const data = await schedule(createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async () => Response.json({ items }) }));
  assert.deepEqual(data.events.map(e => e.isFree), [true, false, false, true]);
});

test("synthetic today resolves both dates, calendar failure remains degraded", async () => {
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const api = createSyntheticCalendarTasks();
  for (const query of ["", "?date=" + today]) {
    const data = await schedule(api, query);
    assert.ok(data.events.length);
    for (const e of data.events) {
      assert.equal(e.endDateKst, today);
      if (query) assert.equal(e.dateKst, e.endDateKst);
    }
  }
  const failed = await schedule({ listEventsInRange: async () => { throw new Error(); } });
  assert.equal(failed.degraded, true);
});
