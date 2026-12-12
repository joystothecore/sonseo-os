import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

function loadWebMemoHandlers() {
  const appPath = path.resolve("apps/web/public/app.js");
  const src = fs.readFileSync(appPath, "utf8");
  const start1 = src.indexOf("const memoAttempts = new WeakMap();");
  const end1 = src.indexOf("function renderMemoArchiveModal()");
  const start2 = src.indexOf("async function openMemoArchiveModal()");
  const end2 = src.indexOf("function renderChatAiControls(");
  assert.ok(start1 > 0 && end1 > start1 && start2 > 0 && end2 > start2, "memo handler slices must exist in apps/web/public/app.js");

  const snippet = [
    src.slice(start1, end1),
    src.slice(start2, end2),
    "globalThis.__exports = { submitMemo, loadSavedMemos, openMemoArchiveModal, setHadLive: v => { hadLiveConnection = v; } };"
  ].join("\n");

  let fetchImpl = async () => ({ ok: true, status: 200, data: { items: [] } });
  const toasts = [];
  let timetableRenders = 0;
  let archiveRenders = 0;
  let uuidSeq = 0;
  const state = { liveConnected: true, savedMemos: [] };
  const elements = {
    memoArchiveModal: { open: false, showModal() { this.open = true; } }
  };

  const ctx = {
    state,
    crypto: { randomUUID: () => `syn-uuid-${++uuidSeq}` },
    $: (id) => elements[id] || null,
    showToast: (msg) => toasts.push(msg),
    renderTimetable: () => { timetableRenders += 1; },
    renderMemoArchiveModal: () => { archiveRenders += 1; },
    apiFetch: (...args) => fetchImpl(...args),
    WeakMap,
    Date,
    Array
  };
  vm.runInNewContext(snippet, ctx);
  return {
    ...ctx.__exports,
    state,
    toasts,
    elements,
    getRenders: () => ({ timetableRenders, archiveRenders }),
    setFetch: (fn) => { fetchImpl = fn; }
  };
}

test("N-02: submitMemo alerts user when post-save GET /api/memos fails (500, 503, network, malformed)", async () => {
  const failureModes = [
    { name: "HTTP 500", get: async () => ({ ok: false, status: 500, data: { ok: false, code: "INTERNAL_FAIL_CLOSED" } }) },
    { name: "HTTP 503", get: async () => ({ ok: false, status: 503, data: {} }) },
    { name: "network error", get: async () => { throw new TypeError("Failed to fetch"); } },
    { name: "malformed JSON", get: async () => ({ ok: true, status: 200, data: { ok: true } }) }
  ];

  for (const mode of failureModes) {
    const h = loadWebMemoHandlers();
    h.setFetch(async (_path, opts) => {
      if (opts?.method === "POST") {
        return { ok: true, status: 201, data: { ok: true, memo: { id: "memo_saved_1" } } };
      }
      return mode.get();
    });
    const input = { value: `synthetic ${mode.name}` };
    await h.submitMemo(input, null);
    assert.equal(input.value, "", `${mode.name}: saved draft input should clear`);
    assert.deepEqual(h.toasts, [
      "메모가 저장되었습니다.",
      "메모는 저장됐지만 목록을 새로 불러오지 못했습니다."
    ], `${mode.name}: should notify user that list refresh failed`);
  }
});

test("N-02: submitMemo preserves input, reuses idempotency key on retry, guards concurrent edits and disconnected mode", async () => {
  const h = loadWebMemoHandlers();
  const keys = [];
  let postCount = 0;

  // 1. POST failure preserves input and reuses the same Idempotency-Key on retry
  h.setFetch(async (_path, opts) => {
    if (opts?.method === "POST") {
      postCount += 1;
      keys.push(opts.headers["Idempotency-Key"]);
      if (postCount === 1) return { ok: false, status: 500, data: { ok: false, code: "TEMP_ERR" } };
      return { ok: true, status: 201, data: { ok: true, memo: { id: "memo_retry_ok" } } };
    }
    return { ok: true, status: 200, data: { items: [{ id: "memo_retry_ok", content: "retry draft" }] } };
  });

  const input = { value: "retry draft" };
  await h.submitMemo(input, { id: "ev_1", summary: "일정" });
  assert.equal(input.value, "retry draft");
  assert.deepEqual(h.toasts, ["메모 저장 실패 (TEMP_ERR)"]);

  await h.submitMemo(input, { id: "ev_1", summary: "일정" });
  assert.equal(keys[0], keys[1]);
  assert.equal(input.value, "");
  assert.equal(h.state.savedMemos.length, 1);

  // 2. Concurrent edit while POST is in-flight must not be wiped
  h.toasts.length = 0;
  const editInput = { value: "first text" };
  h.setFetch(async (_path, opts) => {
    if (opts?.method === "POST") {
      editInput.value = "typed while saving";
      return { ok: true, status: 201, data: { ok: true, memo: { id: "memo_2" } } };
    }
    return { ok: true, status: 200, data: { items: [] } };
  });
  await h.submitMemo(editInput, null);
  assert.equal(editInput.value, "typed while saving");

  // 3. Disconnected after prior live session must never fall back to fake demo save
  h.toasts.length = 0;
  h.setHadLive(true);
  h.state.liveConnected = false;
  const offlineInput = { value: "offline draft" };
  await h.submitMemo(offlineInput, null);
  assert.equal(offlineInput.value, "offline draft");
  assert.deepEqual(h.toasts, ["연결이 끊겨 메모를 저장하지 못했습니다. 연결 후 다시 시도해 주세요."]);

  // 4. openMemoArchiveModal notifies on GET failure
  h.toasts.length = 0;
  h.state.liveConnected = true;
  h.setFetch(async () => ({ ok: false, status: 401, data: { ok: false, code: "AUTH_TOKEN_EXPIRED" } }));
  await h.openMemoArchiveModal();
  assert.deepEqual(h.toasts, ["메모 목록을 새로 불러오지 못했습니다."]);
});
