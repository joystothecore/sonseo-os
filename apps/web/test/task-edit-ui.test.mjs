import test from "node:test";
import assert from "node:assert/strict";
import {
  group,
  sorts,
  tree,
  patch,
  slots,
  selected,
  iso,
  split,
  day,
} from "../public/tasks-model.js";
import {
  queue,
  push,
  save,
  message,
  esc,
  attempt,
  valid,
} from "../public/tasks-board.js";
const today = "2026-12-23";
const parent = {
  id: "p",
  d: today,
  t: "x".repeat(170),
  time: "",
  m: "",
  dl: "",
  rank: 0,
  star: false,
  sub: [],
};
test("views, midnight KST, due and deadline", () => {
  const a = [
    parent,
    { d: "2026-12-24" },
    {},
    { d: "2026-12-22" },
    { dl: today },
  ];
  assert.deepEqual(
    a.map((x) => group(x, today)),
    [0, 1, 2, 3, 0],
  );
  assert.equal(group(parent, iso(0, new Date(today + "T15:00Z"))), 3);
  assert.equal(
    selected(
      a.map((x, i) => ({ ...x, id: i, sub: [] })),
      4,
      [0, 1, 2, 3, 4],
      today,
    ).length,
    5,
  );
  assert.equal(split(a, day).length, 4);
});
test("sort, star, creation fallback", () => {
  const a = [
    { rank: 1, time: "15", updatedAt: "2024" },
    { rank: 1, time: "15", star: true, createdAt: "2022" },
    { rank: 2, time: "14", createdAt: "2023" },
  ];
  assert.deepEqual(
    sorts.map((f) => [...a].sort(f)[0]),
    [a[1], a[2], a[2]],
  );
  assert.equal([...a].sort(sorts[2])[2], a[0]);
});
test("orphans and positions", () => {
  const a = tree([
    { id: "p" },
    { id: "o", parentId: "gone" },
    { id: "z", parentId: "p", position: "20" },
    { id: "a", parentId: "p", position: "11" },
  ]);
  assert.equal(a.length, 2);
  assert.equal(a[0].sub[0].id, "a");
});
test("minimal patch and KST implicit date", () => {
  assert.deepEqual(
    patch({ ...parent, dl: today, time: "12:00" }, { ...parent, m: "n" }),
    { deadline: null, due_time: null, notes: "n", notes_changed: true },
  );
  assert.deepEqual(
    patch({ ...parent, d: "" }, { ...parent, d: "", time: "13:00" }, today),
    { due_date: today, due_time: "13:00" },
  );
  assert.deepEqual(patch(parent, { ...parent }), {});
  assert.deepEqual(patch({ ...parent, len: null }, { ...parent, len: 90 }), { duration_min: 90 });
  assert.deepEqual(patch({ ...parent, len: 90 }, { ...parent, len: null }), { duration_min: null });
});
test("schedule", () => {
  assert.deepEqual(slots(null, [], today), []);
  assert.deepEqual(
    slots(
      [
        { start: "15:30", end: "17:00" },
        { isAllDay: true, start: "00:00", end: "23:59" },
      ],
      [{ d: today, time: "18:00" }],
      today,
      new Date(today + "T05:01Z"),
    ),
    ["17:00", "19:00", "21:00"],
  );
});
test("escape and retry", () => {
  assert.ok(!esc("<img onerror>").includes("<"));
  const x = attempt(null, parent);
  assert.equal(attempt(x, parent).key, x.key);
  assert.notEqual(attempt(x, { ...parent, t: "y" }).key, x.key);
});
test("current selection, partial completion and undo during flight", async () => {
  const items = [
    { ...parent, sub: [{ id: "c" }] },
    { id: "q", sub: [] },
  ];
  assert.deepEqual(selected(items, 0, ["c", "p", "q"], today), ["p"]);
  const calls = [],
    state = {};
  await push(["p", "q"], state, async (id, v) => {
    calls.push([id, v]);
    state.undo = true;
    return { ok: true, completed_ids: ["c", "p"] };
  });
  assert.deepEqual(calls, [
    ["p", "complete"],
    ["p", "reopen"],
    ["c", "reopen"],
  ]);
  const s = {};
  await push(["p", "q"], s, async (id) => ({
    ok: id === "p",
    completed_ids: id === "p" ? ["p"] : [],
  }));
  assert.deepEqual(s.done, ["p"]);
  assert.equal(s.failed.length, 1);
});
test("serial and stale read", async () => {
  const q = queue(),
    log = [],
    stamp = q.stamp();
  await Promise.all([
    q.run(async () => {
      log.push(1);
      await Promise.resolve();
      log.push(2);
    }),
    q.run(() => log.push(3)),
  ]);
  assert.deepEqual(log, [1, 2, 3]);
  assert.ok(!q.current(stamp));
});
test("failure notices and read guard", () => {
  for (const code of [
    "TASK_CONFLICT",
    "TASK_SAVED_NOT_MOVED",
    "PROVIDER_WRITE_UNCERTAIN_NO_RETRY",
    "TASK_SUBTASKS_DETACHED",
  ])
    assert.match(message(code), /[가-힣]/);
  assert.ok(!valid({ ok: true, tasks: [] }));
  assert.ok(!valid({ ok: true, tasks: [], archived: [], degraded: true }));
});
test("parent, delete, rank, create and move in order", async () => {
  const calls = [],
    a = { id: "a", rank: 0, t: "a" };
  await save(
    { ...parent, sub: [a, { id: "b" }] },
    {
      ...parent,
      t: "y",
      sub: [
        { t: "new", rank: 0 },
        { ...a, rank: 1 },
      ],
    },
    async (id, v, data) => {
      calls.push([id, v, data]);
      return { ok: true, task: { id: id || "n" } };
    },
  );
  assert.deepEqual(
    calls.map((x) => x[1]),
    ["update", "delete", "update", "create", "reorder"],
  );
  assert.equal(calls.at(-1)[0], "n");
});
test("re-edit inherits id for newly created subtask with matching key", async () => {
  const calls = [];
  await save(
    { ...parent, sub: [{ id: "c", key: "k", t: "a", rank: 0 }] },
    { ...parent, m: "note", sub: [{ key: "k", t: "a", rank: 0 }] },
    async (id, v, data) => {
      calls.push([id, v, data]);
      return { ok: true, task: { id } };
    },
  );
  assert.deepEqual(
    calls.map((x) => [x[0], x[1]]),
    [["p", "update"]],
  );
});
test("a new task takes its subtasks along, and stays when one of them fails", async () => {
  const fresh = () => ({ t: "p", key: "kp", rank: 0, star: false, d: "", time: "", dl: "", m: "", len: null, sub: ["a", "b", "c"].map((t) => ({ t, rank: 0, key: "k" + t })) });
  const run = async (x, fail) => {
    const calls = [], made = [];
    const result = await save(null, x, async (id, verb, data, key) => {
      calls.push([verb, data.title, data.parent_id, key]);
      return data.title === fail ? { ok: false, code: "TASK_CONFLICT" } : { ok: true, task: { id: "id-" + data.title } };
    }, (id) => made.push(id)).catch((e) => e.code);
    return { calls, made, result };
  };
  const x = fresh();
  const all = await run(x);
  // Google puts a new subtask above its siblings.
  assert.deepEqual(all.calls, [["create", "p", undefined, "kp"], ["create", "c", "id-p", "kc"], ["create", "b", "id-p", "kb"], ["create", "a", "id-p", "ka"]]);
  assert.deepEqual([all.result, all.made, x.sub.map((s) => s.id)], ["id-p", ["id-p"], ["id-a", "id-b", "id-c"]]);
  const y = fresh();
  const part = await run(y, "b");
  assert.deepEqual([part.result, part.made, y.sub.map((s) => s.id)], ["TASK_CONFLICT", ["id-p"], [undefined, undefined, "id-c"]]);
  const z = fresh();
  assert.deepEqual((await run(z, "p")).made, []);
});
