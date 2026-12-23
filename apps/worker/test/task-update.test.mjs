import test from "node:test";
import assert from "node:assert/strict";
import { handleTaskAction, handleTasks } from "../src/handlers/tasks.js";

test("task updates drop legacy notes and distinguish omitted fields from time removal", async () => {
  for (const [fields, expected] of [
    [{ title: "new", due_date: "unscheduled", due_time: null, notes: "preview" },
      { title: "new", dueDate: "unscheduled", dueTime: null }],
    [{ title: "x".repeat(170), due_date: "today" }, { title: "x".repeat(170), dueDate: "today" }],
    [{ title: "new", notes: "full" }, { title: "new", notes: "full" }],
    [{ due_time: null }, { dueTime: null }],
    [{ due_date: "unscheduled" }, { dueDate: "unscheduled" }]
  ]) {
    let sent;
    const response = await handleTaskAction({
      method: "POST", requestId: "test", taskActionMatch: ["", "t1", "update"],
      request: new Request("https://example.invalid/", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...fields, approval_confirmed: true })
      }),
      runtime: { calendarTasks: { async updateTask(args) { sent = args; return { ok: true }; } } },
      safeAudit: async () => {}
    });
    assert.equal(response.status, 200);
    assert.deepEqual(sent, { taskId: "t1", approvalId: "owner_web_test", ...expected });
  }
});

test("invalid task creation keys are rejected before calling Google", async () => {
  const { handleTasks } = await import("../src/handlers/tasks.js");
  for (const key of ["bad key", "x".repeat(129), ""]) {
    const response = await handleTasks({ method: "POST", runtime: {}, request: new Request("https://example.invalid", {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ title: "sample", approval_confirmed: true })
    }) });
    assert.equal(response.status, 400);
  }
});
test("failed secondary list gives degraded board without partial rows", async () => {
  const { createLiveGoogleCalendarTasks } = await import("@sonseo/google-bridge");
  const calendarTasks = createLiveGoogleCalendarTasks({
    oauthClient: { getAccessToken: async () => "fixture" },
    fetchFn: async url => {
      if (url.includes("/users/@me/lists")) return Response.json({ items: [{ title: "2순위", id: "second" }] });
      if (url.includes("/second/")) return new Response(null, { status: 503 });
      return Response.json({ items: [{ id: "one", title: "test" }] });
    }
  });
  const res = await handleTasks({ method: "GET", runtime: { calendarTasks } });
  const data = await res.json();
  assert.equal(data.degraded, true);
  assert.ok(data.error_code);
  assert.deepEqual(data.tasks, []);
});

test("old add, update and complete plus approved actions audit codes only", async () => {
  const { createSyntheticCalendarTasks } = await import("@sonseo/google-bridge");
  const runtime = { calendarTasks: createSyntheticCalendarTasks() };
  const audit = [];
  const send = async (body, verb, id) => {
    const args = { method: "POST", runtime, requestId: "fixture", safeAudit: async (_, row) => audit.push(row),
      request: new Request("https://example.invalid/", { method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": "once" },
        body: JSON.stringify({ approval_confirmed: true, ...body }) }) };
    const res = await (verb ? handleTaskAction({ ...args, taskActionMatch: ["", id, verb] }) : handleTasks(args));
    return res.json();
  };
  const { task } = await send({ title: "hidden-title", due_date: "unscheduled", due_time: null });
  assert.equal((await send({ title: "updated" }, "update", task.id)).task.title, "updated");
  assert.equal((await send({ notes: "hidden-memo" }, "update", task.id)).task.notes, "hidden-memo");
  assert.equal((await send({}, "complete", task.id)).task_id, task.id);
  assert.equal((await send({ approval_confirmed: false }, "reopen", task.id)).ok, false);
  assert.equal((await send({}, "reopen", task.id)).ok, true);
  assert.equal(audit.length, 5);
  assert.doesNotMatch(JSON.stringify(audit), /hidden-title|hidden-memo/);
});
