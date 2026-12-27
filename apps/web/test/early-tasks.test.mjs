import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (name) => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const answer = { ok: true, tasks: [], archived: [] };

// The page's own script, run with a made-up browser.
function openPage(hostname, reply = async () => Response.json(answer)) {
  const [, code] = read("index.html").match(/<script>([\s\S]*?earlyTasks[\s\S]*?)<\/script>/);
  const window = {}, asked = [];
  const fetch = (path) => {
    asked.push(path);
    return reply();
  };
  new Function("window", "location", "fetch", code)(window, { hostname }, fetch);
  return { window, asked };
}

function appFetch(window, now = 500) {
  const js = read("app-base.js");
  const from = js.indexOf("let earlyTasks");
  const code = js.slice(from, js.indexOf("export function formatMemoTimestampKst", from)).replace(/^export /gm, "");
  const asked = [];
  const fetch = async (path, opts) => {
    asked.push([path, opts.method ?? "GET"]);
    return Response.json({ ok: true, late: true });
  };
  const apiFetch = new Function("window", "state", "fetch", "performance", code + "\nreturn apiFetch;")(
    window, { apiBase: "", devJwt: "" }, fetch, { now: () => now });
  return { apiFetch, asked };
}

test("the page asks for the tasks before any module, and only on the real site", () => {
  const html = read("index.html");
  assert.ok(html.indexOf("earlyTasks") < html.indexOf("modulepreload"));
  assert.deepEqual(openPage("sonseo-os-web.pages.dev").asked, ["/api/tasks"]);
  assert.deepEqual(openPage("127.0.0.1").asked, []);
});

test("the app uses the early answer once, then asks again", async () => {
  const { apiFetch, asked } = appFetch(openPage("x.pages.dev").window);
  assert.deepEqual(await apiFetch("/api/tasks"), { ok: true, status: 200, data: answer });
  assert.deepEqual(asked, []);
  assert.equal((await apiFetch("/api/tasks")).data.late, true);
  assert.equal(asked.length, 1);
});

test("saving a task never takes the early answer", async () => {
  const { apiFetch, asked } = appFetch(openPage("x.pages.dev").window);
  await apiFetch("/api/tasks", { method: "POST" });
  assert.deepEqual(asked, [["/api/tasks", "POST"]]);
});

test("a failed or old early answer is asked for again", async () => {
  const lost = async () => { throw new TypeError("offline"); };
  const refused = async () => Response.json({ ok: false }, { status: 401 });
  for (const [reply, now] of [[lost, 500], [refused, 500], [undefined, 60_000]]) {
    const { apiFetch, asked } = appFetch(openPage("x.pages.dev", reply).window, now);
    assert.equal((await apiFetch("/api/tasks")).data.late, true);
    assert.equal(asked.length, 1);
  }
});
