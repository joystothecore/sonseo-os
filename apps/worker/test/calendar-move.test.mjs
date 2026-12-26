import test from "node:test";
import assert from "node:assert/strict";
import { createLiveGoogleCalendarTasks, createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { handleSchedule, handleScheduleMove } from "../src/handlers/schedule.js";
import { handleDoneTasks } from "../src/handlers/tasks.js";

const oauthClient = { getAccessToken: async () => "fixture", invalidate() {} };
const at = (dateTime) => ({ dateTime, timeZone: "Asia/Seoul" });
const base = { id: "ev1", etag: '"7"', status: "confirmed", summary: "sample", organizer: { self: true } };

function fixture(fields = {}, answer = 200) {
  const row = { ...base, start: at("2026-12-24T19:00:00+09:00"), end: at("2026-12-24T20:30:00+09:00"), ...fields };
  const writes = [];
  const calendarTasks = createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async (url, init) => {
    if ((init.method || "GET") === "GET") return Response.json(url.includes("/events/") ? row : { items: [row] });
    writes.push({ url, method: init.method, body: JSON.parse(init.body), match: new Headers(init.headers).get("If-Match") });
    if (answer === "lost") throw new Error("network");
    return answer === 200 ? Response.json(row) : new Response(null, { status: answer });
  } });
  return { row, writes, calendarTasks };
}
async function move(calendarTasks, payload = {}, id = "ev1") {
  const audits = [];
  const res = await handleScheduleMove({
    method: "POST", requestId: "test", match: ["", id], runtime: { calendarTasks },
    safeAudit: async (_, entry) => audits.push(entry),
    request: new Request("https://example.invalid/", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        approval_confirmed: true, date: "2026-12-26", start: "23:30",
        expected: { date: "2026-12-24", start: "19:00" }, ...payload
      })
    })
  });
  return { status: res.status, audits, ...(await res.json()) };
}

test("moving an event keeps its length, even past midnight, and guards against a newer change", async () => {
  const { calendarTasks, writes } = fixture();
  const r = await move(calendarTasks);
  assert.equal(r.status, 200);
  assert.deepEqual(r.event, { id: "ev1", dateKst: "2026-12-26", start: "23:30", endDateKst: "2026-12-27", end: "01:00" });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, "PATCH");
  assert.equal(writes[0].match, '"7"');
  assert.match(writes[0].url, /\/events\/ev1\?sendUpdates=none$/);
  assert.deepEqual(writes[0].body, {
    start: at("2026-12-26T14:30:00.000Z"), end: at("2026-12-26T16:00:00.000Z")
  });
  assert.equal(r.audits[0].action, "EVENT_MOVE");
});

test("a move that already happened is not written twice", async () => {
  const { calendarTasks, writes } = fixture();
  const r = await move(calendarTasks, { date: "2026-12-24", start: "19:00", expected: { date: "2026-12-20", start: "10:00" } });
  assert.equal(r.code, "EVENT_MOVED");
  assert.equal(writes.length, 0);
});

test("an event changed elsewhere, or that must stay put, is never written", async () => {
  const changed = fixture();
  const r = await move(changed.calendarTasks, { expected: { date: "2026-12-24", start: "18:00" } });
  assert.equal(r.status, 409);
  assert.equal(r.code, "EVENT_CHANGED");
  assert.equal(r.event.start, "19:00");
  assert.equal(changed.writes.length, 0);
  const cases = {
    repeats: { recurringEventId: "series" },
    guests: { attendees: [{ self: true }, { email: "guest@example.invalid" }] },
    read_only: { organizer: { self: false } },
    all_day: { start: { date: "2026-12-24" }, end: { date: "2026-12-25" } }
  };
  for (const [lock, fields] of Object.entries(cases)) {
    const f = fixture(fields);
    assert.equal((await move(f.calendarTasks)).code, "EVENT_NOT_MOVABLE", lock);
    assert.equal(f.writes.length, 0);
    const list = await handleSchedule({ method: "GET", nowFn: () => 0, runtime: f, url: new URL("https://x.invalid/?start=2026-12-24&end=2026-12-24") });
    assert.equal((await list.json()).events[0].lock, lock);
  }
  const free = fixture({ attendees: [{ self: true }] });
  assert.equal((await free.calendarTasks.listEventsInRange("2026-12-24"))[0].lock, null);
});

test("a write is sent once and its outcome is told apart", async () => {
  for (const [answer, code, status] of [
    [412, "EVENT_CHANGED", 409], [403, "GOOGLE_CALENDAR_WRITE_FORBIDDEN", 403],
    [500, "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", 502], ["lost", "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", 502]
  ]) {
    const f = fixture({}, answer);
    const r = await move(f.calendarTasks);
    assert.deepEqual([r.code, r.status, f.writes.length], [code, status, 1]);
  }
});

test("bad requests stop before Google is asked", async () => {
  const none = { moveEvent: async () => assert.fail() };
  assert.equal((await move(none, { approval_confirmed: false })).code, "APPROVAL_REQUIRED");
  for (const bad of [{ date: "2026-02-30" }, { start: "24:00" }, { expected: null }, { expected: { date: "2026-12-24" } }]) {
    assert.equal((await move(none, bad)).code, "INVALID_EVENT_TIME");
  }
  for (const id of ["..", "a%2Fb", "%zz", "a b"]) assert.equal((await move(none, {}, id)).code, "INVALID_EVENT_ID");
});

test("the synthetic calendar moves events the same way", async () => {
  const api = createSyntheticCalendarTasks();
  const [first] = await api.listTodayEvents();
  const expected = { date: first.endDateKst, start: "10:00" };
  const r = await move(api, { expected }, first.id);
  assert.deepEqual([r.event.dateKst, r.event.start, r.event.endDateKst, r.event.end], ["2026-12-26", "23:30", "2026-12-27", "00:30"]);
  assert.equal((await api.listEventsInRange("2026-12-26", "2026-12-26")).length, first.endDateKst === "2026-12-26" ? 2 : 1);
});

test("an added event that runs past midnight ends the next day", async () => {
  let body;
  const api = createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async (_, init) => {
    body = JSON.parse(init.body);
    return Response.json({ id: "x" });
  } });
  await api.addApprovedEvent({ summary: "s", dateKst: "2026-12-31", start: "23:30", end: "00:30", approvalId: "a", idempotencyKey: "k" });
  assert.equal(body.end.dateTime, "2027-01-01T00:30:00+09:00");
});

test("finished tasks of a period come back without their subtasks", async () => {
  const row = (id, due, extra = {}) => ({ id, title: id, status: "completed", due: due + "T00:00:00.000Z", notes: "SONSEO_TIME_KST=14:00\nSONSEO_DURATION_MIN=30", ...extra });
  const seen = [];
  const calendarTasks = createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async (url) => {
    if (url.includes("/users/@me/lists")) return Response.json({ items: [] });
    seen.push(new URL(url).searchParams);
    return Response.json({ items: [row("a", "2026-12-21"), row("b", "2026-12-28"), row("c", "2026-12-22", { parent: "a" }), row("d", "2026-12-22", { status: "needsAction" })] });
  } });
  const get = async (query) => (await handleDoneTasks({ method: "GET", url: new URL("https://x.invalid/?" + query), runtime: { calendarTasks } })).json();
  const data = await get("from=2026-12-21&to=2026-12-27");
  assert.deepEqual(data.tasks.map((t) => [t.id, t.dueTime, t.durationMin]), [["a", "14:00", 30]]);
  assert.equal(seen[0].get("showHidden"), "true");
  assert.equal(seen[0].get("dueMin"), "2026-12-20T00:00:00.000Z");
  assert.equal((await get("from=2026-12-21&to=2027-12-27")).code, "INVALID_DATE_RANGE");
  assert.equal((await get("from=2026-12-21")).code, "INVALID_DATE_RANGE");
});

test("events carry their Google colour, and anything unexpected counts as none", async () => {
  const at = (dateTime) => ({ dateTime });
  const items = ["11", undefined, "12", "red"].map((colorId, i) => ({
    id: "c" + i, status: "confirmed", summary: "s", colorId, start: at("2026-12-24T10:00:00+09:00"), end: at("2026-12-24T11:00:00+09:00")
  }));
  items.push({ id: "day", status: "confirmed", summary: "s", colorId: "4", start: { date: "2026-12-24" }, end: { date: "2026-12-25" } });
  const api = createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async () => Response.json({ items }) });
  const read = await api.listEventsInRange("2026-12-24", "2026-12-24");
  assert.deepEqual(Object.fromEntries(read.map((e) => [e.eventId || e.id, e.colorId])), { c0: "11", c1: null, c2: null, c3: null, day: "4" });
});
