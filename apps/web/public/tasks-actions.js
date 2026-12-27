// What other screens use to add a task or give it another day.
import { patch } from "./tasks-model.js";
import { attempt, save } from "./tasks-save.js";

export function addActions(hub) {
  const { S } = hub;
  Object.assign(hub, { addNoDate, setDueDate });

  // Without a date unless one is given.
  function addNoDate(title, date = "", len = null) {
    const clean = String(title || "").trim();
    if (!clean) return Promise.resolve({ ok: false, code: "INVALID_TITLE" });
    if (!hub.writable()) return Promise.resolve({ ok: false, code: "BLOCKED" });
    const x = {
      t: clean,
      d: date,
      time: "",
      dl: "",
      m: "",
      rank: 0,
      star: false,
      sub: [],
      len,
    };
    const draft = attempt(null, patch(null, x));
    x.key = draft.key;
    x.id = "local-" + x.key;
    x.createdAt = new Date().toISOString();
    hub.onMutation([x.id]);
    S.items.unshift(x);
    hub.refresh();
    return new Promise((resolveDone) => {
      hub.enqueue(async () => {
        try {
          const id = await save(null, x, hub.send);
          hub.aliases.set(x.id, id);
          x.id = id;
          hub.refresh();
          resolveDone({ ok: true, id });
        } catch (error) {
          const i = S.items.indexOf(x);
          if (i >= 0) S.items.splice(i, 1);
          hub.refresh();
          resolveDone({ ok: false, code: error?.code || "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" });
        }
      });
    });
  }
  function setDueDate(id, dueDate) {
    if (!hub.writable()) return Promise.resolve({ ok: false, code: "BLOCKED" });
    const target = hub.find(id);
    if (!target) return Promise.resolve({ ok: false, code: "NOT_FOUND" });
    hub.onMutation([target.id]);
    const prevDate = target.d || "";
    target.d = dueDate || "";
    hub.refresh();
    return new Promise((resolveDone) => {
      hub.enqueue(async () => {
        const r = await hub.send(target.id, "update", { due_date: dueDate || null });
        if (!r.ok) {
          target.d = prevDate;
          hub.refresh();
          resolveDone({ ok: false, code: r.code });
        } else {
          resolveDone({ ok: true, prevDate });
        }
      });
    });
  }
}
