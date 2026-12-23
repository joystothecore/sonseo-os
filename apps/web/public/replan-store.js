import { values } from "./replan-model.js";
import { todayKst } from "./now-model.js";

export const outdated = "앱 업데이트가 덜 끝났어요. 잠시 뒤 다시 열어 주세요";
export const failed = (r) => r.rows.filter((x) => !["done", "skip"].includes(x.status));
export const retryable = (x) => ["pending", "unknown"].includes(x.status);
const same = (a, b) =>
  a.due_date === b.due_date && a.due_time === b.due_time && a.duration_min === b.duration_min;
const validDate = (d) =>
  typeof d === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().startsWith(d);
const valid = (v) =>
  v &&
  (v.due_date === "unscheduled" || validDate(v.due_date)) &&
  (v.due_time === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v.due_time)) &&
  (v.duration_min === null ||
    (Number.isInteger(v.duration_min) && v.duration_min >= 5 && v.duration_min <= 600));
export function parseRecord(raw) {
  try {
    const r = JSON.parse(raw);
    if (
      r.version === 1 &&
      typeof r.token === "string" &&
      validDate(r.day) &&
      Number.isFinite(r.created) &&
      typeof r.undo === "boolean" &&
      Array.isArray(r.rows) &&
      r.rows.length &&
      r.rows.every(
        (x) =>
          typeof x.id === "string" &&
          /^[A-Za-z0-9._-]{1,128}$/.test(x.id) &&
          valid(x.before) &&
          valid(x.after) &&
          typeof x.send === "boolean" &&
          ["done", "skip", "pending", "unknown", "changed", "missing"].includes(x.status),
      )
    )
      return r;
  } catch {}
  return null;
}
export function compare(x, item) {
  if (!item) return "missing";
  if (item.arc || item.parentId || item.len === undefined) return "changed";
  const v = values(item);
  return same(v, x.after) ? "done" : same(v, x.before) ? "pending" : "changed";
}
export function payload(x) {
  const fields = ({ due_date, due_time, duration_min }) => ({ due_date, due_time, duration_min });
  return { ...(x.send ? { due_date: x.after.due_date } : fields(x.after)), expected: fields(x.before) };
}
function apply(item, v) {
  if (item)
    Object.assign(item, {
      d: v.due_date === "unscheduled" ? "" : v.due_date,
      time: v.due_time || "",
      len: v.duration_min,
    });
}

// One Web Lock spans the existing task queue job. A closed tab releases it.
export function createStore({ tasks, storage, locks, now, say, reset, render }) {
  const io = tasks.replan;
  let key,
    record,
    busy = false,
    reversing = false,
    seen,
    checking = false;
  const names = new WeakMap();
  const name = (x) => io.find(x.id)?.t || names.get(x) || "할 일";
  const read = () => storage?.getItem(key) ?? null;
  function persist(next) {
    if (!storage || read() !== seen) throw Error("storage");
    const raw = next ? JSON.stringify(next) : null;
    if (raw) storage.setItem(key, raw);
    else storage.removeItem(key);
    seen = raw;
    record = next;
  }
  function forget() {
    try {
      persist(null);
    } catch {
      record = null;
    }
  }
  function invalidate(ids) {
    if (!record) return;
    record.invalid = true;
    for (const x of record.rows) if (ids.includes(io.resolve(x.id))) x.status = "skip";
    if (!busy && !failed(record).length) forget();
    else
      try {
        persist(record);
      } catch {}
  }
  io.listen(invalidate);
  function sync(state, day) {
    if (busy || checking || !state.initialLoaded || state.blocked) return;
    const next = "replan." + (state.liveMode ? "live" : "demo");
    if (key !== next) {
      key = next;
      record = null;
      seen = undefined;
    }
    let raw;
    try {
      raw = read();
    } catch {
      return;
    }
    if (raw !== seen) {
      if (!raw) {
        record = null;
        seen = null;
        return;
      }
      if (!locks) return;
      record = null;
      checking = true;
      locks
        .request(key, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            // Wait without spinning and refresh after the writer has released the lock.
            await locks.request(key, async () => {});
            if (state.liveMode) await tasks.load();
            return;
          }
          if (key !== next || raw !== read()) return;
          if (seen !== undefined && state.liveMode) {
            await tasks.load();
            state = tasks.getState();
            if (state.blocked || key !== next || read() !== raw) return;
          }
          seen = raw;
          const r = parseRecord(raw);
          if (!r) return forget();
          if (state.liveMode && state.supportsDuration === false) {
            say(outdated);
            return;
          }
          for (const x of r.rows)
            if (x.status !== "skip")
              x.status = compare(
                x,
                state.items.find((i) => i.id === x.id),
              );
          const count = failed(r).length;
          if (count && now() - r.created >= 43200000) {
            say("다시 짜기 " + count + "개가 저장되지 않았어요");
            return forget();
          }
          if (!count && (r.undo || r.day !== day || r.invalid)) return forget();
          record = r;
        })
        .catch(() => {
          seen = raw;
          say("복구 기록을 읽지 못했어요");
        })
        .finally(() => {
          checking = false;
          render();
        });
      return;
    }
    if (
      record &&
      !failed(record).length &&
      (record.day !== day || record.rows.some((x) => compare(x, io.find(x.id)) !== "done"))
    )
      forget();
  }
  function preview(rows, field) {
    for (const x of rows) if (x.status !== "skip") apply(io.find(x.id), x[field]);
    reset();
    io.refresh();
  }
  async function transmit(r, confirmedOnly = false) {
    let stopped = false;
    for (const x of r.rows) {
      if (stopped || reversing) break;
      if (!retryable(x) || (confirmedOnly && x.status === "unknown")) continue;
      if (tasks.getState().liveMode !== (key === "replan.live")) {
        stopped = true;
        break;
      }
      let result;
      try {
        result = await io.update(x.id, payload(x));
      } catch {
        result = { code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
      }
      x.id = io.resolve(x.id);
      if (x.status === "skip") {
        persist(r);
        continue;
      }
      if (result.ok && result.code === "TASK_UPDATED" && result.task?.durationMin !== undefined)
        x.status = "done";
      else {
        if (result.ok) {
          say(outdated);
          stopped = true;
        }
        if (result.code === "DISCONNECTED" || globalThis.navigator?.onLine === false) stopped = true;
        x.status =
          result.code === "TASK_CHANGED"
            ? "changed"
            : result.code === "TASK_NOT_FOUND"
              ? "missing"
              : result.ok || result.code === "PROVIDER_WRITE_UNCERTAIN_NO_RETRY"
                ? "unknown"
                : "pending";
        // A later edit owns the row on screen; the reload after the queue shows the truth.
        if (!reversing && !r.invalid) {
          apply(io.find(x.id), x.before);
          io.refresh();
        }
      }
      persist(r);
    }
    if (stopped && !reversing && !r.invalid) preview(r.rows.filter(retryable), "before");
  }
  async function reverse(r) {
    const unknown = r.rows.filter((x) => x.status === "unknown");
    if (unknown.length) {
      try {
        const items = await io.read();
        for (const x of unknown)
          if (x.status !== "skip")
            x.status = compare(
              x,
              items.find((i) => i.id === x.id),
            );
      } catch {
        // Preserve the reverse direction across a failed read. Only a manual
        // retry may send these rows, guarded by the post-replan values.
        say("저장 여부를 확인하지 못했어요");
      }
    }
    r.rows = r.rows.filter((x) => x.status === "done" || x.status === "unknown");
    for (const x of r.rows) {
      [x.before, x.after] = [x.after, x.before];
      if (x.status === "done") x.status = "pending";
    }
    r.undo = true;
    r.created = now();
    reversing = false;
    if (!r.rows.length) return;
    persist(r);
    preview(r.rows, "after");
    await transmit(r, true);
  }
  function start(action, rows, close) {
    if (busy) {
      if (action === "undo" && record && !record.undo && !reversing) {
        reversing = true;
        preview(
          record.rows.filter((x) => x.status === "done" || retryable(x)),
          "before",
        );
      }
      return;
    }
    if (!locks || !storage || checking || !key) return say("복구 기록을 저장할 수 없어요");
    busy = true;
    return locks
      .request(key, { ifAvailable: true }, async (lock) => {
        if (
          !lock ||
          seen !== read() ||
          key !== "replan." + (tasks.getState().liveMode ? "live" : "demo")
        )
          return say("다른 창에서 다시 짜고 있어요");
        const r =
          action === "save"
            ? {
                version: 1,
                token: crypto.randomUUID(),
                created: now(),
                day: todayKst(now()),
                undo: false,
                rows,
              }
            : record;
        if (!r) return;
        if (tasks.getState().supportsDuration === false) return say(outdated);
        if (
          action === "save" &&
          r.rows.some((x) => !io.find(x.id) || !same(values(io.find(x.id)), x.before))
        )
          return say("시간이 지나서 다시 맞췄어요");
        persist(r);
        for (const x of r.rows) names.set(x, name(x));
        reversing = action === "undo";
        close();
        preview(
          reversing
            ? r.rows.filter((x) => x.status === "done" || retryable(x))
            : r.rows.filter(retryable),
          reversing ? "before" : "after",
        );
        await io.enqueue(async () => {
          try {
            if (!reversing) await transmit(r);
            if (reversing) await reverse(r);
            if (!failed(r).length) {
              if (r.undo) say("다시 짜기 전으로 돌렸어요");
              if (r.undo || r.invalid || r.day !== todayKst(now())) forget();
            }
          } catch {
            say("복구 기록을 저장할 수 없어요");
          }
        });
      })
      .catch(() => say("복구 기록을 저장할 수 없어요"))
      .finally(() => {
        busy = false;
        reversing = false;
        render();
      });
  }
  return {
    sync,
    start,
    name,
    get checking() {
      return checking;
    },
    get record() {
      return record;
    },
    get busy() {
      return busy || checking;
    },
    get undo() {
      return record && !record.invalid && !record.undo && !reversing && (busy || !failed(record).length)
        ? record
        : null;
    },
    leave() {
      forget();
      tasks.load();
    },
    invalidate,
  };
}
