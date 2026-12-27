// Checking tasks, clearing the checked ones with PUSH, taking that back, and the archive.
import { message, push, reopen } from "./tasks-save.js";

export function addDone(hub) {
  const { $, onComplete, S } = hub;
  Object.assign(hub, { archive, complete, completeWithResult, toggle });

  function complete(ids) {
    if (!ids.length) return hub.say("먼저 할 일을 체크해 주세요");
    if (!hub.writable()) return;
    const state = {};
    hub.onMutation(ids);
    const checked = [...S.chk];
    const removed = [];
    for (const list of [S.items, ...S.items.map((x) => x.sub)]) {
      for (let i = list.length - 1; i >= 0; i--)
        if (ids.includes(list[i].id))
          removed.unshift({
            parent: S.items.find((p) => p.sub === list)?.id,
            i,
            x: list.splice(i, 1)[0],
          });
    }
    function restore(undo) {
      for (const { parent, i, x } of removed) {
        const list = parent ? hub.find(parent)?.sub : S.items;
        if (!list) continue;
        x.id = hub.resolve(x.id);
        if (undo)
          for (const item of [x, ...x.sub])
            if (checked.includes(item.id) && !S.chk.includes(item.id))
              S.chk.push(item.id);
        if (!undo && state.done.includes(x.id)) continue;
        if (!undo) x.sub = x.sub.filter((s) => !state.done.includes(s.id));
        if (!hub.find(x.id)) list.splice(i, 0, x);
        if (!undo && !S.chk.includes(x.id)) S.chk.push(x.id);
      }
      hub.refresh();
    }
    const removedTopLevel = removed.filter((r) => !r.parent).map((r) => r.x);
    let rewardUndo = null;
    function undo() {
      if (!hub.writable()) return false;
      state.undo = true;
      rewardUndo?.();
      restore(true);
      if (state.finished)
        hub.enqueue(async () => {
          state.failed = [];
          await reopen(state, hub.send);
          if (state.failed.length) hub.say(message(state.failed[0].code));
        });
    }
    hub.refresh();
    hub.say("체크한 할 일을 정리했어요", undo, undefined, true);
    hub.enqueue(async () => {
      await push(ids.map(hub.resolve), state, async (id, verb) => {
        const result = await hub.send(id, verb);
        if (!hub.liveMode && verb === "complete") {
          const row = removed.find((r) => r.x.id === id);
          result.completed_ids = [...(row?.x.sub || []).map((s) => s.id), id];
        }
        return result;
      });
      if (!state.undo) {
        S.chk = S.chk.filter((k) => !state.done.includes(k));
        restore(false);
      }
      const error = state.failed[0];
      let text = error ? message(error.code) : "체크한 할 일을 정리했어요";
      let shown = false;
      if (!state.undo && state.done.length && typeof onComplete === "function") {
        const completedTop = removedTopLevel.filter((x) =>
          state.done.includes(hub.resolve(x.id)),
        );
        const res = onComplete({
          done: state.done,
          failed: state.failed,
          removedTopLevel: completedTop,
          stepParents: removed
            .filter((r) => r.parent && state.done.includes(hub.resolve(r.x.id)))
            .map((r) => hub.resolve(r.parent)),
          undo,
        });
        if (res?.text && !error) text = res.text;
        if (typeof res?.undo === "function") rewardUndo = res.undo;
        shown = Boolean(res?.shown) && !error;
      }
      // The reward screen has its own way back.
      if (shown) $("toast").hidden = true;
      else if (error || !state.undo)
        hub.say(text, !state.undo && state.done.length ? undo : null);
    });
  }
  function archive(x, to, offer = true) {
    if (!hub.writable()) return;
    const checks = [x, ...x.sub]
      .map((s) => s.id)
      .filter((k) => S.chk.includes(k));
    hub.onMutation([x.id]);
    x.arc = to;
    S.chk = S.chk.filter((k) => !checks.includes(k));
    hub.refresh();
    const undo = () => archive(hub.find(x.id) || x, !to, false);
    if (offer)
      hub.say(
        to ? "보관함으로 옮겼어요" : "지난 할 일로 꺼냈어요",
        undo,
        undefined,
        true,
      );
    hub.enqueue(async () => {
      const r = await hub.send(x.id, to ? "archive" : "unarchive");
      if (!r.ok) {
        x.arc = !to;
        S.chk.push(...checks);
        hub.refresh();
        hub.say(message(r.code));
      } else if (offer && x.arc === to)
        hub.say(to ? "보관함으로 옮겼어요" : "지난 할 일로 꺼냈어요", undo);
    });
  }
  function toggle(id) {
    hub.onMutation([]);
    S.chk = S.chk.includes(id) ? S.chk.filter((k) => k !== id) : [...S.chk, id];
    hub.refresh();
  }
  function completeWithResult(ids) {
    const none = (failed) => Object.assign(Promise.resolve({ done: [], failed, uncertain: false }), { undo() {} });
    if (!ids.length) return none([]);
    if (!hub.writable()) return none([{ code: "BLOCKED" }]);
    const state = {};
    hub.onMutation(ids);
    const checked = [...S.chk];
    const removed = [];
    for (const list of [S.items, ...S.items.map((x) => x.sub)]) {
      for (let i = list.length - 1; i >= 0; i--)
        if (ids.includes(list[i].id))
          removed.unshift({
            parent: S.items.find((p) => p.sub === list)?.id,
            i,
            x: list.splice(i, 1)[0],
          });
    }
    function restore(undo) {
      for (const { parent, i, x } of removed) {
        const list = parent ? hub.find(parent)?.sub : S.items;
        if (!list) continue;
        x.id = hub.resolve(x.id);
        if (undo)
          for (const item of [x, ...x.sub])
            if (checked.includes(item.id) && !S.chk.includes(item.id))
              S.chk.push(item.id);
        if (!undo && state.done.includes(x.id)) continue;
        if (!undo) x.sub = x.sub.filter((s) => !state.done.includes(s.id));
        if (!hub.find(x.id)) list.splice(i, 0, x);
        if (!undo && checked.includes(x.id) && !S.chk.includes(x.id)) S.chk.push(x.id);
      }
      hub.refresh();
    }
    function undo() {
      if (!hub.writable()) return;
      state.undo = true;
      restore(true);
      if (state.finished)
        hub.enqueue(async () => {
          state.failed = [];
          await reopen(state, hub.send);
          if (state.failed.length) hub.say(message(state.failed[0].code));
        });
    }
    hub.refresh();
    const result = new Promise((resolveDone) => {
      hub.enqueue(async () => {
        await push(ids.map(hub.resolve), state, async (id, verb) => {
          const result = await hub.send(id, verb);
          if (!hub.liveMode && verb === "complete") {
            const row = removed.find((r) => r.x.id === id);
            result.completed_ids = [...(row?.x.sub || []).map((s) => s.id), id];
          }
          return result;
        });
        if (!state.undo) {
          S.chk = S.chk.filter((k) => !state.done.includes(k));
          restore(false);
        }
        const uncertain = state.failed.some(
          (f) => f?.code === "PROVIDER_WRITE_UNCERTAIN_NO_RETRY",
        );
        resolveDone({
          done: state.done || [],
          failed: state.failed || [],
          uncertain,
        });
      });
    });
    // Undo must work while Google is still answering.
    return Object.assign(result, { undo });
  }
}
