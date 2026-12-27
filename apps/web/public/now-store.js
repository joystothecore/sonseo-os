// What the now card remembers on this device, the day's counts, and the queue of changes for the server.
import { getDayStart, setDayStart } from "./tasks-model.js";
import {
  DEFAULT_PLAN,
  POSTPONE_LIMIT,
  cleanWishes,
  liveTasks,
  pendingDelta,
  pruneTimerMaps,
  todayKst,
} from "./now-model.js";

export function addStore(hub) {
  const { tasks, onDayStart, nowFn, storage, uuid, connected } = hub;
  Object.assign(hub, {
    readLocal, writeLocal, syncStorageKey, persistLocal, getBank, getPostponeLeft, getDoneToday,
    queueOutbox, cancelEvent, useDayStart, saveDayStart, applyServerState, queueStateChange,
  });

  const storageKey = () =>
    connected() ? "sonseo.now.live.v1" : "sonseo.now.demo.v1";

  function readLocal(key, fallback) {
    try {
      const raw = storage?.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function writeLocal(key, val) {
    try {
      storage?.setItem(key, JSON.stringify(val));
    } catch {}
  }

  hub.serverAvailable = true;
  hub.countedDay = ""; // The day whose finished count the server has told.
  hub.serverVersion = 0;
  hub.serverBank = 0;
  hub.serverPostponed = 0;
  hub.serverDoneToday = 0;
  hub.readSeq = 0;
  hub.stateWriteSeq = 0;
  hub.sentEvents = new Map();
  hub.flushTimer = null;
  // When the app was last opened, while the greeting for a long absence is due.
  hub.lastSeen = null;
  hub.visitDay = "";
  hub.wishBase = [];

  const defaultLocal = () => ({
    plan: { ...DEFAULT_PLAN },
    wishes: [],
    firsts: [],
    wants: [],
    rewards: {},
    timer: {
      run: null,
      rem: null,
      aft: null,
      play: null,
      won: null,
      peek: false,
      last: null,
      ms: {},
      steps: {},
    },
    outbox: [],
    dayStart: 0,
    demoBank: 0,
    demoPostponed: 0,
    demoDone: 0,
    demoDay: todayKst(nowFn()),
  });

  let loadedKey = storageKey();
  hub.L = loadLocalState();
  hub.serverDayStart = hub.L.dayStart;
  let savesDayStart = true;
  hub.serverVersion = hub.L.version || 0;

  function syncStorageKey() {
    if (loadedKey === storageKey()) return;
    const before = getDayStart();
    loadedKey = storageKey();
    hub.L = loadLocalState();
    hub.serverDayStart = hub.L.dayStart;
    if (before !== getDayStart()) dayStartChanged();
    hub.serverVersion = hub.L.version || 0;
    hub.pass = [];
    hub.wonJob = null;
  }

  function loadLocalState() {
    const raw = readLocal(storageKey(), null);
    const base = defaultLocal();
    setDayStart(raw?.dayStart);
    if (!raw || typeof raw !== "object") return base;
    const today = todayKst(nowFn());
    const merged = {
      ...base,
      ...raw,
      plan: raw.plan && typeof raw.plan === "object" ? raw.plan : base.plan,
      firsts: Array.isArray(raw.firsts) ? raw.firsts : [],
      wishes: Array.isArray(raw.wishes) ? raw.wishes : [],
      wants: Array.isArray(raw.wants) ? raw.wants : [],
      rewards: raw.rewards && typeof raw.rewards === "object" ? raw.rewards : {},
      timer:
        raw.timer && typeof raw.timer === "object"
          ? { ...base.timer, ...raw.timer, won: null }
          : base.timer,
      outbox: Array.isArray(raw.outbox) ? raw.outbox : [],
      dayStart: getDayStart(),
      version: Math.max(0, Math.floor(Number(raw.version) || 0)),
    };
    if (!connected() && merged.demoDay !== today) {
      merged.demoDay = today;
      merged.demoPostponed = 0;
      merged.demoDone = 0;
    }
    return merged;
  }

  function persistLocal() {
    writeLocal(loadedKey, { ...hub.L, version: hub.serverVersion, timer: { ...hub.L.timer, won: null } });
  }

  function getBank() {
    const today = todayKst(nowFn());
    if (!connected()) return Math.max(0, hub.L.demoBank || 0);
    if (!hub.serverAvailable) return 0;
    const { bankDelta } = pendingDelta(hub.L.outbox, today);
    return Math.max(0, hub.serverBank + bankDelta);
  }

  function getPostponedToday() {
    const today = todayKst(nowFn());
    if (!connected()) return Math.max(0, hub.L.demoPostponed || 0);
    if (!hub.serverAvailable) return POSTPONE_LIMIT;
    const { postponeDelta } = pendingDelta(hub.L.outbox, today);
    return Math.max(0, hub.serverPostponed + postponeDelta);
  }

  function getPostponeLeft() {
    if (connected() && !hub.serverAvailable) return 0;
    return Math.max(0, POSTPONE_LIMIT - getPostponedToday());
  }

  function getDoneToday() {
    const today = todayKst(nowFn());
    if (!connected()) return Math.max(0, hub.L.demoDone || 0);
    if (!hub.serverAvailable) return 0;
    const { doneDelta } = pendingDelta(hub.L.outbox, today);
    return Math.max(0, hub.serverDoneToday + doneDelta);
  }

  function queueOutbox(entry) {
    hub.L.outbox.push(entry);
    persistLocal();
  }

  // Cancels a recorded event: drop it if it never left, otherwise ask the server.
  function cancelEvent(id) {
    const entry = hub.L.outbox.find((e) => e.type === "event" && e.id === id);
    if (entry) {
      entry.undone = true;
      persistLocal();
      return;
    }
    const sent = hub.sentEvents.get(id);
    queueOutbox({ type: "undo", id: uuid(), eventId: id, day: sent?.day, payload: sent?.payload });
  }

  // Every screen reads the same day start, so redraw them together.
  function dayStartChanged() {
    setDayStart(hub.L.dayStart);
    hub.pass = [];
    tasks.replan.refresh();
    onDayStart(getDayStart());
  }

  function useDayStart(minutes) {
    if (minutes === hub.L.dayStart) return;
    hub.L.dayStart = minutes;
    dayStartChanged();
  }

  async function saveDayStart(minutes) {
    if (connected() && (!hub.serverAvailable || !savesDayStart)) return "unavailable";
    useDayStart(minutes);
    if (!connected()) {
      persistLocal();
      hub.render();
      return "saved";
    }
    queueStateChange(["day_start"]);
    await hub.flushJob;
    await hub.refreshFromServer();
    if (hub.L.outbox.some((e) => e.type === "state" && "day_start" in e.changes)) return "waiting";
    return hub.L.dayStart === minutes ? "saved" : "failed";
  }

  function applyServerState(st = {}) {
    savesDayStart = "day_start" in st;
    hub.serverDayStart = Number(st.day_start) || 0;
    useDayStart(hub.serverDayStart);
    if (st.plan) hub.L.plan = st.plan;
    if (Array.isArray(st.firsts)) hub.L.firsts = st.firsts;
    if (Array.isArray(st.wishes)) hub.L.wishes = st.wishes;
    if (Array.isArray(st.wants)) hub.L.wants = st.wants;
    if (st.rewards && typeof st.rewards === "object") hub.L.rewards = st.rewards;
    if (st.timer && typeof st.timer === "object") {
      hub.L.timer = { ...defaultLocal().timer, ...st.timer, won: hub.L.timer.won };
    }
  }

  function queueStateChange(keys) {
    if (!connected()) return persistLocal();
    const liveIds = liveTasks(tasks.getState().items).map((x) => x.id);
    const pruned = pruneTimerMaps(hub.L.timer.ms, hub.L.timer.steps, liveIds, 20);
    hub.L.timer.ms = pruned.ms;
    hub.L.timer.steps = pruned.steps;
    const changes = {};
    for (const k of keys) {
      if (k === "plan") changes.plan = { w: hub.L.plan.w, r: hub.L.plan.r };
      if (k === "firsts") changes.firsts = hub.L.firsts;
      if (k === "wishes") changes.wishes = cleanWishes(hub.L.wishes);
      if (k === "wants") changes.wants = [...hub.L.wants].slice(0, 4);
      if (k === "day_start") changes.day_start = hub.L.dayStart;
      if (k === "rewards") changes.rewards = { ...hub.L.rewards };
      if (k === "timer") {
        const serialized = JSON.stringify({ ...hub.L.timer, won: null });
        if (serialized.length <= 4096) changes.timer = JSON.parse(serialized);
      }
    }
    if (!Object.keys(changes).length) return persistLocal();
    const entry = { type: "state", id: uuid(), seq: ++hub.stateWriteSeq, changes };
    if (changes.firsts) entry.first = changes.firsts[0];
    if (changes.wishes) entry.wishBase = hub.wishBase;
    hub.L.outbox.push(entry);
    persistLocal();
    hub.flushOutbox();
  }
}
