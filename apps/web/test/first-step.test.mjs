import test from "node:test";
import assert from "node:assert/strict";
import { firstStep, splitPrompt, putFirst, pauseRun, resumeRun } from "../public/now-model.js";

test("exact title wins, then the first matching rule, with no automatic fallback", () => {
  const title = "별자리 공부 문제";
  const saved = putFirst([], title, "지도 펼치기");
  assert.equal(firstStep(saved, title), "지도 펼치기");
  assert.equal(firstStep(saved, title + "집"), "문제지를 펴고 1번만 읽기");
  assert.equal(firstStep(saved, "우주선 모형"), "");
});

test("edits keep only the latest 40 unique titles without mutating the input", () => {
  const old = Array.from({ length: 40 }, (_, i) => ({ t: String(i), a: "열기" }));
  const next = putFirst(old, "8", "  하나   둘\t셋 ");
  assert.deepEqual(next[0], { t: "8", a: "하나 둘 셋" });
  assert.equal(next.filter(x => x.t === "8").length, 1);
  assert.equal(old[8].a, "열기");
  const more = putFirst(next, "40", "별".repeat(41));
  assert.equal(more.length, 40);
  assert.equal(more[0].a.length, 40);
  assert.equal(more.at(-1).t, "38");
  assert.deepEqual(putFirst(old, "a".repeat(101), "펴기"), old);
  assert.deepEqual(putFirst(old, "1", "  "), old);
});

test("pause and resume preserve both stages of a five-minute run", () => {
  for (const stage of [{ fa: { k: "x,1", t: "시계 보기" } }, { st: true }]) {
    const run = { five: true, at: 100, end: 300100, ...stage };
    const paused = pauseRun(run, 200);
    assert.deepEqual(paused, { five: true, at: 100, hz: 200, left: 299900, ...stage });
    assert.deepEqual(resumeRun(paused, 400), { ...run, at: 300, end: 300300 });
  }
});

test("a subtask is the first action itself, unless the owner chose another", () => {
  assert.equal(firstStep([], "국민연금 앱만 열기", true), "국민연금 앱만 열기");
  assert.equal(firstStep([], "문제집 꺼내기", true), "문제집 꺼내기");
  assert.equal(firstStep([{ t: "표 찾기", a: "앱 켜기" }], "표 찾기", true), "앱 켜기");
  assert.equal(firstStep([], "수령액 확인"), "검색창에 제목만 쳐 보기");
});

test("the prompt for an AI names only the task and asks for one to five steps", () => {
  const plain = splitPrompt({ title: "책상 정리", rank: 2, date: "2026-01-05" });
  assert.match(plain, /^TasksBoard로 .*'책상 정리'\(2순위 목록, 날짜 1\/5\)의 하위 할 일을 만들어 줘/);
  assert.match(plain, /1개에서 5개까지/);
  assert.doesNotMatch(plain, /막혔어|이미 있는/);
  const stuck = splitPrompt({ title: "책상 정리", step: "서랍 비우기", others: ["먼지 닦기"] });
  assert.match(stuck, /'서랍 비우기'에서 막혔어/);
  assert.match(stuck, /이미 있는 하위 할 일: 먼지 닦기\./);
  assert.doesNotMatch(stuck.split("\n")[0], /\(/);
});
