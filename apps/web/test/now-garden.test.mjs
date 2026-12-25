import assert from "node:assert/strict";
import test from "node:test";
import { range } from "../public/pixel-plants.js";
import {
  CAT_VIDEOS,
  MAX_WISHES,
  MAX_WISH_TEXT,
  MAX_WISH_WORD,
  MAX_WISH_WORDS,
  buildDoneEvent,
  cleanWishes,
  dayPlantData,
  gardenQueryFrom,
  hillData,
  nextVideoIndex,
  parseYoutubeMessage,
  pickWish,
  rangeData,
  todayKst,
  todayTopTasks,
  weekInfo,
  youtubeEmbedUrl,
} from "../public/now-model.js";

test("1. pickWish selects first matching wish, ignores empty words, returns empty when none match", () => {
  const wishes = [
    { t: "예시 문구 0", w: [] },
    { t: "예시 문구 1", w: ["시험", "과제"] },
    { t: "예시 문구 2", w: ["시험", "공연"] },
  ];
  assert.equal(pickWish(wishes, "오늘 시험 보기"), "예시 문구 1");
  assert.equal(pickWish(wishes, "주말 공연 연습"), "예시 문구 2");
  assert.equal(pickWish(wishes, "장보기"), "");
  assert.equal(pickWish([], "시험"), "");
});

test("2. cleanWishes removes empty items, deduplicates words, and enforces count/length limits", () => {
  const raw = [
    { t: "   ", w: ["무시"] },
    { t: "  예시   문구  ", w: ["단어", "단어", " ", "둘째"] },
    ...Array.from({ length: 40 }, (_, i) => ({
      t: `${"가".repeat(100)} ${i}`,
      w: Array.from({ length: 25 }, (__, j) => `${j}_${"나".repeat(25)}`),
    })),
  ];
  const cleaned = cleanWishes(raw);
  assert.equal(cleaned.length, MAX_WISHES);
  assert.equal(cleaned[0].t, "예시 문구");
  assert.deepEqual(cleaned[0].w, ["단어", "둘째"]);
  assert.equal(cleaned[1].t.length, MAX_WISH_TEXT);
  assert.equal(cleaned[1].w.length, MAX_WISH_WORDS);
  assert.equal(cleaned[1].w[0].length, MAX_WISH_WORD);
});

test("3. weekInfo Monday, Korean week label, year boundary, and KST midnight", () => {
  const dec = weekInfo("2026-12-23"); // Wednesday -> Thu is 2026-12-24
  assert.equal(dec.mon, "2026-12-21");
  assert.equal(dec.sun, "2026-12-27");
  assert.equal(dec.title, "12월 넷째 주");

  // Year boundary: 2026-12-31 is Thursday -> belongs to Dec week 5
  const yearEnd = weekInfo("2027-01-01");
  assert.equal(yearEnd.mon, "2026-12-28");
  assert.equal(yearEnd.sun, "2027-01-03");
  assert.equal(yearEnd.title, "12월 다섯째 주");
  assert.equal(gardenQueryFrom("2027-01-01"), "2026-12-21");

  // KST midnight boundary (2026-12-23T15:00Z = 2026-12-24 00:00 KST)
  assert.equal(todayKst(Date.parse("2026-12-23T14:59:59Z")), "2026-12-23");
  assert.equal(todayKst(Date.parse("2026-12-23T15:00:00Z")), "2026-12-24");
});

test("4. dayPlantData handles left present, null, missing day, and future day", () => {
  const today = "2026-12-23";
  const daysMap = new Map([
    ["2026-12-21", { day: "2026-12-21", done: 3, left: 2 }],
    ["2026-12-22", { day: "2026-12-22", done: 2, left: null }],
  ]);
  const todayStats = { done: 1, left: 4 };

  assert.deepEqual(dayPlantData("2026-12-21", today, daysMap, todayStats), { future: false, done: 3, total: 5 });
  assert.deepEqual(dayPlantData("2026-12-22", today, daysMap, todayStats), { future: false, done: 2, total: 2 });
  assert.deepEqual(dayPlantData("2026-12-20", today, daysMap, todayStats), { future: false, done: 0, total: 0 });
  assert.deepEqual(dayPlantData("2026-12-23", today, daysMap, todayStats), { future: false, done: 1, total: 5 });
  assert.deepEqual(dayPlantData("2026-12-24", today, daysMap, todayStats), { future: true, done: 0, total: 0 });
});

test("5. hillData for 28/30/31-day months and rangeData/range() for Jan/Jun/Dec", () => {
  assert.equal(hillData("2026-02-15", new Map(), { done: 0, left: 0 }).len, 28);
  assert.equal(hillData("2026-04-10", new Map(), { done: 0, left: 0 }).len, 30);
  assert.equal(hillData("2026-12-23", new Map(), { done: 0, left: 0 }).len, 31);

  const daysMap = new Map([
    ["2026-01-05", { day: "2026-01-05", done: 1, left: 0 }],
    ["2026-06-12", { day: "2026-06-12", done: 2, left: 1 }],
    ["2026-12-01", { day: "2026-12-01", done: 1, left: 0 }],
  ]);
  const rDec = rangeData("2026-12-23", daysMap, { done: 1, left: 0 });
  assert.equal(rDec.year, 2026);
  assert.equal(rDec.currentMonth, 12);
  assert.equal(rDec.hasMonth(1), true);
  assert.equal(rDec.hasMonth(2), false);
  assert.equal(rDec.hasMonth(6), true);
  assert.equal(rDec.hasMonth(12), false); // current month is drawn dashed, not counted as past mountain
  assert.equal(rDec.mountainCount, 2);
  assert.equal(rDec.grown, 2 / 31); // Dec 1 and today
  assert.equal(rangeData("2026-12-23", new Map(), { done: 0, left: 3 }).grown, 0);

  // Verify range() renders without throwing and differentiates empty vs filled months
  const filledGrid = range(120, rDec.hasMonth, rDec.currentMonth);
  const emptyGrid = range(120, () => false, 12);
  assert.ok(filledGrid.d.some((px, i) => px !== emptyGrid.d[i]));

  // This month's mountain shows at the first tree and only gets bigger
  const changed = [1 / 31, 0.5, 1].map((grown) =>
    range(120, () => false, 12, grown).d.filter((px, i) => px !== emptyGrid.d[i]).length);
  assert.ok(changed[0] > 0);
  assert.ok(changed[0] < changed[1] && changed[1] < changed[2]);
});

test("6. cat video rotation, embed URL safety, and postMessage origin/source validation", () => {
  for (let i = 0; i < CAT_VIDEOS.length; i++) {
    assert.notEqual(nextVideoIndex(i), i);
  }
  const url = youtubeEmbedUrl(CAT_VIDEOS[0][0], "https://app.sonseo.test");
  assert.ok(url.startsWith("https://www.youtube-nocookie.com/embed/"));
  assert.ok(url.includes("rel=0"));
  assert.ok(url.includes("enablejsapi=1"));

  const fakeWin = {};
  const otherWin = {};
  assert.equal(
    parseYoutubeMessage("https://evil.example", fakeWin, fakeWin, JSON.stringify({ event: "onStateChange", info: 0 })),
    null,
  );
  assert.equal(
    parseYoutubeMessage("https://www.youtube-nocookie.com", otherWin, fakeWin, JSON.stringify({ event: "onStateChange", info: 0 })),
    null,
  );
  assert.deepEqual(
    parseYoutubeMessage("https://www.youtube-nocookie.com", fakeWin, fakeWin, JSON.stringify({ event: "onStateChange", info: 0 })),
    { type: "ended" },
  );
  assert.deepEqual(
    parseYoutubeMessage("https://www.youtube-nocookie.com", fakeWin, fakeWin, JSON.stringify({ event: "onError", info: 150 })),
    { type: "error", code: 150 },
  );
});

test("7. PUSH done event includes remaining top-level today left_count", () => {
  const remaining = [
    { id: "a", d: "2026-12-23", dl: "", arc: false },
    { id: "b", d: "2026-12-24", dl: "", arc: false },
    { id: "c", d: "2026-12-23", dl: "", arc: true },
  ];
  const leftCount = todayTopTasks(remaining, "2026-12-23").length;
  assert.equal(leftCount, 1);
  const ev = buildDoneEvent({
    id: "00000000-0000-4000-8000-000000000009",
    taskId: "x",
    title: "합성 할 일",
    minutes: 10,
    countsToday: true,
    leftCount,
  });
  assert.equal(ev.left_count, 1);
});
