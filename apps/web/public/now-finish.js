// Finishing a task or a step, the time it earns, undoing it, and moving a task to tomorrow.
import { off, realDate } from "./tasks-model.js";
import {
  DEFAULT_REWARD,
  addMinutesHHMM,
  buildDoneEvent,
  buildPostponeEvent,
  buildSpendEvent,
  computeRewardsForCompletion,
  hm,
  liveTasks,
  nowKstHHMM,
  pickWish,
  todayKst,
  runsToday,
  todayTopTasks,
} from "./now-model.js";

export function addFinish(hub) {
  const { tasks, onNavigateToday, nowFn, uuid, connected, $c, $o } = hub;
  Object.assign(hub, { openPlay, recordSpend, postponeTask, finishCurrent, onTasksComplete });

  hub.wonJob = null;
  let postponing = false;

  function openPlay(title, minutes) {
    const now = nowFn();
    const till = addMinutesHHMM(nowKstHHMM(now), minutes);
    hub.L.timer.play = { t: title, dur: minutes * 60_000, end: now + minutes * 60_000, till };
    hub.queueStateChange(["timer"]);
  }

  async function recordSpend(title, minutes) {
    if (!connected()) {
      hub.L.demoBank = Math.max(0, (hub.L.demoBank || 0) - minutes);
      hub.persistLocal();
      return { ok: true };
    }
    const id = uuid();
    const payload = buildSpendEvent({ id, title, minutes });
    const entry = { type: "event", id, day: todayKst(nowFn()), payload };
    hub.queueOutbox(entry);
    hub.flushOutbox();
    return { ok: true, id };
  }

  async function postponeTask(task) {
    if (!task || postponing) return;
    if (connected() && !hub.serverAvailable) {
      return hub.say("지금은 미루기 횟수를 확인할 수 없어요");
    }
    const tState = tasks.getState();
    if (tState.blocked) {
      return hub.say("할 일 연결을 점검해 주세요");
    }
    if (hub.getPostponeLeft() <= 0) {
      return hub.say("오늘은 3번 다 썼어요");
    }
    const today = todayKst(nowFn());
    const tomorrow = addDays(today, 1);
    const leftCount = Math.max(0, todayTopTasks(tState.items, today).filter((x) => x.id !== task.id).length);
    const evId = uuid();
    const payload = buildPostponeEvent({ id: evId, taskId: task.id, title: task.t, leftCount });
    const before = { aft: hub.L.timer.aft, last: hub.L.timer.last };
    const putBack = (text) => {
      hub.pass = hub.pass.filter((p) => p !== task.id);
      hub.L.timer.aft = before.aft;
      hub.L.timer.last = before.last;
      postponing = false;
      hub.queueStateChange(["timer"]);
      hub.say(text);
      hub.render();
    };
    hub.replan.invalidate([task.id]);
    postponing = true;
    hub.pass.push(task.id);
    hub.L.timer.last = null;
    hub.L.timer.aft = null;
    hub.render();

    if (connected()) {
      const r = await hub.sendSingleEvent({ payload });
      if (r.status === "reject") {
        return putBack(r.code === "POSTPONE_LIMIT" ? "오늘은 3번 다 썼어요" : "미루기를 저장하지 못했어요");
      }
      if (r.status === "retry") {
        // The count may have been saved without an answer, so give it back.
        hub.queueOutbox({ type: "undo", id: uuid(), eventId: evId });
        hub.flushOutbox();
        return putBack("연결을 확인한 뒤 다시 미뤄 주세요");
      }
      hub.sentEvents.set(evId, { day: today, payload });
    } else {
      hub.L.demoPostponed = (hub.L.demoPostponed || 0) + 1;
      hub.persistLocal();
    }

    const moved = await tasks.setDueDate(task.id, realDate(tomorrow, task.time));
    if (!moved.ok) {
      if (connected()) {
        hub.cancelEvent(evId);
        hub.flushOutbox();
      } else {
        hub.L.demoPostponed = Math.max(0, (hub.L.demoPostponed || 0) - 1);
        hub.persistLocal();
      }
      return putBack("날짜를 옮기지 못했어요");
    }

    postponing = false;
    hub.queueStateChange(["timer"]);
    const msg =
      task.dl && off(task.dl, today) <= 0
        ? "내일로 옮김, 마감은 오늘"
        : `내일로 옮겼어요. 오늘 ${hub.getPostponeLeft()}번 남음`;
    hub.say(msg, async () => {
      const back = await tasks.setDueDate(task.id, moved.prevDate || "");
      if (!back.ok) return hub.say("날짜를 되돌리지 못했어요");
      hub.pass = hub.pass.filter((p) => p !== task.id);
      if (connected()) {
        hub.cancelEvent(evId);
        hub.flushOutbox();
      } else {
        hub.L.demoPostponed = Math.max(0, (hub.L.demoPostponed || 0) - 1);
        hub.persistLocal();
      }
      hub.render();
    });
    hub.render();
  }

  function addDays(ymd, days) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  async function finishCurrent(isStep, targetTask, targetStep) {
    if (!targetTask) return;
    hub.buzz();
    $o("back").hidden = true;
    $o("js").textContent = "";
    const today = todayKst(nowFn());

    if (isStep && targetStep) {
      // Count first: the finished step leaves the list right away.
      hub.L.timer.steps[targetTask.id] = (hub.L.timer.steps[targetTask.id] || 0) + 1;
      const res = await tasks.completeWithResult([targetStep.id]);
      let stepDone = res.done.includes(targetStep.id);
      if (!stepDone && res.uncertain) {
        await tasks.load();
        const parent = liveTasks(tasks.getState().items).find((x) => x.id === targetTask.id);
        stepDone = Boolean(parent) && !parent.sub.some((x) => x.id === targetStep.id);
      }
      if (!stepDone) {
        hub.L.timer.steps[targetTask.id] = Math.max(0, (hub.L.timer.steps[targetTask.id] || 0) - 1);
        hub.say("단계를 완료하지 못했어요");
      }
      hub.queueStateChange(["timer"]);
      hub.render();
      return;
    }

    const reward = hub.L.rewards[targetTask.id] || DEFAULT_REWARD;
    const savedReward = hub.L.rewards[targetTask.id] ? { ...hub.L.rewards[targetTask.id] } : null;
    const countsToday = runsToday(targetTask, today);
    const leftCount = Math.max(
      0,
      todayTopTasks(tasks.getState().items, today).filter((x) => x.id !== targetTask.id).length,
    );

    hub.holdRun();
    delete hub.L.timer.ms[targetTask.id];
    delete hub.L.timer.steps[targetTask.id];
    delete hub.L.rewards[targetTask.id];
    hub.L.timer.last = null;
    hub.L.timer.rem = null;
    const evId = uuid();
    hub.L.timer.won = {
      t: reward.t,
      m: reward.m,
      done: `${targetTask.t} 완료`,
      why: pickWish(hub.L.wishes, targetTask.t),
      evId,
    };
    const job = { evId, taskId: targetTask.id, savedReward, countsToday, pending: true, undone: false, spend: null };
    hub.wonJob = job;
    const work = tasks.completeWithResult([targetTask.id]);
    job.undo = work.undo;
    hub.render();
    $o("won").scrollTop = 0;
    $o("wb").focus({ preventScroll: true });

    const res = await work;
    let confirmed = res.done.includes(targetTask.id);
    if (!confirmed && !job.undone && res.uncertain) {
      await tasks.load();
      confirmed = !liveTasks(tasks.getState().items).some((x) => x.id === targetTask.id);
    }
    job.pending = false;
    if (job.undone) return;

    if (!confirmed) {
      if (savedReward) hub.L.rewards[targetTask.id] = savedReward;
      if (hub.L.timer.won?.evId === evId) hub.L.timer.won = null;
      if (job.spend) hub.L.timer.play = null;
      hub.queueStateChange(["rewards", "timer"]);
      hub.say(job.spend ? "완료하지 못해서 노는 시간도 멈췄어요" : "완료하지 못해서 되돌렸어요");
      hub.render();
      return;
    }

    if (!connected()) {
      hub.L.demoBank = (hub.L.demoBank || 0) + reward.m;
      if (countsToday) hub.L.demoDone = (hub.L.demoDone || 0) + 1;
      hub.persistLocal();
    } else {
      const evPayload = buildDoneEvent({
        id: evId,
        taskId: targetTask.id,
        title: targetTask.t,
        minutes: reward.m,
        countsToday,
        leftCount,
      });
      hub.queueOutbox({ type: "event", id: evId, day: today, payload: evPayload });
      hub.queueStateChange(["rewards", "timer"]);
    }
    // '지금 쓰기' pressed while Google was still answering.
    if (job.spend) recordSpend(job.spend.t, job.spend.m);
    hub.render();
  }

  function undoWon() {
    const w = hub.L.timer.won;
    if (!w) return;
    const job = hub.wonJob;
    if (!job || job.evId !== w.evId) return;
    if (job.undoList) return void job.undoList();
    job.undone = true;
    job.undo();
    if (job.savedReward) hub.L.rewards[job.taskId] = job.savedReward;
    hub.L.timer.won = null;
    if (!job.pending) {
      if (connected()) hub.cancelEvent(job.evId);
      else {
        hub.L.demoBank = Math.max(0, (hub.L.demoBank || 0) - w.m);
        if (job.countsToday) hub.L.demoDone = Math.max(0, (hub.L.demoDone || 0) - 1);
      }
    }
    hub.queueStateChange(["rewards", "timer"]);
    hub.render();
    $c("fin").focus({ preventScroll: true });
  }

  // Subtasks finished from the list count like the ones finished on the card.
  function countSteps(parents, n) {
    for (const id of parents)
      hub.L.timer.steps[id] = Math.max(0, (hub.L.timer.steps[id] || 0) + n);
    hub.queueStateChange(["timer"]);
    hub.render();
  }

  function onTasksComplete({ done, removedTopLevel, stepParents = [], undo: undoTasks }) {
    const steps = stepParents.filter((id) => !done.includes(id));
    if (steps.length) countSteps(steps, 1);
    const unstep = () => steps.length && countSteps(steps, -1);
    const today = todayKst(nowFn());
    const { totalMinutes, todayDoneDelta, entries } = computeRewardsForCompletion(
      removedTopLevel,
      hub.L.rewards,
      today,
    );
    if (!entries.length) return { undo: unstep };

    const eventIds = [];
    const savedRewards = [];
    const leftCount = todayTopTasks(tasks.getState().items, today).length;
    for (const entry of entries) {
      const tid = entry.task.id;
      if (hub.L.rewards[tid]) {
        savedRewards.push([tid, { ...hub.L.rewards[tid] }]);
        delete hub.L.rewards[tid];
      }
      const evId = uuid();
      eventIds.push({ evId, minutes: entry.reward.m, countsToday: entry.countsToday });
      if (connected()) {
        hub.queueOutbox({
          type: "event",
          id: evId,
          day: today,
          payload: buildDoneEvent({
            id: evId,
            taskId: tid,
            title: entry.task.t,
            minutes: entry.reward.m,
            countsToday: entry.countsToday,
            leftCount,
          }),
        });
      } else {
        hub.L.demoBank = (hub.L.demoBank || 0) + entry.reward.m;
        if (entry.countsToday) hub.L.demoDone = (hub.L.demoDone || 0) + 1;
      }
    }
    // The same screen as after finishing from the now card, unless something is going on.
    const T = hub.L.timer;
    const shown = Boolean(undoTasks) && !T.run && !T.won && !T.aft && !T.play && !$o("cnt").open;
    const wonId = eventIds[0].evId;
    if (shown) {
      const [{ task, reward }] = entries;
      const same = entries.every((e) => e.reward.t === reward.t);
      T.won = {
        t: same ? reward.t : DEFAULT_REWARD.t,
        m: totalMinutes,
        done: entries.length > 1 ? `할 일 ${entries.length}개 완료` : `${task.t} 완료`,
        why: pickWish(hub.L.wishes, task.t),
        evId: wonId,
      };
      hub.wonJob = { evId: wonId, undoList: undoTasks };
    }
    if (connected()) {
      hub.queueStateChange(["rewards"]);
      hub.flushOutbox();
    } else {
      hub.persistLocal();
    }
    hub.render();
    if (shown) {
      $o("won").scrollTop = 0;
      $o("wb").focus({ preventScroll: true });
    }

    return {
      shown,
      text: `${hm(totalMinutes)}을 얻었어요`,
      undo() {
        unstep();
        if (hub.L.timer.won?.evId === wonId) hub.L.timer.won = null;
        for (const [tid, rw] of savedRewards) hub.L.rewards[tid] = rw;
        if (connected()) {
          for (const ev of eventIds) {
            hub.cancelEvent(ev.evId);
          }
          hub.queueStateChange(["rewards"]);
          hub.flushOutbox();
        } else {
          hub.L.demoBank = Math.max(0, (hub.L.demoBank || 0) - totalMinutes);
          hub.L.demoDone = Math.max(0, (hub.L.demoDone || 0) - todayDoneDelta);
          hub.persistLocal();
        }
        hub.render();
      },
    };
  }

  $o("h2").onclick = () => {
    hub.L.timer.won = null;
    hub.queueStateChange(["timer"]);
    onNavigateToday();
    hub.render();
    scrollTo(0, 0);
    $c("fin").focus({ preventScroll: true });
  };

  $o("wk").onclick = () => {
    hub.L.timer.won = null;
    hub.queueStateChange(["timer"]);
    hub.render();
    hub.say("모은 시간에 넣었어요");
  };

  $o("wy").onclick = () => {
    const w = hub.L.timer.won;
    if (!w) return;
    hub.L.timer.won = null;
    openPlay(w.t, w.m);
    if (hub.wonJob?.evId === w.evId && hub.wonJob.pending) hub.wonJob.spend = { t: w.t, m: w.m };
    else recordSpend(w.t, w.m);
    hub.render();
  };

  $o("wu").onclick = undoWon;
}
