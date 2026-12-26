import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { extractMemoCandidates } from "@sonseo/core";
import { createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { verifyRestore } from "../../../scripts/verify-restore.mjs";
import { createWorkerApp } from "../src/app.js";
import { createD1OperationalStore, createInMemoryOperationalStore } from "../src/d1-store.js";
import { signDevJwtHs256 } from "../src/security.js";

const KEY = "synthetic-memo-board-key-2026-12-26";
const OWNER = "owner@sonseo.test";

function d1(before) {
  const sqlite = new DatabaseSync(":memory:");
  const dir = path.resolve("apps/worker/migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (f.startsWith("0013_")) before?.(sqlite);
    sqlite.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  const runner = (stmt, args) => ({
    all: async () => ({ success: true, results: stmt.all(...args).map((r) => ({ ...r })) }),
    first: async () => stmt.get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(stmt.run(...args).changes) } })
  });
  return {
    prepare: (sql) => {
      const stmt = sqlite.prepare(sql);
      return { bind: (...args) => runner(stmt, args), ...runner(stmt, []) };
    },
    batch: (list) => Promise.all(list.map((s) => s.all()))
  };
}

async function setup(mode, before) {
  const s = { ms: Date.parse("2026-12-26T01:00:00Z") };
  const store = mode === "d1" ? createD1OperationalStore(d1(before)) : createInMemoryOperationalStore();
  s.google = createSyntheticCalendarTasks();
  const app = createWorkerApp({ now: () => s.ms, store, calendarTasks: s.google });
  const env = { APP_ENV: "development", AUTH_MODE: "strict", OWNER_ALLOWED_EMAIL: OWNER, DEV_JWT_HS256_SECRET: KEY,
    AI_PROVIDER: "deterministic", EXTERNAL_SEND_ENABLED: "false", TELEGRAM_SEND_ENABLED: "false", EMERGENCY_KILL_SWITCH: "false" };
  s.req = async (method, url, body, headers) => {
    const sec = Math.floor(s.ms / 1000);
    const token = await signDevJwtHs256({ email: OWNER, iat: sec - 60, exp: sec + 3600 }, KEY);
    const res = await app.fetch(new Request("https://api.test/api/" + url, {
      method, headers: { "content-type": "application/json", "Cf-Access-Jwt-Assertion": token, ...headers },
      body: body && JSON.stringify(body)
    }), env);
    return { status: res.status, data: await res.json() };
  };
  s.add = async (body) => (await s.req("POST", "memos", body)).data.memo;
  s.list = async () => (await s.req("GET", "memos")).data.items;
  s.get = async (id) => (await s.list()).find((m) => m.id === id);
  return s;
}

for (const mode of ["d1", "memory"]) {
  test("a memo keeps its title, place and colour, and moving leaves its text alone: " + mode, async () => {
    const s = await setup(mode);
    const m = await s.add({ title: " 견본  [[제목]] ", content: "- [ ] 하나", x: 10, y: -20, color: 2 });
    assert.deepEqual([m.title, m.board_x, m.board_y, m.color, m.links], ["견본 제목", 10, -20, 2, []]);
    s.ms += 1000;
    assert.equal((await s.req("POST", "memos/places", { items: [{ id: m.id, x: 300, y: 40 }] })).status, 200);
    const moved = await s.get(m.id);
    assert.deepEqual([moved.board_x, moved.board_y, moved.color], [300, 40, 2]);
    assert.equal(moved.updated_at, m.updated_at);
    assert.equal(moved.content, "- [ ] 하나");
    await s.req("POST", "memos/places", { only_empty: true, items: [{ id: m.id, x: 0, y: 0, color: 1 }] });
    assert.equal((await s.get(m.id)).board_x, 300);
    for (const items of [[], [{ id: m.id, x: 1.5, y: 0 }], [{ id: "x", x: 1, y: 0 }], [null]]) {
      assert.equal((await s.req("POST", "memos/places", { items })).status, 400);
    }
  });

  test("a title alone is enough, and nothing at all is refused: " + mode, async () => {
    const s = await setup(mode);
    const m = await s.add({ title: "제목만", content: "" });
    assert.equal(m.content, "");
    assert.equal((await s.req("POST", "memos", { title: " ", content: " " })).status, 400);
    const edit = (body) => s.req("PATCH", "memos/" + m.id, { expected_updated_at: m.updated_at, ...body });
    assert.equal((await edit({ content: "", title: "" })).status, 400);
    assert.equal((await edit({})).status, 400);
    assert.equal((await edit({ content: "본문", title: "제목만" })).data.memo.content, "본문");
  });

  test("an edit changes only what was sent and refuses an old version: " + mode, async () => {
    const s = await setup(mode);
    const a = await s.add({ title: "가", content: "원문" });
    const b = await s.add({ title: "나", content: "" });
    const linked = await s.req("PATCH", "memos/" + a.id, { links: [b.id, b.id, a.id], expected_updated_at: a.updated_at });
    assert.deepEqual(linked.data.memo.links, [b.id]);
    assert.equal(linked.data.memo.content, "원문");
    const old = await s.req("PATCH", "memos/" + a.id, { content: "덮어쓰기", expected_updated_at: a.updated_at });
    assert.equal(old.data.code, "VERSION_CONFLICT");
    const next = await s.req("PATCH", "memos/" + a.id, { content: "고침", expected_updated_at: linked.data.memo.updated_at });
    assert.deepEqual([next.data.memo.title, next.data.memo.links], ["가", [b.id]]);
    assert.deepEqual((await s.get(a.id)).links, [b.id]);
    assert.equal((await s.req("PATCH", "memos/" + a.id, { links: ["x"], expected_updated_at: "z" })).status, 400);
  });

  test("a new title follows into the memos that point to it: " + mode, async () => {
    const s = await setup(mode);
    const a = await s.add({ title: "옛 제목", content: "" });
    const b = await s.add({ title: "다른 것", content: "앞\n[[옛 제목]] 뒤 [[옛 제목 둘]]" });
    await s.req("PATCH", "memos/" + a.id, { title: "새 $& 제목", relink_from: "옛 제목", expected_updated_at: a.updated_at });
    const after = await s.get(b.id);
    assert.equal(after.content, "앞\n[[새 $& 제목]] 뒤 [[옛 제목 둘]]");
    assert.ok(after.updated_at > b.updated_at);
    assert.match(after.updated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal((await s.req("PATCH", "memos/" + b.id, { content: "또", expected_updated_at: after.updated_at })).status, 200);
    // Without a title of its own a memo is called by its first line, which the screen works out.
    const c = await s.add({ content: "장보기\n우유" });
    const d = await s.add({ content: "[[장보기]] 전에" });
    assert.equal((await s.req("PATCH", "memos/" + c.id, { content: "마트\n우유", relink_from: "장보기", relink_to: " ", expected_updated_at: c.updated_at })).status, 400);
    await s.req("PATCH", "memos/" + c.id, { content: "마트\n우유", relink_from: "장보기", relink_to: "마트", expected_updated_at: c.updated_at });
    assert.equal((await s.get(d.id)).content, "[[마트]] 전에");
    assert.equal((await s.get(c.id)).title, null);
  });

  test("a chosen colour is kept without touching the text's version: " + mode, async () => {
    const s = await setup(mode);
    const m = await s.add({ content: "색", x: 5, y: 6, color: 1 });
    const paint = (id, color) => s.req("POST", "memos/places", { paint: { id, color } });
    assert.equal((await paint(m.id, 3)).status, 200);
    assert.deepEqual(await s.get(m.id), { ...m, color: 3 });
    for (const bad of [-1, 9, 1.5, null, "2"]) assert.equal((await paint(m.id, bad)).status, 400);
    assert.equal((await paint("memo_none", 1)).status, 404);
    await s.req("DELETE", "memos/" + m.id);
    assert.equal((await paint(m.id, 1)).status, 404);
  });

  test("a memo thrown away is hidden, cannot change and comes back whole: " + mode, async () => {
    const s = await setup(mode);
    const m = await s.add({ title: "버릴 것", content: "내용", x: 5, y: 6 });
    assert.equal((await s.req("DELETE", "memos/" + m.id)).status, 200);
    assert.deepEqual(await s.list(), []);
    assert.equal((await s.req("PATCH", "memos/" + m.id, { content: "x", expected_updated_at: m.updated_at })).status, 404);
    assert.equal((await s.req("POST", `memos/${m.id}/restore`)).status, 200);
    assert.deepEqual(await s.get(m.id), m);
    assert.equal((await s.req("DELETE", "memos/memo_none")).status, 404);
    assert.equal((await s.req("GET", `memos/${m.id}/restore`)).status, 405);
  });

  test("the list holds every memo, and search reads titles too: " + mode, async () => {
    const s = await setup(mode);
    for (let i = 0; i < 130; i++) await s.add({ title: "번호 " + i, content: "같은 글" });
    assert.equal((await s.list()).length, 130);
    assert.equal((await s.req("GET", "memos?q=" + encodeURIComponent("번호 77"))).data.items.length, 1);
  });

  test("one press puts what was found into Google, once: " + mode, async () => {
    const s = await setup(mode);
    const text = "내일 오후 3시에 견본 검토 미팅 잡기.\n- [ ] 견본 케이블";
    assert.equal((await s.req("POST", "proactive/extract/memo", { text })).status, 403);
    const find = async () => (await s.req("POST", "proactive/extract/memo", { source_access_approved: true, text })).data.candidates;
    const [plan, task] = await find();
    assert.deepEqual((await find()).map((c) => c.id), [plan.id, task.id]);
    const put = (c, more) => s.req("POST", `proactive/candidates/${c.id}/review`, { decision: "approve", register: true, ...more });
    assert.equal((await put(plan, { due_time_kst: "" })).data.code, "SCHEDULE_TIME_REQUIRED");
    assert.equal((await put(plan)).data.code, "APPROVAL_EXECUTED");
    assert.equal((await put(plan)).status, 409);
    assert.equal((await put(task)).data.code, "APPROVAL_EXECUTED");
    const added = (await s.google.listOpenTasks()).filter((t) => t.title === "견본 케이블");
    assert.equal(added.length, 1);
    assert.ok(!added[0].notes);
    const states = (await s.req("GET", "proactive/candidates")).data.candidates.map((c) => c.registration.state);
    assert.deepEqual(states, ["done", "done"]);
    assert.deepEqual((await s.req("GET", "approvals?status=pending")).data.items, []);
  });

  test("a refused write is reported as not added: " + mode, async () => {
    const s = await setup(mode);
    s.google.addApprovedTask = async () => ({ ok: false, code: "GOOGLE_TASKS_WRITE_FORBIDDEN" });
    const [c] = (await s.req("POST", "proactive/extract/memo", { source_access_approved: true, text: "- [ ] 견본" })).data.candidates;
    const res = await s.req("POST", `proactive/candidates/${c.id}/review`, { decision: "approve", register: true });
    assert.equal(res.data.ok, false);
    assert.equal((await s.req("GET", "proactive/candidates")).data.candidates[0].registration.state, "none");
  });
}

test("what is found in a memo: boxes, sentences, dates and times", () => {
  const find = (text) => {
    const r = extractMemoCandidates({ text, sourceAccessApproved: true, kstDate: "2026-12-25" });
    return r.candidates.map((c) => [c.candidate_type[0], c.title, c.due_date_kst, c.due_time_kst].join("|"));
  };
  assert.deepEqual(find("# 준비 확인\n- [x] 끝난 연락\n- [ ] 케이블\n그냥 적은 말이다\n[[회의 준비]]"), ["t|케이블||"]);
  assert.deepEqual(find("금요일까지 자료 보내기. 내일모레 3시 치과 예약"), ["t|자료 보내기|2027-01-01|", "s|치과 예약|2026-12-27|15:00"]);
  assert.deepEqual(find("1월 3일 오전 10시 반에 회의"), ["s|회의|2027-01-03|10:30"]);
  assert.deepEqual(find("필요 서류 제출하기"), ["t|필요 서류 제출하기||"]);
  assert.deepEqual(find("3시간 동안 자료 정리"), ["t|3시간 동안 자료 정리||"]);
  assert.deepEqual(find("2월 30일 방문"), ["t|방문||"]);
  assert.deepEqual(find("밤 11시에 전화하기"), ["t|전화하기||23:00"]);
  assert.equal(find(Array.from({ length: 30 }, (_, i) => `- [ ] 할 것 ${i}`).join("\n")).length, 20);
  assert.equal(extractMemoCandidates({ text: "비밀번호: abcd1234 확인", sourceAccessApproved: true }).code, "SECRET_CONTENT_BLOCKED");
});

test("memos and backups from before the board still open", async () => {
  const at = "2026-12-20T01:00:00.000Z";
  const s = await setup("d1", (db) => db.prepare("INSERT INTO memos (id,owner_id,content,created_at) VALUES (?,?,?,?)").run("memo_old", OWNER, "첫 줄\n둘째 줄", at));
  const [old] = await s.list();
  assert.deepEqual([old.title, old.board_x, old.content, old.updated_at], [null, null, "첫 줄\n둘째 줄", at]);
  await s.req("POST", "memos/places", { only_empty: true, items: [{ id: old.id, x: 1, y: 2, color: 3 }] });
  assert.equal((await s.get(old.id)).color, 3);

  const { sha256Hex } = await import("@sonseo/google-bridge");
  const raw = JSON.stringify((await s.req("GET", "backup/export")).data);
  verifyRestore(raw).close();
  const { envelope_sha256, ...snapshot } = JSON.parse(raw);
  for (const k of ["title", "board_x", "board_y", "color", "links_json", "deleted_at"]) delete snapshot.data.memos[0][k];
  snapshot.checksum_sha256 = await sha256Hex(JSON.stringify(snapshot.data));
  const before = JSON.stringify({ ...snapshot, envelope_sha256: await sha256Hex(JSON.stringify(snapshot)) });
  verifyRestore(before).close();
});
