// Reading the tasks from the server and sending changes one after another, whether saving works, and the short messages.
import { tree } from "./tasks-model.js";
import { message, queue, valid } from "./tasks-save.js";

export function addSync(hub) {
  const { $, api, connected, publish, S } = hub;

  let blocked = false;
  hub.liveMode = false;
  let initialLoaded = false;
  let readId = 0;
  const listeners = new Set();
  const notify = () => {
    const snap = getState();
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {}
    }
  };
  hub.onMutation = () => {};
  hub.checkedConnection = false;
  let supportsDuration = true;
  function getState() {
    return {
      items: S.items,
      replanReady: hub.liveMode ? connected() && initialLoaded && !blocked : hub.checkedConnection && !connected(),
      supportsDuration,
      chk: S.chk,
      blocked,
      liveMode: hub.liveMode,
      initialLoaded: hub.liveMode ? initialLoaded : true,
    };
  }
  const q = queue(),
    aliases = new Map();
  function resolve(id) {
    while (aliases.has(id)) id = aliases.get(id);
    return id;
  }
  const all = () => S.items.flatMap((x) => [x, ...x.sub]);
  const find = (id) => all().find((x) => x.id === resolve(id));
  const storageKey = () => "tasks.checked." + (hub.liveMode ? "live" : "demo");
  function read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  function remember(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }
  S.mode = read("tasks.sort", 1);
  S.chk = read(storageKey(), S.chk).filter((id) => find(id));
  function refresh() {
    remember(storageKey(), S.chk);
    hub.draw();
    publish(
      S.items
        .filter((x) => !x.arc)
        .flatMap((x) => [x, ...x.sub])
        .filter((x) => x.id)
        .map((x) => ({ id: x.id, title: x.t, dueDate: x.d, dueTime: x.time })),
    );
    notify();
  }
  function block() {
    blocked = true;
    $("notice").textContent =
      "할 일 연결을 점검해 주세요. 저장은 잠시 중지됩니다.";
    notify();
  }
  async function load() {
    if (q.busy()) return;
    if (!connected()) {
      if (hub.liveMode) block();
      return;
    }
    const stamp = q.stamp(),
      seq = ++readId;
    if (!hub.liveMode) {
      $("dlg").close();
      $("toast").hidden = true;
      $("toast").lastChild.onclick = null;
      aliases.clear();
      hub.last = null;
      hub.liveMode = true;
      initialLoaded = false;
      S.items = [];
      S.chk = read(storageKey(), []);
      blocked = true;
      refresh();
    }
    let res;
    try {
      res = await api("/api/tasks", { timeoutMs: 20000 });
    } catch {}
    if (!q.current(stamp) || seq !== readId) return;
    if (!res?.ok || !valid(res.data)) {
      if (
        res?.ok &&
        res.data.ok &&
        !res.data.degraded &&
        Array.isArray(res.data.tasks)
      ) {
        S.items = tree(res.data.tasks);
        initialLoaded = true;
        refresh();
      }
      return block();
    }
    blocked = false;
    supportsDuration = [...res.data.tasks, ...res.data.archived].every(x => Object.hasOwn(x, "durationMin"));
    initialLoaded = true;
    $("notice").textContent = "";
    S.items = [
      ...tree(res.data.tasks),
      ...tree(res.data.archived).map((x) => ({ ...x, arc: true })),
    ];
    S.chk = S.chk.filter((id) => find(id) && !find(id).arc);
    refresh();
  }
  function writable() {
    if (blocked || hub.liveMode !== connected()) {
      say("연결 상태를 확인해 주세요.");
      return false;
    }
    return true;
  }
  async function send(id, verb, fields = {}, key) {
    id = resolve(id);
    if (!hub.liveMode)
      return {
        ok: true,
        task: { id: id || crypto.randomUUID() },
        completed_ids: [...(find(id)?.sub || []).map((s) => s.id), id],
      };
    try {
      if (!connected()) return { ok: false };
      const r = await api(
        "/api/tasks" + (id ? "/" + encodeURIComponent(id) + "/" + verb : ""),
        {
          method: "POST",
          timeoutMs: 30000,
          headers: key ? { "Idempotency-Key": key } : {},
          body: JSON.stringify({ approval_confirmed: true, ...fields }),
        },
      );
      if (fields.expected && [401,403].includes(r.status)) return {ok:false,code:"DISCONNECTED"};
      const data = r.data;
      if (typeof data.ok !== "boolean" || (!r.ok && data.ok)) throw Error();
      const next = data.task?.id || data.task_id;
      if (id && next && id !== next) {
        const x = find(id);
        if (x) x.id = next;
        aliases.set(id, next);
        S.chk = S.chk.map((k) => (k === id ? next : k));
        refresh();
      }
      if (data.cause === "PROVIDER_WRITE_UNCERTAIN_NO_RETRY")
        return { ...data, code: data.cause };
      if (data.warning) say(message(data.warning));
      return data;
    } catch {
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    }
  }
  function enqueue(fn) {
    return q
      .run(fn)
      .catch((e) => say(message(e?.code)))
      .finally(() => {
        if (!q.busy() && (connected() || hub.liveMode)) load();
      });
  }
  window.addEventListener("beforeunload", (e) => {
    if (q.busy()) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  function say(text, action, label = "되돌리기", hold = false) {
    const el = $("toast");
    el.firstChild.textContent = text;
    el.lastChild.hidden = !action;
    el.lastChild.textContent = label;
    el.lastChild.onclick = () => {
      el.hidden = true;
      action?.();
    };
    el.hidden = false;
    clearTimeout(say.timer);
    if (!hold) say.timer = setTimeout(() => (el.hidden = true), 5000);
  }

  Object.assign(hub, {
    aliases, all, enqueue, find, getState, listeners, load, notify, refresh, remember, resolve,
    say, send, writable
  });
}
