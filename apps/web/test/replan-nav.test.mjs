import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const source = name => readFileSync(new URL("../public/" + name, import.meta.url), "utf8");
const html = source("index.html");
// The app's own files, read as one.
const app = readdirSync(new URL("../public/", import.meta.url)).filter(f => /^app(-[a-z-]+)?\.js$/.test(f)).map(source).join("\n");
const mobile = ["today", "tasks", "calendar", "memo", "status"];
const tabs = cls => [...html.matchAll(new RegExp('class="' + cls + '(?: active)?" data-tab="([^"]+)"', "g"))].map(m => m[1]);

test("phone navigation matches swipe order and desktop retains chat", () => {
  assert.deepEqual(tabs("nav-btn"), mobile);
  assert.deepEqual(tabs("side-nav-btn"), ["today", "tasks", "chat", ...mobile.slice(2)]);
  assert.deepEqual(JSON.parse(app.match(/const TAB_ORDER = (\[.*?\]);/)[1]), mobile);
  for (const tab of mobile) assert.match(source(`assets/icons/nav-${tab}.svg`), /viewBox="0 0 16 16"/);
});

test("one swipe-protected task board and the existing chat entry", () => {
  assert.equal(html.match(/id="googleTasksCard"/g).length, 1);
  assert.match(html, /id="tab-tasks"[^>]*>\s*<section id="googleTasksCard" data-no-swipe="true"/);
  assert.match(source("now-html.js"), /aria-label="대화 열기"[^>]*>\s*<img src="\/assets\/icons\/cat.svg"/);
  assert.match(app, /onNavigateChat: .*switchTab\("chat"/);
  assert.match(html, /id="tab-chat"/);
});

test("restart and memory open from another tab and lead back to it", () => {
  assert.match(app, /TAB_PARENT = \{ chat: "today", recovery: "today", memory: "status", share: "status", notify: "status" \}/);
  assert.match(html, /id="tab-recovery"[^>]*>\s*<button class="back-link" data-go-tab="today"/);
  assert.match(html, /id="tab-memory"[^>]*>\s*<button class="back-link" data-go-tab="status"/);
  assert.match(html, /id="tab-share"[^>]*>\s*<button class="back-link" data-go-tab="memory"/);
  assert.match(html, /id="tab-notify"[^>]*>\s*<button class="back-link" data-go-tab="status"/);
  assert.match(source("now-html.js"), /id="again"[^>]*>자꾸 막힌다면 <b>다시 시작하기/);
});

test("every button that opens a screen or a window has one to open", () => {
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  for (const [, tab] of html.matchAll(/data-(?:go-)?tab="([^"]+)"/g)) assert.ok(ids.has(`tab-${tab}`), tab);
  for (const [, id] of html.matchAll(/data-(?:open|close)-modal="([^"]+)"/g)) assert.ok(ids.has(id), id);
  // A missing element stops the whole app at the start, unless the code allows for it.
  for (const [, id] of app.matchAll(/\$\("([^"]+)"\)\.(?!\?)/g)) assert.ok(ids.has(id), id);
});

test("the chat has no microphone and no AI switch, and says which model costs money", () => {
  const chat = html.split('<section id="tab-chat"')[1].split("</section>")[0];
  assert.doesNotMatch(chat, /mic|음성|toggleAiChat/i);
  assert.match(chat, /Gemini 2\.5 Flash \(유료\)/);
  assert.match(html, /id="chatSettingsModal"[\s\S]*?id="toggleAiLifeMemories"[\s\S]*?id="chatAiCost"/);
});

test("the calendar, inbox and memos live in their own tabs", () => {
  const section = id => html.split(`<section id="${id}"`)[1].split(/<section id="tab-/)[0];
  assert.match(section("tab-calendar"), /id="calendarCard"/);
  assert.match(source("calendar-board.js"), /id="calendarViewToggle"/);
  assert.match(section("tab-memo"), /id="memoCard"[^>]*data-no-swipe="true"/);
  assert.doesNotMatch(section("tab-today"), /calendarCard|memoCard/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test("one purple theme, and the font that may not be redistributed stays out of the repository", () => {
  const css = source("styles.css");
  for (const file of [html, app, css]) assert.doesNotMatch(file, /data-theme|Dust Mist|Pretendard/);
  assert.match(css, /cdn\.jsdelivr\.net\/gh\/woffz\/b3@[0-9a-f]{40}\/PfStardust30/);
  assert.deepEqual(readdirSync(new URL("../public/assets/fonts/", import.meta.url)).sort(), ["OFL.txt", "button.woff2", "title.woff2"]);
});

test("the service worker lists files that exist", () => {
  for (const [, path] of source("sw.js").matchAll(/\["(\/[^"]+)", "/g)) {
    assert.ok(existsSync(new URL("../public" + path, import.meta.url)), path);
  }
});

test("the page asks for every module at once, and the worker keeps each of them", () => {
  const files = readdirSync(new URL("../public/", import.meta.url)).filter(f => f.endsWith(".js") && f !== "sw.js").sort();
  const early = [...html.matchAll(/rel="modulepreload" href="\/([^"]+)"/g)].map(m => m[1]).sort();
  // The garden is read when it is opened, not at the start.
  const later = files.filter(f => source("now-board.js").includes(`import("./${f}")`));
  assert.deepEqual(later, ["garden-board.js"]);
  assert.deepEqual(early, files.filter(f => !later.includes(f)));
  for (const file of files) assert.ok(source("sw.js").includes(`["/${file}"`), file);
});

test("the cover hides the app until its own data is there, and examples stay on this computer", () => {
  assert.match(html, /<html [^>]*data-boot/);
  assert.match(html, /<body>\s*<div id="boot"[\s\S]*?<a id="bootRetry"[^>]*href="\/"/);
  assert.match(app, /DEMO_HOST = \["localhost", "127\.0\.0\.1"\]\.includes\(location\.hostname\)/);
  assert.equal(app.match(/demoOn = true/g).length, 1);
  assert.match(app, /if \(DEMO_HOST\) \{\s*demoOn = true;/);
  assert.equal(app.match(/demoEvents: \(\) => \(demoOn \? state\.events : \[\]\)/g).length, 2);
});
