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
  ["냉수 한 사발 들이키기", "water"],
  ["핸드크림 바르기", "hand"],
  ["커피 한잔 하기", "tea"],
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

// This year and all of last month.
export function gardenQueryFrom(today) {
  const yearStart = `${String(today).slice(0, 4)}-01-01`;
  const lastMonth = `${kstDateAdd(`${String(today).slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
  return yearStart < lastMonth ? yearStart : lastMonth;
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

// The first day with a record. Days before it were not rest days, they were before the app.
function firstRecord(daysMap, today, todayStats) {
  let first = Number(todayStats?.done) > 0 ? today : "";
  for (const day of daysMap?.keys() || []) if (!first || day < first) first = day;
  return first;
}

// One month for the garden and the forest. `days` holds nothing for days still to come and
// for days before the first record.
export function monthData(ym, today, daysMap, todayStats) {
  const [year, month] = String(ym).split("-").map(Number);
  const len = daysInMonth(year, month);
  const start = firstRecord(daysMap, today, todayStats);
  const days = [];
  const trees = [];
  const rests = [];
  let done = 0;
  for (let d = 1; d <= len; d++) {
    const day = `${ym}-${pad(d)}`;
    if (day > today || !start || day < start) {
      days.push(null);
      continue;
    }
    const p = dayPlantData(day, today, daysMap, todayStats);
    days.push(p);
    done += p.done;
    if (p.done) trees.push(d);
    else if (day < today) rests.push(d);
  }
  return { len, start, days, trees, rests, done };
}

// One year for the mountain: a tree a day, so it grows with every tree.
export function yearData(today, daysMap, todayStats) {
  const year = Number(String(today).slice(0, 4));
  const days = [];
  const monthOf = [];
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const info = monthData(`${year}-${pad(m)}`, today, daysMap, todayStats);
    months.push({ trees: info.trees.length, middle: days.length + 15 });
    for (const p of info.days) {
      days.push(p);
      monthOf.push(m);
    }
  }
  const [, m, d] = String(today).split("-").map(Number);
  return {
    year,
    len: days.length,
    passed: monthOf.indexOf(m) + d,
    days,
    monthOf,
    months,
    treeCount: months.reduce((n, x) => n + x.trees, 0),
  };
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
  [/설거지/, "그릇 하나만 씻기"],
  [/결제|납부|이체|송금/, "결제할 앱만 열기"],
  [/예매|구매|주문/, "파는 곳만 열어 보기"],
  [/발급|접수|등록|가입/, "신청하는 곳만 열어 보기"],
  [/연습|합주/, "연습할 것만 꺼내 들기"],
  [/고치기|개발|코딩/, "컴퓨터만 켜기"],
  [/확인|조회|알아보기|찾아보기/, "검색창에 제목만 쳐 보기"],
];

// A subtask is already a small action, so it is shown as it is written.
export function firstStep(firsts, title, isSubtask = false) {
  return firsts.find(({ t }) => t === title)?.a ||
    (isSubtask && title) ||
    FIRST_STEPS.find(([pattern]) => pattern.test(title))?.[1] || "";
}

// The owner pastes this into an AI that can write to Google Tasks. It carries the
// task's title, list, date and subtask titles, and nothing else about the owner.
export function splitPrompt({ title, step = "", others = [], rank = 0, date = "" }) {
  const where = [rank ? `${rank}순위 목록` : "", date ? `날짜 ${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : ""].filter(Boolean).join(", ");
  return [
    `TasksBoard로 구글 태스크에 있는 할 일 '${title}'${where ? `(${where})` : ""}${step ? "의 하위 할 일을 더 잘게 나눠 줘." : "의 하위 할 일을 만들어 줘. 이 할 일을 끝내는 데 필요한 단계로 잘게 나누면 돼."}`,
    ...(step ? [`지금 '${step}'에서 막혔어. 이걸 끝내는 데 필요한 단계로 나눠서 그 바로 위에 넣어 줘.`] : []),
    ...(others.length ? [`이미 있는 하위 할 일: ${others.join(", ")}. 이건 그대로 두고 겹치지 않게 해 줘.`] : []),
    "",
    "- 1개에서 5개까지, 꼭 필요한 만큼만 나누기",
    `- 다 하면 ${step ? "그 단계가" : "이 할 일이"} 끝나게 하기`,
    "- 하는 순서대로 위에서 아래로 놓기",
    "- 첫 번째는 2분 안에 끝나고 고민 없이 손부터 움직이는 것으로 하기",
    "- 하나에 행동 하나만, 20자 안쪽으로 짧게 '~기'로 끝내기",
    "- 원래 할 일의 제목, 날짜, 메모는 고치지 않기",
    "- 할 일을 못 찾거나 같은 제목이 여러 개면 새로 만들지 말고 나한테 물어보기",
  ].join("\n");
}

export function cleanFirst(action) {
  return action.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function putFirst(firsts, title, action) {
  const a = cleanFirst(action);
  if (!a || !title.trim() || title.length > 100) return firsts;
  return [{ t: title, a }, ...firsts.filter(({ t }) => t !== title)].slice(0, 40);
}
