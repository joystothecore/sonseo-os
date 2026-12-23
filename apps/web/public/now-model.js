import { chain, group, iso, md, off, rk } from "./tasks-model.js";
import { stageOf } from "./pixel-plants.js";

export const DEFAULT_REWARD = Object.freeze({ t: "자유 시간", m: 10 });
export const DEFAULT_PLAN = Object.freeze({ w: 50, r: 10 });
export const POSTPONE_LIMIT = 3;
export const WHY = Object.freeze([
  "시간이 모자랐어요",
  "어려워서 막혔어요",
  "지쳤어요",
  "딴짓했어요",
]);
export const PLANS = Object.freeze([
  [50, 10, "기본"],
  [30, 10, ""],
  [10, 5, ""],
  [0, 0, "지나간 시간만 보여 줘요"],
]);

const pad = (n) => String(n).padStart(2, "0");

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const hm = (m) => {
  const v = Math.max(0, Math.round(Number(m) || 0));
  return v < 60
    ? `${v}분`
    : `${Math.floor(v / 60)}시간${v % 60 ? " " + (v % 60) + "분" : ""}`;
};

export const mmss = (ms) => {
  const s = Math.ceil(Math.max(0, Number(ms) || 0) / 1000);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
};

export const planLabel = (p) =>
  p?.w ? `${p.w}분 하고 ${p.r}분 쉬기` : "시간 없이 하기";

export const tidy = (t) =>
  String(t ?? "")
    .trim()
    .replace(
      /(을|를)?\s*((하|보|먹|가|놀)고\s*)?싶(다|어|어요|음)[.!~ㅠㅜ]*$/,
      "",
    )
    .trim() || String(t ?? "").trim();

export const learnWant = (wants, t) =>
  [t, ...(Array.isArray(wants) ? wants : []).filter((w) => w !== t)].slice(0, 4);

export function todayKst(nowMs = Date.now()) {
  return iso(0, new Date(nowMs));
}

export function nowKstHHMM(nowMs = Date.now()) {
  return new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(11, 16);
}

export function addMinutesHHMM(baseHHMM, minutes) {
  const [a, b] = String(baseHHMM || "00:00")
    .split(":")
    .map(Number);
  const total = a * 60 + b + Math.round(Number(minutes) || 0);
  return `${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
}

export function formatHeaderDate(today, weather = "") {
  const label = md(today);
  return weather ? `${label}, ${weather}` : label;
}

export function liveTasks(items) {
  return (Array.isArray(items) ? items : []).filter((x) => !x.arc);
}

export function todayTopTasks(items, today = todayKst()) {
  return liveTasks(items).filter((x) => group(x, today) === 0);
}

export function pickQueue(items, chk = [], nowHHMM = nowKstHHMM(), today = todayKst()) {
  const checked = new Set(Array.isArray(chk) ? chk : []);
  const bucket = (x) => (!x.time ? 1 : x.time <= nowHHMM ? 0 : 2);
  return liveTasks(items)
    .filter((x) => group(x, today) === 0 && !checked.has(String(x.id)))
    .sort(
      chain(
        bucket,
        (x) => (bucket(x) === 0 ? -Number(String(x.time).replace(":", "")) : 0),
        (x) => (bucket(x) === 2 ? String(x.time) : ""),
        rk,
        (x) => !x.star,
        (x) => String(x.id),
      ),
    );
}

export function sortedSubtasks(task) {
  const sub = Array.isArray(task?.sub) ? [...task.sub] : [];
  return sub.sort((a, b) => {
    const pa = a.position ?? "";
    const pb = b.position ?? "";
    if (pa && pb && pa !== pb) return String(pa).localeCompare(String(pb));
    return 0;
  });
}

export function pickCurrent({
  items,
  chk = [],
  pass = [],
  last = null,
  runId = null,
  stepsMap = {},
  nowHHMM = nowKstHHMM(),
  today = todayKst(),
}) {
  const q = pickQueue(items, chk, nowHHMM, today);
  const nextPass =
    q.length && q.every((x) => pass.includes(x.id)) ? [] : [...pass];
  const live = liveTasks(items);
  const task =
    (runId && live.find((x) => x.id === runId)) ||
    q.find((x) => x.id === last && !nextPass.includes(x.id)) ||
    q.find((x) => !nextPass.includes(x.id)) ||
    null;
  if (!task) {
    return {
      queue: q,
      pass: nextPass,
      task: null,
      step: null,
      remainingSteps: 0,
      doneSteps: 0,
      totalSteps: 0,
      key: "none",
      later: false,
    };
  }
  const checked = new Set(Array.isArray(chk) ? chk : []);
  const subs = sortedSubtasks(task);
  const remaining = subs.filter((s) => !checked.has(String(s.id)));
  const step = remaining[0] || null;
  const doneSteps = Math.max(0, Number(stepsMap?.[task.id] || 0));
  const totalSteps = doneSteps + subs.length;
  const later = Boolean(task.time && task.time > nowHHMM);
  return {
    queue: q,
    pass: nextPass,
    task,
    step,
    remainingSteps: remaining.length,
    doneSteps,
    totalSteps,
    key: step ? `${task.id},${step.id}` : String(task.id),
    later,
  };
}

export function dueText(task, today = todayKst()) {
  if (!task?.dl) return "";
  const k = off(task.dl, today);
  return k === 0 ? "오늘 마감" : k === 1 ? "내일 마감" : "";
}

export function timerRemainingMs(run, nowMs = Date.now()) {
  if (!run?.end) return 0;
  return Math.max(0, Number(run.end) - Number(nowMs));
}

export function timerFinished(run, nowMs = Date.now()) {
  return Boolean(run?.end && Number(nowMs) >= Number(run.end));
}

export function pruneTimerMaps(msMap = {}, stepsMap = {}, liveIds = [], max = 20) {
  const valid = new Set(liveIds.map(String));
  const keepEntries = (obj) => {
    const entries = Object.entries(obj || {}).filter(([k]) => valid.has(k));
    return Object.fromEntries(entries.slice(-max));
  };
  return {
    ms: keepEntries(msMap),
    steps: keepEntries(stepsMap),
  };
}

export function safeHttpUrls(memo) {
  const matches = String(memo || "").match(/https?:\/\/[^\s<>'"]+/gi) || [];
  const valid = [];
  for (const raw of matches) {
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:") {
        valid.push({ href: u.href, host: u.hostname });
      }
    } catch {}
  }
  return valid;
}

export function stripHttpUrls(memo) {
  return String(memo || "")
    .replace(/https?:\/\/[^\s<>'"]+/gi, "")
    .trim();
}

export function plantText(done, left) {
  const d = Math.max(0, Number(done) || 0);
  const l = Math.max(0, Number(left) || 0);
  const total = d + l;
  const stage = stageOf(d, total);
  const full = d > 0 && l === 0;
  const title = !total
    ? "오늘은 빈 화분이에요"
    : full
      ? total > 5
        ? "꽃과 열매가 가득해요"
        : "풍성하게 다 자랐어요"
      : stage > 10
        ? "열매가 열렸어요"
        : [
            "아직 흙이에요",
            "씨앗을 심었어요",
            "새싹이 났어요",
            "줄기가 자랐어요",
            "잎이 났어요",
            "풍성해졌어요",
          ][stage] || "꽃이 피었어요";
  const subtitle = !total
    ? "할 일을 추가하면 자라기 시작해요"
    : full
      ? `오늘 ${d}개 모두 해냄`
      : d
        ? `오늘 ${d}개 해냄, ${l}개 남음`
        : `오늘 할 일 ${l}개`;
  return { title, subtitle, stage, full, total };
}

export function computeRewardsForCompletion(
  removedTopLevel,
  rewards = {},
  today = todayKst(),
) {
  let totalMinutes = 0;
  let todayDoneDelta = 0;
  const entries = [];
  for (const task of removedTopLevel || []) {
    const rw = rewards?.[task.id] || DEFAULT_REWARD;
    const minutes = Math.max(0, Math.round(Number(rw.m) || DEFAULT_REWARD.m));
    const title = String(rw.t || DEFAULT_REWARD.t);
    const countsToday = group(task, today) === 0;
    totalMinutes += minutes;
    if (countsToday) todayDoneDelta += 1;
    entries.push({ task, reward: { t: title, m: minutes }, countsToday });
  }
  return { totalMinutes, todayDoneDelta, entries };
}

export function pendingDelta(outboxEvents = [], today = todayKst()) {
  let bankDelta = 0;
  let postponeDelta = 0;
  let doneDelta = 0;
  for (const item of outboxEvents) {
    if (!item || !["event", "undo"].includes(item.type) || item.undone) continue;
    const ev = item.payload;
    if (!ev) continue;
    const sign = item.type === "undo" ? -1 : 1;
    if (ev.kind === "done") {
      bankDelta += sign * (Number(ev.minutes) || 0);
      if (item.day === today && ev.counts_today) doneDelta += sign;
    } else if (ev.kind === "spend") {
      bankDelta -= sign * (Number(ev.minutes) || 0);
    } else if (ev.kind === "postpone" && item.day === today) {
      postponeDelta += sign;
    }
  }
  return { bankDelta, postponeDelta, doneDelta };
}

export function buildDoneEvent({
  id,
  taskId,
  title,
  minutes,
  countsToday,
  leftCount,
}) {
  const payload = {
    id,
    kind: "done",
    task_id: String(taskId).slice(0, 200),
    title: String(title).slice(0, 1024),
    minutes: Math.max(0, Math.min(600, Math.round(Number(minutes) || 0))),
    counts_today: Boolean(countsToday),
  };
  if (leftCount !== undefined && leftCount !== null) {
    payload.left_count = Math.max(0, Math.min(500, Math.round(Number(leftCount))));
  }
  return payload;
}

export function buildSpendEvent({ id, title, minutes }) {
  return {
    id,
    kind: "spend",
    title: String(title).slice(0, 1024),
    minutes: Math.max(1, Math.min(600, Math.round(Number(minutes) || 1))),
  };
}

export function buildPostponeEvent({ id, taskId, title, leftCount }) {
  const payload = {
    id,
    kind: "postpone",
    task_id: String(taskId).slice(0, 200),
    title: String(title).slice(0, 1024),
  };
  if (leftCount !== undefined && leftCount !== null) {
    payload.left_count = Math.max(0, Math.min(500, Math.round(Number(leftCount))));
  }
  return payload;
}

export function buildReasonEvent({ id, taskId, title, reason }) {
  return {
    id,
    kind: "reason",
    task_id: String(taskId).slice(0, 200),
    title: String(title).slice(0, 1024),
    reason: String(reason).slice(0, 200),
  };
}

export function makeStatePatch(expectedVersion, changes) {
  return {
    expected_version: Math.max(0, Math.floor(Number(expectedVersion) || 0)),
    changes,
  };
}
