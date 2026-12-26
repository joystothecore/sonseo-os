import { WANTS, wantOf, wantSvg } from "../public/pixel-ui.js";
import assert from "node:assert/strict";
import test from "node:test";
import { stageOf } from "../public/pixel-plants.js";
import {
  DEFAULT_REWARD,
  POSTPONE_LIMIT,
  buildDoneEvent,
  buildPostponeEvent,
  buildSpendEvent,
  computeRewardsForCompletion,
  esc,
  hm,
  learnWant,
  mmss,
  pendingDelta,
  pickCurrent,
  pickQueue,
  plantText,
  pruneTimerMaps,
  safeHttpUrls,
  stripHttpUrls,
  tidy,
  pauseRun,
  resumeRun,
  runElapsedMs,
  timed,
  timerFinished,
  timerRemainingMs,
} from "../public/now-model.js";

const TODAY = "2026-12-23";

function makeTask(id, t, opts = {}) {
  return {
    id,
    t,
    d: opts.d === undefined ? TODAY : opts.d,
    time: opts.time || "",
    rank: opts.rank ?? 0,
    star: Boolean(opts.star),
    dl: opts.dl || "",
    m: opts.m || "",
    sub: opts.sub || [],
    arc: Boolean(opts.arc),
  };
}

test("1. queue ordering: due now (latest first), untimed, upcoming, rank, star, checked/past excluded, midnight", () => {
  const items = [
    makeTask("due-early", "이른 일", { time: "10:00", rank: 1 }),
    makeTask("due-late", "늦은 일", { time: "12:00", rank: 3 }),
    makeTask("untimed-r2", "시간 없음 2", { rank: 2 }),
    makeTask("untimed-r1", "시간 없음 1", { rank: 1 }),
    makeTask("untimed-r1s", "시간 없음 1 별표", { rank: 1, star: true }),
    makeTask("soon", "아직 안 됨", { time: "15:00", rank: 1 }),
    makeTask("checked", "체크됨", { time: "11:00", rank: 1 }),
    makeTask("past", "지난 일", { d: "2026-12-22", rank: 1 }),
    makeTask("arc", "보관됨", { time: "11:30", arc: true }),
  ];

  const q = pickQueue(items, ["checked"], "13:00", TODAY);
  assert.deepEqual(
    q.map((x) => x.id),
    ["due-late", "due-early", "untimed-r1s", "untimed-r1", "untimed-r2", "soon"],
  );

  // After midnight KST (2026-12-24), previous day's tasks are past and excluded.
  const qNext = pickQueue(items, [], "00:05", "2026-12-24");
  assert.equal(qNext.length, 0);
});

test("2. pixel plant stageOf rules for 1, 2, 3, 4, 5, 8, and 13 total tasks", () => {
  assert.deepEqual([0, 1].map((d) => stageOf(d, 1)), [0, 5]);
  assert.deepEqual([0, 1, 2].map((d) => stageOf(d, 2)), [0, 3, 5]);
  assert.deepEqual([0, 1, 2, 3].map((d) => stageOf(d, 3)), [0, 2, 4, 5]);
  assert.deepEqual([0, 1, 2, 3, 4].map((d) => stageOf(d, 4)), [0, 2, 3, 4, 5]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((d) => stageOf(d, 5)), [0, 1, 2, 3, 4, 5]);
  assert.equal(stageOf(8, 8), 8);
  assert.equal(stageOf(13, 13), 13);

  assert.equal(plantText(0, 0).title, "오늘은 빈 화분이에요");
  assert.equal(plantText(3, 0).title, "풍성하게 다 자랐어요");
  assert.equal(plantText(6, 0).title, "꽃과 열매가 가득해요");
});

test("3. subtask step counts stay accurate after reload removes completed subtasks", () => {
  const reloadedTask = makeTask("p1", "정리하기", {
    sub: [{ id: "s2", t: "둘째 단계", position: "20" }, { id: "s3", t: "셋째 단계", position: "30" }],
  });
  const view = pickCurrent({
    items: [reloadedTask],
    chk: [],
    stepsMap: { p1: 1 },
    nowHHMM: "12:00",
    today: TODAY,
  });
  assert.equal(view.step.id, "s2");
  assert.equal(view.doneSteps, 1);
  assert.equal(view.totalSteps, 3);
  assert.equal(view.remainingSteps, 2);
});

test("4. timer computes remaining from end timestamp, handles sleep/finish, pause/resume, and +5min", () => {
  const start = 1_000_000;
  const run = { id: "t1", at: start, end: start + 300_000, dur: 300_000 };
  assert.equal(timerRemainingMs(run, start + 120_000), 180_000);
  assert.equal(mmss(timerRemainingMs(run, start + 120_000)), "3:00");
  assert.equal(timerFinished(run, start + 299_999), false);
  assert.equal(timerFinished(run, start + 305_000), true);
  assert.equal(timerRemainingMs(run, start + 305_000), 0);

  // Add 5 minutes
  const extended = { ...run, end: start + 305_000 + 300_000, dur: 300_000 };
  assert.equal(timerRemainingMs(extended, start + 305_000), 300_000);
  assert.equal(timerFinished(extended, start + 305_000), false);
});

test("4-1. pausing keeps the time left, leaves the pause out and never finishes", () => {
  const start = 1_000_000;
  const run = { id: "t1", at: start, end: start + 300_000, dur: 300_000, five: true };
  const paused = pauseRun(run, start + 60_000);
  assert.deepEqual(paused, { id: "t1", at: start, dur: 300_000, five: true, hz: start + 60_000, left: 240_000 });
  const later = start + 3_660_000;
  assert.equal(timed(paused), true);
  assert.equal(timerRemainingMs(paused, later), 240_000);
  assert.equal(runElapsedMs(paused, later), 60_000);
  assert.equal(timerFinished(paused, later), false);
  assert.equal(pauseRun(paused, later), paused);

  const resumed = resumeRun(paused, later);
  assert.deepEqual(resumed, { ...run, at: later - 60_000, end: later + 240_000 });
  assert.equal(resumeRun(resumed, later), resumed);
  // Another device's clock running behind must not change the time left.
  assert.equal(timerRemainingMs(resumeRun(paused, start), start), 240_000);

  const open = pauseRun({ id: "t1", at: start }, start + 60_000);
  assert.equal(timed(open), false);
  assert.deepEqual(resumeRun(open, later), { id: "t1", at: later - 60_000 });
  const over = { ...run, rung: true };
  assert.equal(pauseRun(over, start + 300_000), over);
});

test("5 & 6. reward computation, top-level only, today-only plant count, and spend ordering", () => {
  const tToday = makeTask("t1", "오늘 일", { d: TODAY });
  const tLater = makeTask("t2", "내일 일", { d: "2026-12-24" });
  const rewards = { t1: { t: "게임", m: 25 } };
  const result = computeRewardsForCompletion([tToday, tLater], rewards, TODAY);
  assert.equal(result.totalMinutes, 25 + DEFAULT_REWARD.m);
  assert.equal(result.todayDoneDelta, 1);

  const doneEv = buildDoneEvent({ id: "00000000-0000-4000-8000-000000000001", taskId: "t1", title: "오늘 일", minutes: 25, countsToday: true, leftCount: 1 });
  const spendEv = buildSpendEvent({ id: "00000000-0000-4000-8000-000000000002", title: "게임", minutes: 25 });
  assert.equal(doneEv.kind, "done");
  assert.equal(spendEv.kind, "spend");
  assert.equal(spendEv.minutes, 25);

  const outbox = [
    { type: "event", id: doneEv.id, day: TODAY, payload: doneEv },
    { type: "event", id: spendEv.id, day: TODAY, afterEventId: doneEv.id, payload: spendEv },
  ];
  assert.deepEqual(pendingDelta(outbox, TODAY), { bankDelta: 0, postponeDelta: 0, doneDelta: 1 });

  // Undo marks event undone so it is excluded from pending delta
  outbox[0].undone = true;
  outbox[1].undone = true;
  assert.deepEqual(pendingDelta(outbox, TODAY), { bankDelta: 0, postponeDelta: 0, doneDelta: 0 });
});

test("7. postpone payload and daily limit tracking", () => {
  assert.equal(POSTPONE_LIMIT, 3);
  const ev = buildPostponeEvent({
    id: "00000000-0000-4000-8000-000000000003",
    taskId: "t1",
    title: "미룰 일",
    leftCount: 2,
  });
  assert.equal(ev.kind, "postpone");
  assert.equal(ev.left_count, 2);

  const delta = pendingDelta(
    [
      { type: "event", id: ev.id, day: TODAY, payload: ev },
      { type: "event", id: "other", day: "2026-12-22", payload: { kind: "postpone" } },
    ],
    TODAY,
  );
  assert.equal(delta.postponeDelta, 1);
});

test("8. tidy, learnWant, hm helpers and timer map pruning (max 20 live tasks)", () => {
  assert.equal(tidy("스듀하고 싶어!"), "스듀");
  assert.equal(tidy("커피 마시고 싶어요"), "커피 마시고");
  assert.deepEqual(learnWant(["a", "b", "c", "d"], "e"), ["e", "a", "b", "c"]);
  assert.deepEqual(learnWant(["a", "b", "c"], "b"), ["b", "a", "c"]);
  assert.equal(hm(90), "1시간 30분");
  assert.equal(hm(60), "1시간");
  assert.equal(hm(15), "15분");

  const ms = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`t${i}`, i]));
  const liveIds = Array.from({ length: 24 }, (_, i) => `t${i + 1}`);
  const pruned = pruneTimerMaps(ms, ms, liveIds, 20);
  assert.equal(Object.keys(pruned.ms).length, 20);
  assert.equal("t0" in pruned.ms, false);
});

test("12. XSS escaping and safe http/https URL filtering", () => {
  const escaped = esc('<img src=x onerror="alert(1)">');
  assert.ok(!escaped.includes("<"));
  assert.ok(!escaped.includes(">"));

  const memo = "참고 https://example.com/a http://ok.test/b javascript:alert(1) data:text/html,<script>";
  const urls = safeHttpUrls(memo);
  assert.deepEqual(
    urls.map((u) => u.href),
    ["https://example.com/a", "http://ok.test/b"],
  );
  assert.equal(stripHttpUrls(memo).includes("https://"), false);
});

test("9. a pending undo takes back time, count and postpone until the server answers", () => {
  const undo = (payload) => ({ type: "undo", day: TODAY, payload });
  assert.deepEqual(
    pendingDelta(
      [
        undo({ kind: "done", minutes: 30, counts_today: true }),
        undo({ kind: "spend", minutes: 10 }),
        undo({ kind: "postpone" }),
        { type: "undo", eventId: "unknown" },
      ],
      TODAY,
    ),
    { bankDelta: -20, postponeDelta: -1, doneDelta: -1 },
  );
});

test("a wish lights the drawing it belongs to, and other words light none", () => {
  assert.deepEqual(WANTS.map(([name]) => wantOf(name)), ["게임", "낮잠", "유튜브", "상상력"]);
  assert.equal(wantOf("스듀"), "게임");
  assert.equal(wantOf("드라마 한 편"), "유튜브");
  assert.equal(wantOf("산책"), "");
  assert.equal(wantOf(" "), "");
  for (const [, , rows] of WANTS) assert.match(wantSvg(rows), /^<svg [^>]*aria-hidden="true">(<path [^>]+>)+<\/svg>$/);
});
