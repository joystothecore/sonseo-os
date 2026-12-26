import assert from "node:assert/strict";
import test from "node:test";
import { edgeColour, forestPlaces, mountBars, plantWords, yearPlaces } from "../public/garden-board.js";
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
  monthData,
  nextVideoIndex,
  parseYoutubeMessage,
  pickWish,
  todayKst,
  todayTopTasks,
  yearData,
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

test("3. the garden reads this year and all of last month, and KST midnight", () => {
  assert.equal(gardenQueryFrom("2026-12-23"), "2026-01-01");
  assert.equal(gardenQueryFrom("2027-01-31"), "2026-12-01");
  assert.equal(gardenQueryFrom("2027-02-01"), "2027-01-01");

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

test("5. a month knows its trees and rest days, and days before the first record are neither", () => {
  const days = new Map([
    ["2026-12-20", { day: "2026-12-20", done: 3, left: 1 }],
    ["2026-12-22", { day: "2026-12-22", done: 1, left: 0 }],
  ]);
  const dec = monthData("2026-12", "2026-12-23", days, { done: 0, left: 2 });
  assert.equal(dec.len, 31);
  assert.equal(dec.start, "2026-12-20");
  assert.deepEqual(dec.trees, [20, 22]);
  assert.deepEqual(dec.rests, [21]); // today is not over, so it is not a rest day
  assert.equal(dec.done, 4);
  assert.equal(dec.days[18], null);
  assert.equal(dec.days[23], null);
  assert.deepEqual(monthData("2026-12", "2026-12-23", new Map(), { done: 0, left: 0 }).rests, []);
  assert.deepEqual(monthData("2026-12", "2026-12-23", new Map(), { done: 1, left: 0 }).trees, [23]);
});

test("5-1. the year's mountain grows with every tree, today's included", () => {
  const days = new Map([
    ["2026-01-05", { day: "2026-01-05", done: 1, left: 0 }],
    ["2026-06-12", { day: "2026-06-12", done: 2, left: 1 }],
    ["2026-12-01", { day: "2026-12-01", done: 1, left: 0 }],
  ]);
  const before = yearData("2026-12-23", days, { done: 0, left: 1 });
  const after = yearData("2026-12-23", days, { done: 1, left: 0 });
  assert.equal(before.treeCount, 3);
  assert.equal(after.treeCount, 4);
  assert.equal(after.months[11].trees, 2);
  assert.equal(after.passed, 357);
  assert.equal(after.days[after.passed - 1].done, 1);
  assert.equal(yearData("2028-03-01", new Map(), { done: 0, left: 0 }).len, 366);
});

test("5-2. every day has its own place in the forest and on the mountain", () => {
  for (const len of [28, 29, 30, 31]) {
    const places = forestPlaces(len);
    assert.deepEqual(places.map((p) => p.day), Array.from({ length: len }, (_, i) => i + 1));
    assert.equal(places.at(-1).x, 206);
  }
  for (const len of [365, 366]) {
    const places = yearPlaces(len);
    assert.equal(places.length, len);
    assert.equal(new Set(places.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)).size, len);
    assert.equal(places.at(-1).row, 22);
  }
});

test("5-3. the garden's words follow the nine drawings and never blame a rest day", () => {
  assert.equal(plantWords(0, 3), "쉬어 간 날이에요");
  assert.equal(plantWords(1, 7), "씨앗을 심었어요");
  assert.equal(plantWords(6, 7), "첫 꽃이 피었어요");
  assert.equal(plantWords(8, 12), "꽃이 세 송이 피었어요");
  assert.equal(plantWords(11, 14), "열매가 열렸어요");
  assert.equal(plantWords(3, 3), "풍성하게 다 자랐어요");
  assert.equal(plantWords(7, 7), "꽃과 열매가 가득해요");
});

test("5-4. the phone's bars take the colours at the garden's edges and go back when it closes", () => {
  const sky = { stops: [[0, "#1C1430"], [0.5, "#3B2F4E"], [1, "#8A67AE"]], height: 200, ground: 200, soil: "#453359" };
  assert.equal(edgeColour(sky, 0), "#1c1430");
  assert.equal(edgeColour(sky, 100), "#3b2f4e");
  assert.equal(edgeColour(sky, 50), "#2c223f");
  assert.equal(edgeColour(sky, 900), "#453359");
  assert.equal(edgeColour(sky, -20), "#1c1430"); // pulled past the top

  const said = [];
  const meta = { content: "#332844" };
  const bars = mountBars({ bars: (...c) => said.push(c) }, meta);
  bars("#1c1430", "#453359");
  bars("#1c1430", "#453359");
  assert.equal(meta.content, "#1c1430");
  bars();
  assert.equal(meta.content, "#332844");
  assert.deepEqual(said, [["#1c1430", "#453359"], ["#332844", "#332844"]]);
  assert.doesNotThrow(() => mountBars({}, null)("#1c1430", "#453359")); // an app without bars()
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
