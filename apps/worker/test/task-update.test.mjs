import test from "node:test";
import assert from "node:assert/strict";
import { handleTaskAction } from "../src/handlers/tasks.js";

test("task updates drop legacy notes and distinguish omitted fields from time removal", async () => {
  for (const [fields, expected] of [
    [{ title: "new" }, { title: "new" }],
    [{ due_time: null }, { dueTime: null }],
    [{ due_date: "unscheduled" }, { dueDate: "unscheduled" }]
  ]) {
    let sent;
    const response = await handleTaskAction({
      method: "POST", requestId: "test", taskActionMatch: ["", "t1", "update"],
      request: new Request("https://example.invalid/", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...fields, notes: "preview", approval_confirmed: true })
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