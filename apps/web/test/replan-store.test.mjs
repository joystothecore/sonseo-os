import { test } from "node:test";
import assert from "node:assert/strict";
import { queue } from "../public/tasks-board.js";
import { createStore, failed, parseRecord } from "../public/replan-store.js";
import { changes } from "../public/replan-model.js";

const day = "2026-12-31",
  now = Date.parse(day + "T04:00:00Z");
const success = { ok: true, code: "TASK_UPDATED", task: { durationMin: null } };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function setup({ raw = null, results = [], delay = 0, quota = false, age = 0 } = {}) {
  const items = ["a", "b", "c"].map((id) => ({
    id,
    t: "private title",
    m: "secret note",
    d: day,
    time: "08:00",
    len: null,
    rank: 1,
    star: true,
    sub: [],
  }));
  const rows = changes({ items, day, now: 780, end: 1440, len: new Map(), events: [] }, ["a", "b"]);
  const calls = [],
    messages = [],
    aliases = new Map(),
    q = queue();
  let active = 0,
    max = 0,
    notify;
  const storage = {
    getItem: () => raw,
    setItem: (k, v) => {
      if (quota) throw Error();
      raw = v;
    },
    removeItem: () => {
      raw = null;
    },
  };
  const state = { items, initialLoaded: true, liveMode: true };
  const resolve = (id) => aliases.get(id) || id;
  const io = {
    listen: (f) => (notify = f),
    find: (id) => items.find((x) => x.id === resolve(id)),
    resolve,
    refresh() {},
    enqueue: (fn) => q.run(fn),
    read: async () => items,
    async update(id, data) {
      calls.push({ id, data });
      max = Math.max(max, ++active);
      await wait(delay);
      active--;
      const result = results.shift() || success;
      if (result.next) {
        io.find(id).id = result.next;
        aliases.set(id, result.next);
      }
      return result;
    },
  };
  const store = createStore({
    tasks: { replan: io, getState: () => state },
    storage,
    locks: { request: async (k, opts, fn) => fn({}) },
    now: () => now + age,
    say: (t) => messages.push(t),
    reset() {},
    render() {},
  });
  store.sync(state, day);
  return {
    store,
    items,
    rows,
    calls,
    messages,
    io,
    notify,
    raw: () => raw,
    max: () => max,
    start: (act = "save") => store.start(act, rows, () => {}),
  };
}
test("slow updates serialize, preview now, duplicate ignored, selective payload and reverse with new id", async () => {
  const f = setup({ delay: 2000, results: [{ ...success, next: "moved" }] });
  const job = f.start();
  f.start();
  assert.equal(f.items[0].time, "13:00");
  assert.equal(f.items[2].d, "2027-01-01");
  assert.doesNotMatch(f.raw(), /private title|secret note/);
  await job;
  assert.equal(f.max(), 1);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(Object.keys(f.calls[0].data).sort(), [
    "due_date",
    "due_time",
    "duration_min",
    "expected",
  ]);
  assert.deepEqual(Object.keys(f.calls[2].data), ["due_date", "expected"]);
  assert.equal(parseRecord(f.raw()).rows[0].id, "moved");
  await f.start("undo");
  assert.equal(f.calls[3].id, "moved");
  assert.equal(f.calls[3].data.duration_min, null);
  assert.equal(f.calls[3].data.expected.duration_min, null);
  assert.equal(f.raw(), null);
});
test("undo while in flight cancels unsent work, undo failure retries only reverse", async () => {
  const f = setup({ delay: 30, results: [success, { code: "TASK_CONFLICT" }] });
  const job = f.start();
  await wait(5);
  f.start("undo");
  assert.equal(f.items[0].time, "08:00");
  await job;
  assert.equal(f.calls.length, 2);
  assert.equal(f.store.record.undo, true);
  await f.start("retry");
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls[1], f.calls[2]);
});
test("all fail, changed and missing are never retried", async () => {
  const f = setup({
    results: ["TASK_CHANGED", "TASK_NOT_FOUND", "TASK_CONFLICT"].map((code) => ({ code })),
  });
  await f.start();
  assert.equal(failed(f.store.record).length, 3);
  await f.start("retry");
  assert.equal(f.calls.length, 4);
  assert.equal(f.calls[3].id, "c");
  assert.equal(failed(f.store.record).length, 2);
});
test("unknown result uses fresh read before undo and never resends automatically", async () => {
  const f = setup({
    results: [{ code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" }, { code: "TASK_CONFLICT" }],
  });
  await f.start();
  assert.equal(f.calls.length, 3);
  assert.equal(failed(f.store.record).length, 2);
  f.io.read = async () => [{ ...f.items[0], time: "13:00", len: null }];
  await f.start("undo");
  assert.deepEqual(
    f.calls.slice(3).map((c) => c.id),
    ["a", "c"],
  );
});
test("in-flight edit and completion supersede remaining work", async () => {
  const f = setup({ delay: 20 });
  const job = f.start();
  await wait(4);
  f.notify(["b", "c"]);
  f.items[1].time = "18:00";
  f.items.pop();
  await job;
  assert.equal(f.calls.length, 1);
  assert.equal(f.items[1].time, "18:00");
  assert.equal(f.raw(), null);
});
test("an edit made while saving neither cancels the plan nor is overwritten by a failure", async () => {
  const f = setup({ delay: 20, results: [success, { code: "TASK_CONFLICT" }] });
  const job = f.start();
  await wait(4);
  f.notify([]);
  f.items[1].time = "18:00";
  await job;
  assert.equal(f.calls.length, 3);
  assert.equal(f.items[1].time, "18:00");
  assert.equal(f.store.undo, null);
  assert.deepEqual(failed(f.store.record).map((x) => x.id), ["b"]);
});
test("quota, disconnect, outdated response and manual retry", async () => {
  const full = setup({ quota: true });
  await full.start();
  assert.equal(full.calls.length, 0);
  const offline = setup({ results: [{ code: "DISCONNECTED" }] });
  await offline.start();
  assert.equal(offline.calls.length, 1);
  const old = setup({ results: [{ ok: true, code: "TASK_UPDATED", task: {} }] });
  await old.start();
  assert.equal(old.calls.length, 1);
  assert.equal(old.store.record.rows[0].status, "unknown");
});
test("reload compares complete list without writing and expires old or malformed records", async () => {
  const f = setup({ delay: 20 }),
    job = f.start();
  const raw = f.raw();
  await job;
  const recovered = setup({ raw });
  await wait(0);
  assert.equal(recovered.calls.length, 0);
  assert.equal(failed(recovered.store.record).length, 3);
  const stale = setup({ raw, age: 43200000 });
  await wait(0);
  assert.equal(stale.raw(), null);
  assert.equal(stale.messages.length, 1);
  const bad = setup({ raw: "{}" });
  await wait(0);
  assert.equal(bad.raw(), null);
});

test("lost response retries with the original expected fields, including null", async () => {
  const f = setup({ results: [{ code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" }] });
  await f.start();
  assert.equal(failed(f.store.record).length, 1);
  await f.start("retry");
  assert.deepEqual(f.calls.slice(3), [f.calls[0]]);
  assert.equal(f.calls[3].data.expected.duration_min, null);
});

test("failed reconciliation never sends an unverified undo automatically", async () => {
  const f = setup({ results: [{ code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" }] });
  f.io.read = async () => { throw Error("offline"); };
  await f.start();
  await f.start("undo");
  assert.deepEqual(f.calls.slice(3).map(c => c.id), ["b", "c"]);
  assert.equal(f.store.record.undo, true);
  assert.equal(failed(f.store.record)[0].status, "unknown");
  await f.start("retry");
  assert.equal(f.calls.at(-1).data.due_time, "08:00");
});
