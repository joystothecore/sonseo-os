import assert from "node:assert/strict";
import test from "node:test";
import { addDraft } from "../public/memo-draft.js";

// A memo that is open for writing, with a server that answers when the test says so.
function open() {
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  const memo = { id: "memo_1", title: "견본", content: "처음", updated_at: "v0", links: [] };
  const box = { nb: { value: "처음" }, cmsg: { hidden: true } };
  const hub = {
    $: (id) => box[id],
    connected: () => true,
    demo: () => false,
    onChange() {},
    online: () => true,
    open: memo.id,
    memos: [memo],
    get: (id) => hub.memos.find((m) => m.id === id),
    queue: (job) => job(),
    say(text) {
      hub.said = text;
      box.cmsg.hidden = false;
    },
    shut() {
      hub.open = null;
      hub.draft = null;
    },
    call: (path, method, body) => new Promise((done) => sent.push({
      content: body.content,
      from: body.expected_updated_at,
      ok: () => done({ ok: true, data: { memo: { ...memo, content: body.content, updated_at: `v${sent.length}` } } }),
      fail: () => done({ ok: false, status: 500, code: "" }),
    })),
  };
  const sent = [];
  addDraft(hub);
  const type = (text) => {
    hub.begin();
    box.nb.value = text;
    hub.keep();
  };
  return { hub, memo, sent, type };
}
const settle = () => new Promise((done) => setImmediate(done));

test("what is typed while a memo is being saved is saved by the next press", async () => {
  const { hub, memo, sent, type } = open();
  type("먼저 쓴 글");
  const first = hub.save();
  type("먼저 쓴 글 그리고 더");
  const second = hub.save();
  sent[0].ok();
  await settle();
  assert.deepEqual(sent.map(({ content, from }) => [content, from]), [["먼저 쓴 글", "v0"], ["먼저 쓴 글 그리고 더", "v1"]]);
  assert.equal(hub.open, memo.id, "stays open until the rest is saved");
  assert.equal(hub.said, undefined);
  sent[1].ok();
  await Promise.all([first, second]);
  assert.equal(memo.content, "먼저 쓴 글 그리고 더");
  assert.equal(hub.open, null);
  assert.equal(hub.said, "저장했어요");
});

test("closing the app while a memo is being saved sends the rest too", async () => {
  const { hub, sent, type } = open();
  type("먼저 쓴 글");
  hub.save();
  type("먼저 쓴 글 그리고 더");
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  sent[0].ok();
  await settle();
  assert.equal(sent[1]?.content, "먼저 쓴 글 그리고 더");
  sent[1].ok();
  await settle();
  assert.equal(hub.draft.body, "먼저 쓴 글 그리고 더");
});

test("pressing save twice sends the memo once", async () => {
  const { hub, sent, type } = open();
  type("한 번만");
  const both = [hub.save(), hub.save()];
  sent[0].ok();
  await Promise.all(both);
  assert.equal(sent.length, 1);
  assert.equal(hub.open, null);
});

test("a save that failed is not sent again by a press that was waiting for it", async () => {
  const { hub, memo, sent, type } = open();
  type("먼저 쓴 글");
  const first = hub.save();
  type("먼저 쓴 글 그리고 더");
  const second = hub.save();
  sent[0].fail();
  await Promise.all([first, second]);
  assert.equal(sent.length, 1);
  assert.equal(hub.open, memo.id);
  assert.equal(hub.draft.body, "먼저 쓴 글 그리고 더");
  assert.match(hub.said, /저장하지 못했어요/);
});
