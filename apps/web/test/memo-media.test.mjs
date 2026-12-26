import assert from "node:assert/strict";
import test from "node:test";
import { bare, cover, frame, insert, long, short, site, split, token, without } from "../public/memo-media.js";
import { card, markdown, parts, titleOf, whole } from "../public/memo-model.js";

const PIC = '![견본.jpg](drive:syntheticFile_001 "2.4MB")';
const DOC = '[치수.pdf](drive:syntheticFile_002 "320KB")';
const url = (f, how) => `/f/${f.id}?${how || ""}`;

test("videos and posts are known by their address, and nothing else is", () => {
  assert.deepEqual([site("https://youtu.be/aaaaaaaaaaa?si=x&t=1m5s").id, site("https://youtu.be/aaaaaaaaaaa?t=1m5s").at], ["aaaaaaaaaaa", 65]);
  assert.equal(site("https://m.youtube.com/watch?v=aaaaaaaaaaa&list=x").kind, "yt");
  assert.equal(site("https://www.youtube.com/shorts/aaaaaaaaaaa").tall, true);
  assert.equal(site("https://x.com/sample/status/12?s=20").id, "sample/12");
  assert.match(site("https://www.instagram.com/sample/reel/ABCdef1/?igsh=1").frame, /^https:\/\/www\.instagram\.com\/reel\/ABCdef1\/embed/);
  assert.match(site("https://www.threads.net/@sample/post/ABCdef1").frame, /^https:\/\/www\.threads\.com\/@sample\/post\/ABCdef1\/embed$/);
  assert.match(site("https://www.threads.com/t/ABCdef1/").frame, /\/t\/ABCdef1\/embed$/);
  assert.equal(site("https://www.threads.com/%40sample/post/ABCdef1?xmt=1").id, "ABCdef1");
  assert.equal(site("https://www.tiktok.com/@sample/video/12").id, "sample/12");
  for (const no of ["https://youtube.com.other.test/watch?v=aaaaaaaaaaa", "https://x.com/sample", "https://www.instagram.com/sample/", "https://youtu.be/short", "javascript:alert(1)", "말"]) assert.equal(site(no), null, no);
  assert.match(frame(site("https://youtu.be/aaaaaaaaaaa")), /referrerpolicy="strict-origin-when-cross-origin"/);
});

test("a line shows its words, with what it holds below", () => {
  assert.deepEqual(split("그냥 글 https://example.test/a").items, []);
  const line = split("- [ ] 보기 https://youtu.be/aaaaaaaaaaa");
  assert.deepEqual([line.words, line.items.length], ["- [ ] 보기", 1]);
  assert.equal(split("https://example.test/a").items[0].name, "example.test");
  const html = markdown(`글\n${PIC}\nhttps://x.com/a/status/1`, 0, url);
  // One element for each line, so a tap finds the line it was on.
  assert.equal(html.match(/<p>|<div class="mrow">/g).length, 3);
  assert.ok(html.includes('/f/syntheticFile_001?small'));
  assert.equal(html.includes("<iframe"), false);
  const bad = markdown('![<img src=x onerror=1>](drive:syntheticFile_001 "<b>")\nhttps://example.test/"onx="', 0, url);
  assert.equal(/<img src=x|<b>"|"onx=/.test(bad), false);
});

test("the field shows a name in place of the long id, and nothing is lost on the way back", () => {
  const text = `위\n${PIC}\n${PIC.replace("001", "003")}\n${DOC} 옆 글\n[사진: 견본.jpg]`;
  const { shown, names } = short(text);
  assert.equal(shown.includes("drive:"), false);
  assert.equal(shown.split("\n").length, text.split("\n").length);
  assert.equal(long(shown, names), text);
  assert.equal(long(shown.replace("위", "고친 위"), names), text.replace("위", "고친 위"));
});

test("a file goes below the line being written, or to the end when the text has moved on", () => {
  assert.equal(insert("가\n나", "새", { at: 0, line: "가" }).text, "가\n새\n나");
  assert.equal(insert("다른\n나", "새", { at: 0, line: "가" }).text, "다른\n나\n새");
  assert.equal(insert("", "새", null).text, "새");
  // An empty line is used, not left behind.
  assert.equal(insert("가\n\n나", "새", { at: 1, line: "" }).text, "가\n새\n나");
  assert.equal(token({ name: "견본 [책상] (1).png", type: "image/png", size: 2048 }, "syntheticFile_001"), '![견본 책상 1.png](drive:syntheticFile_001 "2KB")');
  assert.equal(without(`가\n${PIC}\n나`, "syntheticFile_001"), "가\n나");
  assert.equal(without(`가 ${DOC}\n${PIC}`, "syntheticFile_002"), `가 \n${PIC}`);
});

test("titles and cards are words, not addresses or ids", () => {
  assert.equal(titleOf({ content: PIC }), "사진");
  assert.equal(titleOf({ content: DOC }), "치수.pdf");
  assert.equal(titleOf({ content: "https://youtu.be/aaaaaaaaaaa" }), "유튜브");
  assert.equal(titleOf({ content: `${PIC}\n방 꾸미기` }), "방 꾸미기");
  // What the title is read from stays in the text when it shows something.
  const m = { content: `https://youtu.be/aaaaaaaaaaa\n글` };
  const { title, head, body } = parts(m);
  assert.equal(whole({ head, was: title }, title, body).content, m.content);
  assert.equal(card(`${PIC}\n글 https://youtu.be/aaaaaaaaaaa`), "<p>글</p>");
  assert.equal(cover(`글\nhttps://youtu.be/aaaaaaaaaaa\n${PIC}`).kind, "yt");
  assert.equal(bare(`${PIC}\n${DOC} 보기`), "\n치수.pdf 보기");
});
