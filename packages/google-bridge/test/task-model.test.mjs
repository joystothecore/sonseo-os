import test from "node:test";
import assert from "node:assert/strict";
import { createLiveGoogleCalendarTasks } from "../src/live-google.js";
import { createSyntheticCalendarTasks } from "../src/synthetic-workspace.js";

const approvalId = "test";
const approved = { approvalId };
const raw = "📝  \r\n\r\n" + "내용".repeat(200) + "\nSONSEO_PRIORITY=9\ninline SONSEO_TIME_KST=12:34";
function fixture() {
  const task = { id: "a", title: "old", etag: "v1", notes: raw };
  const rows = { "@default": [task] };
  const lists = [], writes = [], failures = {};
  const ws = createLiveGoogleCalendarTasks({ oauthClient: { getAccessToken: async () => "fake" },
    fetchFn: async (url, init) => {
      const u = new URL(url), q = u.searchParams;
      const [, list, id, move] = u.pathname.match(/\/lists\/([^/]+)\/tasks(?:\/([^/]+))?(\/move)?/) || [];
      const key = decodeURIComponent(list);
      const body = init.body && JSON.parse(init.body);
      if (init.method === "GET") {
        if (!list) return Response.json(q.has("pageToken") ? { items: lists } : { nextPageToken: "lists2" });
        if (failures[key]) return new Response(null, { status: 503 });
        const items = rows[key];
        if (id) return Response.json(items.find(t => t.id === id));
        return Response.json(q.has("pageToken") ? { items: items.slice(100), nextPageToken: failures.loop } :
          { items: items.slice(0, 100), nextPageToken: failures.loop || (items.length > 100 ? "more" : undefined) });
      }
      writes.push({ id, body, method: init.method, move, headers: init.headers });
      if (!list) {
        const created = { id: "l" + lists.length, title: body.title };
        lists.push(created);
        rows[created.id] = [];
        return Response.json(created);
      }
      if (failures[move ? "move" : id]) return new Response(null, { status: failures[move ? "move" : id] });
      const item = rows[key].find(t => t.id === id);
      if (move) {
        rows[key].splice(rows[key].indexOf(item), 1);
        item.id += "m";
        rows[q.get("destinationTasklist")].push(item);
        return Response.json(item);
      }
      if (id) {
        if (init.headers["If-Match"] && init.headers["If-Match"] !== item.etag) return new Response(null, { status: 412 });
        if (init.method === "DELETE") {
          rows[key].splice(rows[key].indexOf(item), 1);
          return new Response(null, { status: 204 });
        }
        if (item.parent && body.status === "completed") task.etag = "v2";
        const next = { ...body };
        if (init.method === "PUT") {
          for (const key of ["notes", "due", "title", "status"]) if (!(key in next)) delete item[key];
          if (failures.ignoreDeadline) delete next.deadline;
          if (next.deadline && !Object.keys(next.deadline).length) {
            delete item.deadline;
            delete next.deadline;
          }
        } else if (next.deadline && !Object.keys(next.deadline).length) {
          delete next.deadline;
        }
        return Response.json(Object.assign(item, next));
      }
      const created = { ...body, id: "created", etag: "v1", parent: q.get("parent") };
      if (failures.omitDeadline) delete created.deadline;
      rows[key].push(created);
      return Response.json(created);
    } });
  return { ws, task, rows, lists, writes, failures, edit: patch => ws.updateTask({ ...approved, taskId: "a", ...patch }) };
}

test("all pages, no writes on read, deadlines and intact full notes", async () => {
  const { ws, rows, writes, task, failures, lists } = fixture();
  task.deadline = { date: { year: 0, month: 1, day: 2 } };
  rows["@default"].push(...Array.from({ length: 100 }, (_, i) => ({ id: String(i), title: "sample" })));
  lists.push({ id: "rank", title: "1순위" });
  rows.rank = [{ id: "last", title: "★ " + "a".repeat(200) }];
  const all = await ws.listOpenTasks();
  assert.equal(all.length, 102);
  assert.equal(all.find(t => t.id === "a").notes, raw);
  assert.equal(all.find(t => t.id === "a").deadline, null);
  task.deadline = { date: { year: 2027, month: 2, day: 29 } };
  assert.equal((await ws.listOpenTasks()).find(t => t.id === "a").deadline, null);
  assert.equal(all[0].title.length, 200);
  assert.equal(all[0].priority, "high");
  assert.equal(writes.length, 0);
  failures.loop = "repeat";
  await assert.rejects(ws.listOpenTasks());
});

test("independent edits preserve notes, If-Match, date and length validation", async () => {
  const { edit, task, writes } = fixture();
  for (const patch of [{ title: "new" }, { dueDate: "2027-01-01" }, { starred: true },
    { deadline: "2028-02-29" }, { deadline: null }, { rank: 1 }]) {
    assert.equal((await edit(patch)).ok, true);
    assert.equal(task.notes, raw);
  }
  assert.equal(task.deadline, undefined);
  assert.equal(task.title, "★ new");
  assert.equal(writes[0].headers["If-Match"], "v1");
  assert.equal(writes.filter(w => w.body?.title === "1순위").length, 1);
  const other = fixture();
  assert.equal((await other.edit({ deadline: "2027-02-29" })).ok, false);
  assert.equal((await other.edit({ title: "x".repeat(161) })).code, "TASK_TITLE_TOO_LONG");
  assert.equal((await other.edit({ notes: "x".repeat(8193) })).code, "TASK_NOTES_TOO_LONG");
});

test("metadata survives memo replacement and clearing", async () => {
  const { task, edit } = fixture();
  const lines = ["SONSEO OS approved write (test)", "SONSEO OS updated (test)", "SONSEO_CREATE_KEY=" + "a".repeat(64),
    "SONSEO_TIME_KST=12:30", "SONSEO_PRIORITY=2", "SONSEO_ARCHIVED_FROM=3", "SONSEO_CREATED=2026-01-01T00:00:00.000Z"];
  task.notes = lines.join("\n") + "\ntext";
  for (const notes of [raw, ""]) {
    assert.equal((await edit({ notes })).task.notes, notes);
    for (const line of lines) assert.ok(task.notes.split("\n").includes(line));
  }
});

test("replay after move, archive and restore rank", async () => {
  const { ws, rows } = fixture();
  const add = () => ws.addApprovedTask({ ...approved, title: "new", notes: raw, idempotencyKey: "same" });
  const created = await add();
  assert.equal(created.task.notes, raw);
  const moved = await ws.updateTask({ ...approved, taskId: created.task.id, rank: 2 });
  assert.equal((await add()).task.id, moved.task.id);
  assert.equal(rows.l0.length, 1);
  const archived = await ws.archiveTask({ ...approved, taskId: moved.task.id });
  assert.equal((await ws.listOpenTasks()).length, 1);
  assert.equal((await ws.listTaskBoard()).archived.length, 1);
  const restored = await ws.unarchiveTask({ ...approved, taskId: archived.task.id });
  assert.equal(restored.task.rank, 2);
  assert.equal(restored.task.notes, raw);
});

test("child rank, conflict, partial move, completion and detached children", async () => {
  const { ws, edit, rows, failures, writes } = fixture();
  failures.a = 412;
  assert.equal((await edit({ title: "changed" })).code, "TASK_CONFLICT");
  delete failures.a;
  failures.move = 503;
  assert.equal((await edit({ title: "saved", rank: 3 })).code, "TASK_SAVED_NOT_MOVED");
  delete failures.move;
  rows["@default"].push(...["b", "c"].map(id => ({ id, parent: "a", etag: "v1", title: id })));
  const n = writes.length;
  assert.equal((await ws.updateTask({ ...approved, taskId: "b", rank: 2 })).task.rank, 2);
  assert.equal(writes.length, n + 1);
  failures.c = 503;
  const partial = await ws.completeTask({ ...approved, taskId: "a" });
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.completed_ids, ["b"]);
  assert.equal((await edit({ rank: 3 })).code, "TASK_SUBTASKS_DETACHED");
});

test("synthetic children follow archive, reorder, complete, reopen, delete", async () => {
  const ws = createSyntheticCalendarTasks();
  const parent = "tsk_syn_001";
  const child = (await ws.addApprovedTask({ ...approved, title: "child", parentId: parent, rank: 3, idempotencyKey: "child" })).task;
  const input = { ...approved, taskId: child.id };
  assert.equal(child.parentId, parent);
  assert.equal((await ws.archiveTask(input)).ok, false);
  assert.equal((await ws.reorderTask({ ...input, previousId: null })).ok, true);
  const root = { ...approved, taskId: parent };
  assert.equal((await ws.deleteTask(root)).code, "TASK_DELETE_FORBIDDEN");
  assert.equal((await ws.archiveTask(root)).ok, true);
  assert.equal((await ws.listTaskBoard()).archived.length, 2);
  assert.equal((await ws.unarchiveTask(root)).ok, true);
  assert.deepEqual((await ws.completeTask(root)).completed_ids, [child.id, parent]);
  assert.equal((await ws.reopenTask(input)).ok, true);
  assert.equal((await ws.deleteTask(input)).ok, true);
});

test("uncertain list creation is reconciled once, failed scans prevent inserts", async () => {
  let created = 0, posted = 0, fail = false;
  const ws = createLiveGoogleCalendarTasks({
    oauthClient: { getAccessToken: async () => "fixture" },
    fetchFn: async (url, init) => {
      if (url.includes("/users/@me/lists")) {
        if (init.method === "POST") {
          created++;
          throw Error("response lost");
        }
        return Response.json({ items: created ? [{ id: "rank", title: "2순위" }] : [] });
      }
      if (init.method === "POST") {
        posted++;
        return Response.json({ id: "new", ...JSON.parse(init.body) });
      }
      return fail && url.includes("/rank/") ? new Response(null, { status: 503 }) : Response.json({});
    }
  });
  const add = key => ws.addApprovedTask({ ...approved, title: "sample", rank: 2, idempotencyKey: key });
  assert.equal((await add("one")).ok, true);
  fail = true;
  assert.equal((await add("two")).ok, false);
  assert.equal(created, 1);
  assert.equal(posted, 1);
});

test("deadline rejection does not move and original long titles survive unrelated edits", async () => {
  const { edit, failures, task, writes } = fixture();
  task.title = "x".repeat(200);
  assert.equal((await edit({ starred: true })).task.title.length, 200);
  failures.a = 400;
  assert.equal((await edit({ deadline: "2027-03-01", rank: 1 })).code, "TASK_DEADLINE_REJECTED_NOT_SAVED");
  assert.ok(!writes.some(w => w.move));
});

test("failed unarchive preserves original rank for retry and cleanup uses moved id", async () => {
  const { ws, edit, failures, task, writes } = fixture();
  const ranked = await edit({ rank: 1 });
  const archived = await ws.archiveTask({ ...approved, taskId: ranked.task.id });
  const input = { ...approved, taskId: archived.task.id };
  const before = task.notes;
  failures.move = 503;
  assert.equal((await ws.unarchiveTask(input)).ok, false);
  assert.equal(task.notes, before);
  delete failures.move;
  const restored = await ws.unarchiveTask(input);
  assert.equal(restored.task.rank, 1);
  assert.equal(task.notes, raw);
  assert.equal(writes.at(-1).id, restored.task.id);
  assert.equal(writes.at(-1).headers["If-Match"], "v1");
});

test("cleanup failure after move is success and later archive replaces stale rank", async () => {
  const { ws, edit, failures, task } = fixture();
  await edit({ rank: 1 });
  await ws.archiveTask({ ...approved, taskId: task.id });
  failures[task.id + "m"] = 503;
  const restored = await ws.unarchiveTask({ ...approved, taskId: task.id });
  assert.equal(restored.ok, true);
  assert.match(task.notes, /SONSEO_ARCHIVED_FROM=1/);
  await ws.updateTask({ ...approved, taskId: task.id, rank: 2 });
  assert.equal((await ws.listOpenTasks())[0].rank, 2);
  await ws.archiveTask({ ...approved, taskId: task.id });
  assert.match(task.notes, /SONSEO_ARCHIVED_FROM=2/);
});

test("insert reports missing provider deadline without failing creation", async () => {
  const { ws, failures } = fixture();
  failures.omitDeadline = true;
  const result = await ws.addApprovedTask({ ...approved, title: "sample", deadline: "2027-01-01", idempotencyKey: "new" });
  assert.equal(result.ok, true);
  assert.equal(result.task.deadline, null);
  assert.equal(result.warning, "TASK_DEADLINE_NOT_SAVED");
});

test("status changes tolerate a changed parent etag and missing child etag", async () => {
  const { rows, ws, writes } = fixture();
  rows["@default"].push({ id: "b", parent: "a", title: "child" });
  assert.deepEqual((await ws.completeTask({ ...approved, taskId: "a" })).completed_ids, ["b", "a"]);
  assert.equal((await ws.reopenTask({ ...approved, taskId: "b" })).ok, true);
  assert.ok(writes.every(w => !w.headers["If-Match"] && Object.keys(w.body).join() === "status"));
});

test("unchanged long title is omitted from date patch", async () => {
  const { task, edit, writes } = fixture();
  const title = "x".repeat(170);
  task.title = "★  " + title;
  assert.equal((await edit({ title, dueDate: "2027-01-01" })).ok, true);
  assert.deepEqual(writes[0].body, { due: "2027-01-01T00:00:00.000Z" });
  assert.equal(task.title, "★  " + title);
  assert.equal((await edit({ title: title + "x" })).code, "TASK_TITLE_TOO_LONG");
});

const originalDeadline = { date: { year: 2027, month: 1, day: 2 } };

test("deadline PUT preserves the whole task and clears only requested fields", async () => {
  const { edit, task, writes } = fixture();
  Object.assign(task, { title: "★ sample", notes: "SONSEO_TIME_KST=12:00\r\n" + raw,
    status: "needsAction", due: "2027-01-01T00:00:00.000Z", deadline: originalDeadline });
  const { deadline: old, ...original } = task;
  for (const deadline of ["2028-02-29", null]) {
    const result = await edit({ deadline });
    assert.equal(result.ok, true);
    assert.equal(result.task.deadline, deadline);
    assert.equal(result.task.starred, true);
    const { deadline: stored, ...remaining } = task;
    assert.deepEqual(remaining, original);
    assert.equal(writes.at(-1).method, "PUT");
    assert.equal(writes.at(-1).headers["If-Match"], "v1");
  }
  assert.deepEqual(writes.at(-1).body.deadline, {});
  task.deadline = old;
  assert.equal((await edit({ deadline: null, dueDate: null })).ok, true);
  assert.ok(!("due" in writes.at(-1).body));
  assert.equal(task.due, undefined);
  assert.equal(task.deadline, undefined);
});

test("absent deadline clear is a no-op; unrelated changes stay PATCH", async () => {
  const { edit, writes } = fixture();
  assert.equal((await edit({ deadline: null })).ok, true);
  assert.equal(writes.length, 0);
  await edit({ deadline: null, title: "new" });
  await edit({ starred: true });
  assert.deepEqual(writes.map(w => w.method), ["PATCH", "PATCH"]);
  assert.deepEqual(writes[0].body, { title: "new" });
});

test("deadline save precedes rank move; conflict never moves or retries", async () => {
  const { edit, task, writes, failures } = fixture();
  const input = { deadline: "2027-01-02", rank: 1 };
  delete task.etag;
  assert.equal((await edit(input)).code, "TASK_CONFLICT");
  assert.equal(writes.length, 0);
  task.etag = "v1";
  const before = structuredClone(task);
  failures.a = 412;
  assert.equal((await edit(input)).code, "TASK_CONFLICT");
  assert.deepEqual(task, before);
  assert.equal(writes.length, 1);
  delete failures.a;
  assert.equal((await edit(input)).task.rank, 1);
  assert.equal(writes[1].method, "PUT");
  assert.equal(writes.at(-1).move, "/move");
  assert.deepEqual(task.deadline, originalDeadline);
});

test("unconfirmed deadline change and clear never report success or move", async () => {
  const { edit, task, writes, failures } = fixture();
  task.deadline = originalDeadline;
  failures.ignoreDeadline = true;
  for (const deadline of ["2027-02-03", null]) {
    const result = await edit({ deadline, rank: 1 });
    assert.equal(result.code, "PROVIDER_WRITE_UNCERTAIN_NO_RETRY");
    assert.equal(result.ok, false);
  }
  assert.equal(writes.length, 2);
});

test("a whole task is deleted only when asked for as it was seen, subtasks first", async () => {
  const { ws, task, rows, writes, failures } = fixture();
  Object.assign(task, { due: "2026-12-24T00:00:00.000Z", notes: "" });
  rows["@default"].push({ id: "s1", title: "sub", parent: "a", etag: "c1" }, { id: "s2", title: "sub", parent: "a", etag: "c2" });
  const expected = { dueDate: "2026-12-24", dueTime: null, durationMin: null, deadline: null };
  const remove = patch => ws.deleteTask({ ...approved, taskId: "a", whole: true, expected, ...patch });

  assert.equal((await ws.deleteTask({ taskId: "a", whole: true, expected })).code, "APPROVAL_REQUIRED");
  assert.equal((await remove({ whole: undefined })).code, "TASK_DELETE_FORBIDDEN");
  assert.equal((await remove({ expected: undefined })).code, "TASK_DELETE_FORBIDDEN");
  assert.equal((await remove({ expected: { ...expected, dueDate: "2026-12-25" } })).code, "TASK_CHANGED");
  task.status = "completed";
  assert.equal((await remove()).code, "TASK_CHANGED");
  delete task.status;
  assert.equal(writes.length, 0);

  // A subtask that could not be deleted stops the rest, once.
  failures.s2 = 503;
  assert.equal((await remove()).code, "PROVIDER_WRITE_UNCERTAIN_NO_RETRY");
  assert.deepEqual(writes.map(w => w.method + w.id), ["DELETEs1", "DELETEs2"]);
  delete failures.s2;
  assert.equal((await remove()).code, "TASK_DELETED");
  assert.deepEqual(writes.slice(2).map(w => w.id), ["s2", "a"]);
  assert.equal(rows["@default"].length, 0);
});

test("known lists are read together with the list of lists, and a changed list is read again", async () => {
  const oauthClient = { getAccessToken: async () => "fake" };
  let lists = [{ id: "one", title: "1순위" }];
  const rows = { "@default": [{ id: "a", title: "가" }], one: [{ id: "b", title: "나" }], two: [{ id: "c", title: "다" }] };
  let running = 0, log = [], broken = "";
  // Each worker request makes its own adapter; the sign-in client is what they share.
  const board = () => createLiveGoogleCalendarTasks({ oauthClient, fetchFn: async (url) => {
    const list = decodeURIComponent(new URL(url).pathname.match(/\/lists\/([^/]+)\/tasks/)?.[1] ?? "");
    log.push([list || "lists", running++]);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    if (broken && list === broken) return new Response(null, { status: 404 });
    return Response.json({ items: list ? rows[list] : lists });
  } }).listTaskBoard();
  const ids = async () => (await board()).tasks.map((t) => t.id).sort();

  assert.deepEqual(await ids(), ["a", "b"]);
  assert.equal(log[0][0], "lists");
  assert.equal(log[1][1], 0, "the first time it has to wait for the names");

  log = [];
  assert.deepEqual(await ids(), ["a", "b"]);
  assert.equal(log.length, 3);
  assert.deepEqual(log.map(([, n]) => n), [0, 1, 2], "all three at the same time");

  // The list was removed and made again under the same name.
  lists = [{ id: "two", title: "1순위" }];
  broken = "one";
  assert.deepEqual(await ids(), ["a", "c"]);

  // A list that cannot be read still fails the whole answer.
  broken = "two";
  await assert.rejects(board(), { taskCode: "GOOGLE_TASKS_READ_FAILED" });
});
