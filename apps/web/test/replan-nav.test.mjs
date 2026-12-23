import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = name => readFileSync(new URL("../public/" + name, import.meta.url), "utf8");
const html = source("index.html");
const app = source("app.js");
const mobile = ["today", "tasks", "recovery", "memory", "status"];
const tabs = cls => [...html.matchAll(new RegExp('class="' + cls + '(?: active)?" data-tab="([^"]+)"', "g"))].map(m => m[1]);

test("phone navigation matches swipe order and desktop retains chat", () => {
  assert.deepEqual(tabs("nav-btn"), mobile);
  assert.deepEqual(tabs("side-nav-btn"), ["today", "tasks", "chat", ...mobile.slice(2)]);
  assert.deepEqual(JSON.parse(app.match(/const TAB_ORDER = (\[.*?\]);/)[1]), mobile);
  assert.match(source("assets/icons/px-tasks.svg"), /viewBox="0 0 20 20"/);
});

test("one swipe-protected task board and the existing chat entry", () => {
  assert.equal(html.match(/id="googleTasksCard"/g).length, 1);
  assert.match(html, /id="tab-tasks"[^>]*>\s*<section id="googleTasksCard" data-no-swipe="true"/);
  assert.match(source("now-board.js"), /aria-label="대화 열기"[^>]*>\s*<img src="\/assets\/icons\/px-chat.svg"/);
  assert.match(app, /onNavigateChat: .*switchTab\("chat"/);
  assert.match(html, /id="tab-chat"/);
});
