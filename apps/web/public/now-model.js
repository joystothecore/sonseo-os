import { chain, group, iso, md, off, ownDay, rk, timeKey } from "./tasks-model.js";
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

export const runsToday = (x, today) => group(x, today) === 0 && (!x.d || ownDay(x.d, x.time) <= today);

export function todayTopTasks(items, today = todayKst()) {
  return liveTasks(items).filter((x) => runsToday(x, today));
}

export function pickQueue(items, chk = [], nowHHMM = nowKstHHMM(), today = todayKst()) {
  const checked = new Set(Array.isArray(chk) ? chk : []);
  const bucket = (x) => (!x.time ? 1 : timeKey(x.time) <= timeKey(nowHHMM) ? 0 : 2);
  return liveTasks(items)
    .filter((x) => runsToday(x, today) && !checked.has(String(x.id)))
    .sort(
      chain(
        bucket,
        (x) => (bucket(x) === 0 ? -Number(timeKey(x.time).replace(":", "")) : 0),
        (x) => (bucket(x) === 2 ? timeKey(x.time) : ""),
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
  const later = Boolean(task.time && timeKey(task.time) > timeKey(nowHHMM));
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

// A paused run keeps `left` instead of `end`, so a screen that does not know about
// pausing can never finish it. `hz` is when it was paused.
export const timed = (run) => Boolean(run?.end || run?.left);

export function pauseRun(run, nowMs) {
  if (run.hz || (run.end && !timerRemainingMs(run, nowMs))) return run;
  const { end, ...rest } = run;
  return { ...rest, hz: nowMs, ...(end ? { left: end - nowMs } : {}) };
}

export function resumeRun(run, nowMs) {
  if (!run.hz) return run;
  const { hz, left, ...rest } = run;
  return { ...rest, at: nowMs - runElapsedMs(run, nowMs), ...(left ? { end: nowMs + left } : {}) };
}

export const runElapsedMs = (run, nowMs) => Math.max(0, (run.hz || nowMs) - run.at);

export function timerRemainingMs(run, nowMs = Date.now()) {
  if (run?.hz) return run.left || 0;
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
    const countsToday = runsToday(task, today);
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

export const MAX_WISHES = 30;
export const MAX_WISH_TEXT = 80;
export const MAX_WISH_WORDS = 20;
export const MAX_WISH_WORD = 20;

export const REFRESH_ITEMS = Object.freeze([
  ["냉수 한 사발 들이키기", '<path d="M5.1 3h13.8l-1.7 16.2a2 2 0 0 1-2 1.8H8.8a2 2 0 0 1-2-1.8zM6 12a5 5 0 0 1 6 0 5 5 0 0 0 6 0"/>'],
  ["핸드크림 바르기", '<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>'],
  ["커피 한잔 하기", '<path d="M10 2v2M14 2v2M6 2v2M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>'],
]);

export const CAT_VIDEOS = Object.freeze([
  ["7xfURM_7xsA", "꾹꾹이 방해하면 잔소리하는 고양이"],
  ["LoMUncLJc0M", "애기냥이만 예뻐하는 차별 고양이"],
  ["zJecEvukraw", "길냥이에게 집에 가자고 물어봤더니"],
  ["r6dFKa8s8bc", "발에 눈 묻기 싫었던 고양이의 잔머리"],
]);

export function nextVideoIndex(current, len = CAT_VIDEOS.length, rand = Math.random) {
  if (len <= 1) return 0;
  if (current === null || current === undefined || current < 0 || current >= len) {
    return Math.floor(rand() * len) % len;
  }
  return (current + 1) % len;
}

export function youtubeEmbedUrl(id, origin) {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?enablejsapi=1&playsinline=1&rel=0&autoplay=1&origin=${encodeURIComponent(origin)}`;
}

export function parseYoutubeMessage(origin, source, expectedWindow, rawData) {
  if (origin !== "https://www.youtube-nocookie.com") return null;
  if (!expectedWindow || source !== expectedWindow) return null;
  let data = rawData;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  if (data.event === "onStateChange" && data.info === 0) return { type: "ended" };
  if (data.event === "infoDelivery" && data.info?.playerState === 0) return { type: "ended" };
  if (data.event === "onError") return { type: "error", code: data.info };
  return null;
}

export function pickWish(wishes, title) {
  const t = String(title || "");
  if (!t || !Array.isArray(wishes)) return "";
  const hit = wishes.find(
    (w) =>
      w &&
      typeof w.t === "string" &&
      w.t.trim() &&
      Array.isArray(w.w) &&
      w.w.some((k) => typeof k === "string" && k && t.includes(k)),
  );
  return hit ? hit.t : "";
}

export function cleanWishes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (out.length >= MAX_WISHES) break;
    const t = String(item?.t ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_WISH_TEXT);
    if (!t) continue;
    const words = [];
    for (const rawWord of Array.isArray(item?.w) ? item.w : []) {
      const k = String(rawWord ?? "").trim().slice(0, MAX_WISH_WORD);
      if (!k || words.includes(k)) continue;
      words.push(k);
      if (words.length >= MAX_WISH_WORDS) break;
    }
    out.push({ t, w: words });
  }
  return out;
}

export function kstDateAdd(ymd, deltaDays) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

export function kstDayOfWeek(ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function weekInfo(today, prevWeeks = 0) {
  const k = (kstDayOfWeek(today) + 6) % 7;
  const mon = kstDateAdd(today, -k - prevWeeks * 7);
  const days = Array.from({ length: 7 }, (_, i) => kstDateAdd(mon, i));
  const th = days[3];
  const [, thM, thD] = th.split("-").map(Number);
  const ordinal = ["첫", "둘", "셋", "넷", "다섯"][Math.ceil(thD / 7) - 1] || "다섯";
  return {
    mon,
    sun: days[6],
    days,
    title: `${thM}월 ${ordinal}째 주`,
    rangeText: `${md(mon)} ~ ${md(days[6])}`,
  };
}

export function gardenQueryFrom(today) {
  const yearStart = `${String(today).slice(0, 4)}-01-01`;
  const lastMon = weekInfo(today, 1).mon;
  return yearStart < lastMon ? yearStart : lastMon;
}

export function dayPlantData(dayStr, today, daysMap, todayStats) {
  if (dayStr > today) return { future: true, done: 0, total: 0 };
  if (dayStr === today) {
    const done = Math.max(0, Number(todayStats?.done) || 0);
    const left = Math.max(0, Number(todayStats?.left) || 0);
    return { future: false, done, total: done + left };
  }
  const entry = daysMap?.get(dayStr);
  if (!entry) return { future: false, done: 0, total: 0 };
  const done = Math.max(0, Number(entry.done) || 0);
  const left =
    entry.left === null || entry.left === undefined
      ? 0
      : Math.max(0, Number(entry.left) || 0);
  return { future: false, done, total: done + left };
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function hillData(today, daysMap, todayStats) {
  const [year, month, currentDay] = String(today).split("-").map(Number);
  const len = daysInMonth(year, month);
  const ym = `${year}-${pad(month)}`;
  const hasDay = (d) => {
    if (d < 1 || d > currentDay) return false;
    const key = `${ym}-${pad(d)}`;
    return dayPlantData(key, today, daysMap, todayStats).done > 0;
  };
  let treeCount = 0;
  for (let d = 1; d <= currentDay; d++) if (hasDay(d)) treeCount += 1;
  return { year, month, len, currentDay, hasDay, treeCount };
}

export function rangeData(today, daysMap, todayStats) {
  const [year, currentMonth] = String(today).split("-").map(Number);
  const monthsWithDone = new Set();
  if (daysMap) {
    for (const [day, entry] of daysMap.entries()) {
      if (String(day).startsWith(`${year}-`) && Number(entry?.done) > 0) {
        monthsWithDone.add(Number(String(day).slice(5, 7)));
      }
    }
  }
  const hasMonth = (m) => m < currentMonth && monthsWithDone.has(m);
  let mountainCount = 0;
  for (let m = 1; m < currentMonth; m++) if (hasMonth(m)) mountainCount += 1;
  return { year, currentMonth, hasMonth, mountainCount };
}

const FIRST_STEPS = [
  [/기출|문제/, "문제지를 펴고 1번만 읽기"],
  [/외우|단어|암기/, "첫 세 개만 소리 내어 읽기"],
  [/빨래/, "빨래를 세탁기에 넣기"],
  [/장보기/, "살 것 세 개만 적기"],
  [/반납/, "가방에 넣어 두기"],
  [/전화|예약/, "전화번호만 찾아 두기"],
  [/고르기/, "후보 하나만 적기"],
  [/운동/, "운동화만 신기"],
  [/레포트|과제|정하기|적기/, "문서를 열고 한 줄만 쓰기"],
  [/메일|서류|신청/, "파일만 열어 보기"],
  [/정리|청소/, "눈에 보이는 것 하나만 치우기"],
  [/공부|강의|읽기/, "책을 펴고 첫 쪽만 보기"],
];

export function firstStep(firsts, title) {
  return firsts.find(({ t }) => t === title)?.a ||
    FIRST_STEPS.find(([pattern]) => pattern.test(title))?.[1] || "";
}

export function cleanFirst(action) {
  return action.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function putFirst(firsts, title, action) {
  const a = cleanFirst(action);
  if (!a || !title.trim() || title.length > 100) return firsts;
  return [{ t: title, a }, ...firsts.filter(({ t }) => t !== title)].slice(0, 40);
}
