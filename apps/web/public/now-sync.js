// Sends the queued changes to the server, reads the state back, and settles what another device changed.
import { cleanWishes, liveTasks, makeStatePatch, putFirst, todayKst } from "./now-model.js";

export function addSync(hub) {
  const { tasks, nowFn, uuid, connected, api } = hub;
  Object.assign(hub, { sendSingleEvent, flushOutbox, refreshFromServer, visit, restart, checkMissingRunningTask });

  let flushing = false;
  let visitSeq = 0;

  async function sendSingleEvent(entry) {
    const res = await api("/api/now/events", {
      method: "POST",
      timeoutMs: 15000,
      body: JSON.stringify(entry.payload),
    });
    if (res?.ok && res.data?.ok) {
      hub.serverAvailable = true;
      if (typeof res.data.bank_minutes === "number") hub.serverBank = res.data.bank_minutes;
      if (typeof res.data.postponed_today === "number") hub.serverPostponed = res.data.postponed_today;
      return { status: "ok", data: res.data };
    }
    const httpStatus = res?.status || 0;
    if (httpStatus === 400 || httpStatus === 409) {
      return { status: "reject", code: res?.data?.code || "INVALID_NOW_EVENT" };
    }
    if (httpStatus === 404 || httpStatus === 503 || httpStatus === 502) {
      hub.serverAvailable = false;
    }
    return { status: "retry" };
  }

  hub.flushJob = null;
  async function flushOutbox() {
    if (!connected() || flushing || !hub.L.outbox.length) return;
    hub.flushJob = sendOutbox();
    await hub.flushJob;
  }

  async function sendOutbox() {
    flushing = true;
    clearTimeout(hub.flushTimer);
    try {
      while (hub.L.outbox.length) {
        const head = hub.L.outbox[0];
        if (head.type === "event") {
          if (head.undone) {
            // A tried event may already be stored even if no answer came back.
            if (head.tried) hub.L.outbox[0] = { type: "undo", id: uuid(), eventId: head.id };
            else hub.L.outbox.shift();
            hub.persistLocal();
            continue;
          }
          head.tried = true;
          hub.persistLocal();
          const r = await sendSingleEvent(head);
          if (r.status === "ok") {
            hub.sentEvents.set(head.id, { day: head.day, payload: head.payload });
            if (head.payload.kind === "done" && head.payload.counts_today && head.day === todayKst(nowFn())) {
              hub.serverDoneToday += 1;
            }
            if (head.undone) {
              hub.L.outbox[0] = { type: "undo", id: uuid(), eventId: head.id, day: head.day, payload: head.payload };
            } else {
              hub.L.outbox.shift();
            }
            hub.persistLocal();
          } else if (r.status === "reject") {
            hub.L.outbox.shift();
            hub.persistLocal();
            if (head.undone) continue;
            if (r.code === "POSTPONE_LIMIT") hub.say("오늘은 3번 다 썼어요");
            else if (r.code === "BANK_NOT_ENOUGH") hub.say("모은 시간이 모자라요");
            else hub.say("기록을 저장하지 못했어요");
            hub.render();
          } else {
            break;
          }
        } else if (head.type === "undo") {
          const res = await api(`/api/now/events/${encodeURIComponent(head.eventId)}/undo`, {
            method: "POST",
            timeoutMs: 15000,
          });
          if (res?.ok && res.data?.ok) {
            if (typeof res.data.bank_minutes === "number") hub.serverBank = res.data.bank_minutes;
            if (typeof res.data.postponed_today === "number") hub.serverPostponed = res.data.postponed_today;
            if (head.payload?.kind === "done" && head.payload.counts_today && head.day === todayKst(nowFn())) {
              hub.serverDoneToday = Math.max(0, hub.serverDoneToday - 1);
            }
            hub.L.outbox.shift();
            hub.persistLocal();
          } else if ([400, 404, 409].includes(res?.status)) {
            hub.L.outbox.shift();
            hub.persistLocal();
          } else {
            break;
          }
        } else if (head.type === "state") {
          const res = await api("/api/now/state", {
            method: "PATCH",
            timeoutMs: 15000,
            body: JSON.stringify(makeStatePatch(hub.serverVersion, head.changes)),
          });
          if (res?.ok && res.data?.ok) {
            hub.serverAvailable = true;
            hub.serverVersion = Number(res.data.version) || hub.serverVersion + 1;
            if ("day_start" in head.changes) hub.serverDayStart = head.changes.day_start;
            hub.L.outbox.shift();
            hub.persistLocal();
          } else if (res?.status === 409 && res.data?.code === "VERSION_CONFLICT") {
            hub.serverVersion = Number(res.data.version) || hub.serverVersion;
            const st = res.data.state || {};
            // Our own earlier write whose answer was lost, not another device.
            if (Object.entries(head.changes).every(([k, v]) => JSON.stringify(v) === JSON.stringify(st[k]))) {
              hub.L.outbox.shift();
              hub.persistLocal();
              continue;
            }
            // Wishes are typed by hand, so carry them over instead of dropping them.
            const typed = hub.L.outbox.filter((e) => e.type === "state" && e.changes.wishes).at(-1);
            // The day start was just picked on the settings screen, so it wins as well.
            const picked = hub.L.outbox.filter((e) => e.type === "state" && "day_start" in e.changes).at(-1);
            const pending = hub.L.outbox.filter((e) => e.type === "state" && e.first);
            hub.applyServerState(st);
            hub.L.outbox = hub.L.outbox.filter((e) => e.type !== "state");
            if (picked) {
              hub.useDayStart(picked.changes.day_start);
              hub.L.outbox.push({ ...picked, changes: { day_start: hub.L.dayStart } });
            }
            if (typed) {
              const mine = typed.changes.wishes;
              const known = new Set([...(typed.wishBase || []), ...mine.map((w) => w.t)]);
              const added = (Array.isArray(st.wishes) ? st.wishes : []).filter((w) => !known.has(w.t));
              hub.L.wishes = cleanWishes([...mine, ...added]);
              hub.L.outbox.push({ ...typed, changes: { wishes: hub.L.wishes } });
            }
            // Rebuild snapshots in queue order, retaining each edit for a subsequent conflict.
            for (const entry of pending) {
              hub.L.firsts = putFirst(hub.L.firsts, entry.first.t, entry.first.a);
              hub.L.outbox.push({ ...entry, changes: { firsts: hub.L.firsts } });
            }
            if (picked || typed || pending.length) {
              hub.persistLocal();
              hub.render();
              continue;
            }
            hub.persistLocal();
            hub.say("다른 기기에서 바뀌어서 다시 불러왔어요");
            hub.render();
            break;
          } else if (res?.status === 400) {
            hub.L.outbox.shift();
            if ("day_start" in head.changes) hub.useDayStart(hub.serverDayStart);
            hub.persistLocal();
            hub.say("상태를 저장하지 못했어요");
          } else {
            if (res?.status === 404 || res?.status === 503) hub.serverAvailable = false;
            break;
          }
        } else {
          hub.L.outbox.shift();
          hub.persistLocal();
        }
      }
    } finally {
      flushing = false;
      if (hub.L.outbox.length && connected()) {
        hub.flushTimer = setTimeout(async () => {
          await flushOutbox();
          hub.render();
        }, hub.serverAvailable ? 5000 : 60_000);
      }
    }
  }

  async function refreshFromServer() {
    hub.syncStorageKey();
    if (!connected()) {
      hub.serverAvailable = false;
      hub.render();
      return;
    }
    await flushOutbox();
    if (hub.L.outbox.length) {
      hub.render();
      return;
    }
    const seq = ++hub.readSeq;
    const writeSnap = hub.stateWriteSeq;
    const today = todayKst(nowFn());
    let res;
    try {
      res = await api(`/api/now?from=${today}&to=${today}`, { timeoutMs: 15000 });
    } catch {}
    if (seq !== hub.readSeq || writeSnap !== hub.stateWriteSeq || hub.L.outbox.length) return;
    if (!res?.ok || !res.data?.ok) {
      hub.serverAvailable = false;
      hub.render();
      return;
    }
    hub.serverAvailable = true;
    hub.serverVersion = Number(res.data.version) || 0;
    hub.serverBank = Number(res.data.bank_minutes) || 0;
    hub.serverPostponed = Number(res.data.postponed_today) || 0;
    const dayEntry = (res.data.days || []).find((d) => d.day === today);
    hub.serverDoneToday = Number(dayEntry?.done) || 0;
    hub.countedDay = today;
    hub.applyServerState(res.data.state);
    hub.persistLocal();
    // Another device moved the day start: these counts belong to a different day.
    if (today !== todayKst(nowFn())) return refreshFromServer();
    checkMissingRunningTask();
    hub.render();
  }

  // Tells the server the app is in use. It answers with the previous time after two or
  // more days away, and keeps answering so until the owner presses restart.
  async function visit() {
    hub.syncStorageKey();
    if (!connected()) return;
    const seq = ++visitSeq;
    const restart = Boolean(hub.L.restart);
    const res = await api("/api/now/seen", {
      method: "POST",
      timeoutMs: 15000,
      body: JSON.stringify({ restart }),
    });
    if (seq !== visitSeq || !res?.ok || !res.data?.ok) return;
    if (restart) {
      hub.L.restart = false;
      hub.persistLocal();
    }
    hub.visitDay = todayKst(nowFn());
    hub.lastSeen = res.data.away ? res.data.seen : null;
    hub.render();
  }

  function restart() {
    if (hub.lastSeen === null) return;
    hub.lastSeen = null;
    hub.L.restart = true;
    hub.persistLocal();
    visit();
  }

  function checkMissingRunningTask() {
    const tState = tasks.getState();
    if (!tState.initialLoaded || tState.blocked) return;
    const live = liveTasks(tState.items);
    if (hub.L.timer.run && !live.some((x) => x.id === hub.L.timer.run.id)) {
      hub.L.timer.run = null;
      hub.L.timer.peek = false;
      hub.persistLocal();
      hub.say("하던 일이 완료되거나 지워져서 타이머를 멈췄어요");
    }
    if (hub.L.timer.aft && !live.some((x) => x.id === hub.L.timer.aft.id)) {
      hub.L.timer.aft = null;
      hub.persistLocal();
    }
  }
}
