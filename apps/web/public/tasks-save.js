// Saving: one change after another, what each change sends, and what to say when it fails.
import { patch } from "./tasks-model.js";

export const valid = (d) =>
  d?.ok && !d.degraded && Array.isArray(d.tasks) && Array.isArray(d.archived);

export function message(code) {
  return (
    {
      TASK_CONFLICT: "다른 곳에서 바뀌어서 다시 불러왔어요.",
      TASK_SAVED_NOT_MOVED: "내용은 저장됐지만 순위는 바꾸지 못했어요.",
      TASK_SUBTASKS_DETACHED: "하위 할 일이 떨어졌을 수 있어요.",
      PROVIDER_WRITE_UNCERTAIN_NO_RETRY:
        "저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.",
      TASK_DEADLINE_NOT_SAVED: "마감일이 저장되지 않았어요.",
    }[code] || "저장하지 못했어요. 다시 확인해 주세요."
  );
}

export function attempt(last, data) {
  const signature = JSON.stringify(data);
  return last?.signature === signature
    ? last
    : { signature, key: crypto.randomUUID() };
}

export function queue() {
  let tail = Promise.resolve(),
    pending = 0,
    version = 0;
  return {
    stamp: () => version,
    current: (v) => !pending && v === version,
    busy: () => pending > 0,
    run(fn) {
      pending++;
      version++;
      const result = tail.then(fn).finally(() => pending--);
      tail = result.catch(() => {});
      return result;
    },
  };
}

export async function reopen(state, send) {
  for (const id of state.done) {
    const r = await send(id, "reopen");
    if (!r.ok) state.failed.push(r);
  }
}

export async function push(ids, state, send) {
  state.done = [];
  state.failed = [];
  for (const id of ids) {
    if (state.undo) break;
    const r = await send(id, "complete");
    const done = r.completed_ids || [];
    state.done.push(
      ...done.filter((k) => k === id),
      ...done.filter((k) => k !== id),
    );
    if (!r.ok) state.failed.push(r);
  }
  if (state.undo) await reopen(state, send);
  state.finished = true;
}

export async function save(old, x, send, onCreated = () => {}) {
  const update = patch(old, x);
  for (const s of x.sub)
    if (!s.id && s.key) s.id = old?.sub.find((z) => z.key === s.key)?.id;
  let id = x.id;
  async function write(key, verb, data, token) {
    const r = await send(key, verb, data, token);
    if (!r.ok) throw r;
    return r.task?.id || key;
  }
  async function addSub(s, parentId) {
    s.id = await write(null, "create", { parent_id: parentId, title: s.t, rank: s.rank }, s.key);
    if (!s.id) throw { code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    s.parentId = parentId;
    s.sub = [];
  }
  if (!old) {
    const created = await write(null, "create", update, x.key);
    if (!created) throw { code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    // From here on the task exists, also when a subtask below fails.
    onCreated(created);
    // Google puts each new subtask first, so the last one goes in first.
    for (const s of [...(x.sub || [])].reverse()) await addSub(s, created);
    return created;
  }
  if (Object.keys(update).length) id = await write(id, "update", update);
  const order = [];
  for (const s of old.sub) {
    if (!x.sub.some((z) => z.id === s.id)) await write(s.id, "delete");
    else order.push(s.id);
  }
  for (const s of x.sub.filter((s) => s.id)) {
    const prev = old.sub.find((z) => z.id === s.id);
    if (!prev) throw { code: "TASK_CONFLICT" };
    const fields = {};
    for (const k of ["t", "rank"])
      if (s[k] !== prev[k]) fields[k === "t" ? "title" : k] = s[k];
    if (Object.keys(fields).length) await write(s.id, "update", fields);
  }
  for (const s of x.sub.filter((s) => !s.id)) await addSub(s, id);
  for (const [i, s] of x.sub.entries()) {
    if (order[i] === s.id) continue;
    await write(s.id, "reorder", { previous_id: x.sub[i - 1]?.id || null });
    if (order.includes(s.id)) order.splice(order.indexOf(s.id), 1);
    order.splice(i, 0, s.id);
  }
  return id;
}
