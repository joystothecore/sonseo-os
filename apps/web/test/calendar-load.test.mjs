import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (name) => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// The reading part of the calendar, with answers that arrive when the test says so.
function board() {
  const js = read("calendar-board.js");
  const code = js.slice(js.indexOf("  let asking"), js.indexOf("  let reloadTimer;"));
  const show = js.match(/    show\(\) \{\n([\s\S]*?)\n    \},/)[1];
  const waiting = [];
  const get = (path) => new Promise((done) => waiting.push({ path, done }));
  const answer = (part, data) => {
    const i = waiting.findIndex((w) => w.path.includes(part));
    waiting.splice(i, 1)[0].done(data);
    return new Promise((r) => setTimeout(r));
  };
  const made = new Function("get", `
    let view = "week", date = "2026-12-28", events = [], covered = null, done = [], plants = new Map();
    let trouble = "", seq = 0, writing = 0, moved = null, flash = null, draws = [];
    const connected = () => true, iso = () => "2026-12-28", step = (_, d) => d;
    const period = () => ({ from: date, to: date });
    const render = () => draws.push([events.length, done.length, trouble]);
    ${code}
    return { load, show() { ${show} }, draws, write: (on) => (writing = on), go: (d) => (date = d), covered: () => covered };
  `)(get);
  return { ...made, waiting, answer };
}

test("events are drawn as soon as they arrive, finished tasks follow", async () => {
  const b = board();
  b.load();
  await b.answer("/api/schedule", { events: [{}, {}] });
  assert.deepEqual(b.draws, [[2, 0, ""]]);
  await b.answer("/api/tasks/done", { tasks: [{ dueDate: "2026-12-28" }] });
  await b.answer("/api/now", { days: [] });
  assert.deepEqual(b.draws.at(-1), [2, 1, ""]);
});

test("a calendar that cannot be read says so, and finished tasks still show", async () => {
  const b = board();
  b.load();
  await b.answer("/api/schedule", null);
  assert.notEqual(b.draws[0][2], "");
  await b.answer("/api/tasks/done", { tasks: [{ dueDate: "2026-12-28" }] });
  await b.answer("/api/now", null);
  assert.equal(b.draws.at(-1)[1], 1);
});

test("an answer never undoes a move that is being saved", async () => {
  const b = board();
  b.load();
  await b.answer("/api/schedule", { events: [{}] });
  b.write(1);
  await b.answer("/api/tasks/done", { tasks: [{ dueDate: "2026-12-28" }] });
  await b.answer("/api/now", null);
  assert.deepEqual(b.draws, [[1, 0, ""]]);
});

test("opening the tab waits for the reading already under way, but not for other dates", async () => {
  const b = board();
  b.load();
  b.show();
  assert.equal(b.waiting.length, 3);
  b.go("2027-01-05"); // A day to come has no finished counts to ask for.
  b.show();
  assert.equal(b.waiting.length, 5);
  // The first answer is for dates that are no longer asked for.
  await b.answer("/api/schedule", { events: [{}] });
  assert.equal(b.covered(), null);
  b.show();
  assert.equal(b.waiting.length, 4, "the second reading is still under way");
});

test("the app reads the calendar once the first screen is there", () => {
  const js = read("app.js");
  const sync = js.slice(js.indexOf("async function syncWithBackend"), js.indexOf("// A tap on the name"));
  assert.match(sync, /first\.then\(\(\) => \{\s*uncover\(\);[\s\S]*?calendar\?\.load\(\)/);
});
