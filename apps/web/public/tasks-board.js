import { demoTasks } from "./tasks-demo.js";
import { addDial, ring } from "./tasks-dial.js";
import { addDone } from "./tasks-done.js";
import { addFormSave } from "./tasks-form-save.js";
import { addForm } from "./tasks-form.js";
import { TASKS_HTML } from "./tasks-html.js";
import { iso, patch, tree } from "./tasks-model.js";
import { attempt, save, valid } from "./tasks-save.js";
import { addSync } from "./tasks-sync.js";
import { addView } from "./tasks-view.js";

export { esc } from "./tasks-html.js";
export { valid, message, attempt, queue, reopen, push, save } from "./tasks-save.js";

export function mountTasks(host, api, connected, publish, onComplete) {
  const root = host.attachShadow({ mode: "open" });
  const $ = (id) => root.getElementById(id);
  root.innerHTML = TASKS_HTML;
  const S = demoTasks();

  // What the parts share: the app's tools, the screen, the tasks, and each part's own state and functions.
  const hub = { root, $, api, connected, publish, onComplete, S };
  addSync(hub);
  addView(hub);
  addDial(hub);
  addDone(hub);
  addForm(hub);
  addFormSave(hub);

  let onReview = () => {};
  $("add").onclick = () => hub.open();
  $("done").onclick = () => {
    $("dlg").close();
    hub.complete([hub.ed.id]);
  };
  $("home").onclick = () => (S.tab ? hub.toTab(0) : hub.load());
  $("push").onclick = () => {
    hub.buzz();
    hub.complete(hub.picked());
  };
  root.addEventListener("click", (e) => {
    const d = e.target.closest("button")?.dataset;
    if (!d) return;
    if (d.ov) {
      hub.buzz();
      onReview();
    } else if (d.tab) hub.toTab(+d.tab);
    else if (d.ck) {
      hub.toggle(d.ck);
      root
        .querySelector('[data-ck="' + CSS.escape(d.ck) + '"]')
        ?.focus({ preventScroll: true });
    } else if (d.box != null) {
      S.box = !!d.box;
      hub.draw();
    } else if (d.sg) {
      const g = +d.sg;
      S.groups = S.groups.includes(g) ? S.groups.filter((x) => x !== g) : [...S.groups, g];
      hub.draw();
      root.querySelector(`[data-sg="${g}"]`).focus({ preventScroll: true });
    } else if (d.arc) hub.archive(hub.find(d.arc), !hub.find(d.arc).arc);
    else if (d.ed) hub.open(hub.find(d.ed));
    else if (d.op) {
      S.open.push(d.op);
      hub.draw();
    } else if (d.date != null) {
      $("date").value = d.date;
      hub.chips();
      hub.suggest();
    } else if (d.time != null) {
      $("time").value = d.time;
      hub.chips();
    } else if (d.len) {
      hub.ownLength = d.len === "own";
      if (!hub.ownLength) {
        $("ml")?.remove();
        hub.ed.len = d.len === "auto" ? null : +d.len;
      }
      hub.lengths();
      if (hub.ownLength) {
        $("ml").focus();
        $("ml").select();
      } else root.querySelector(`[data-len="${d.len}"]`)?.focus();
    } else if (d.rank) {
      hub.ed.rank = +d.rank;
      hub.chips();
    }
  });
  let today = iso();
  function midnight() {
    if (today !== iso()) {
      today = iso();
      hub.refresh();
      if ($("dlg").open) {
        hub.chips();
        hub.suggest();
      }
    }
  }
  setInterval(midnight, 1000);
  document.addEventListener("visibilitychange", midnight);

  hub.turn(0);
  hub.refresh();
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
  return {
    load: hub.load,
    setEnergy(mode) {
      if (hub.energy === mode && !hub.showAll) return;
      hub.energy = mode;
      hub.showAll = false;
      hub.drawSoft();
    },
    connectionChecked() { hub.checkedConnection = true; hub.notify(); },
    replan: {
      find: hub.find, resolve: hub.resolve, refresh: hub.refresh, enqueue: hub.enqueue,
      listen(fn) { hub.onMutation = fn; },
      touch: (ids) => hub.onMutation(ids),
      // Takes a task off the screen while it is being deleted. The result puts it back.
      detach(id) {
        const x = hub.find(id),
          i = S.items.indexOf(x);
        if (i < 0) return () => {};
        S.items.splice(i, 1);
        return () => {
          if (!hub.find(x.id)) S.items.splice(i, 0, x);
        };
      },
      async read() {
        if (!hub.liveMode) return S.items;
        const r = await api("/api/tasks", {timeoutMs:20000});
        if (!r.ok || !valid(r.data) || r.data.tasks.some(x => !Object.hasOwn(x, "durationMin"))) throw Error("tasks");
        return tree(r.data.tasks);
      },
      update(id, fields, verb = "update") {
        if (!hub.liveMode && !connected()) return {ok:true,code:"TASK_UPDATED",task:{id,durationMin:hub.find(id)?.len??null}};
        if (!connected() || !hub.liveMode || navigator.onLine === false) return {code:"DISCONNECTED"};
        return hub.send(id,verb,fields);
      },
    },
    complete: hub.complete,
    edit: (id, draft) => hub.open(hub.find(id), draft),
    onReview(fn) { onReview = fn; },
    showList(tab) {
      S.box = false;
      S.tab = tab;
      hub.showAll = true;
      hub.draw();
      hub.turn(-ring.indexOf(tab) * 72);
    },
    getState: hub.getState,
    subscribe(fn) {
      hub.listeners.add(fn);
      return () => hub.listeners.delete(fn);
    },
    addNoDate,
    setDueDate,
    completeWithResult: hub.completeWithResult,
  };
}
