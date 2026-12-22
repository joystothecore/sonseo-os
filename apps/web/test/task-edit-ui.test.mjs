import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const start = src.indexOf('  $("taskEditForm")?.addEventListener("submit"');
const end = src.indexOf('  $("btnTaskEditComplete")?.addEventListener', start);
assert.ok(start >= 0 && end > start);

async function submitEdit({ originalDate = "unscheduled", originalTime = null, date = "", time = "", title = "Task" } = {}) {
  const requests = [];
  let submit;
  const elements = {
    taskEditForm: { addEventListener: (_, fn) => { submit = fn; } },
    taskEditTitleInput: { value: title },
    taskEditDateInput: { value: date },
    taskEditTimeInput: { value: time }
  };
  vm.runInNewContext(src.slice(start, end), {
    $: id => elements[id],
    state: { liveConnected: true, editingTask: { id: "t1", title: "Task", dueDate: originalDate, dueTime: originalTime } },
    getTodayKstString: () => "2026-12-23",
    apiFetch: async (url, opts) => {
      requests.push(JSON.parse(opts.body));
      return { ok: true };
    },
    loadGoogleTasks: async () => {},
    showToast: () => {}
  });
  await submit({ preventDefault() {} });
  return requests;
}

test("adding or changing time without a date sends today KST", async () => {
  for (const originalTime of [null, "09:00"]) {
    assert.deepEqual(await submitEdit({ originalTime, time: "10:00" }), [
      { due_date: "2026-12-23", due_time: "10:00", approval_confirmed: true }
    ]);
  }
});

test("unchanged or cleared time does not implicitly change the date", async () => {
  assert.deepEqual(await submitEdit({ originalTime: "09:00", time: "09:00", title: "Renamed" }), [
    { title: "Renamed", approval_confirmed: true }
  ]);
  assert.deepEqual(await submitEdit({ originalTime: "09:00" }), [
    { due_time: null, approval_confirmed: true }
  ]);
  assert.deepEqual(await submitEdit({ originalDate: "2026-12-25", date: "2026-12-25", originalTime: "09:00" }), [
    { due_time: null, approval_confirmed: true }
  ]);
  assert.deepEqual(await submitEdit(), []);
});

test("time change with an existing date preserves it; explicit date edits still work", async () => {
  assert.deepEqual(await submitEdit({ originalDate: "2026-12-25", date: "2026-12-25", time: "10:00" }), [
    { due_time: "10:00", approval_confirmed: true }
  ]);
  assert.deepEqual(await submitEdit({ originalDate: "2026-12-25", date: "2026-12-26" }), [
    { due_date: "2026-12-26", approval_confirmed: true }
  ]);
});
