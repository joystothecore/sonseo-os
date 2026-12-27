// Saving and finding memos.
export function makeMemos({ memoStore, now }) {
  async function saveMemo({ ownerId, content, kind = "memo", tags = [], sourceChannel = "web", idempotencyKey, title = null, x = null, y = null, color = null }) {
    const clean = String(content ?? "").trim();
    if (!clean && !title) {
      return { ok: false, code: "EMPTY_MEMO_CONTENT", memo: null };
    }
    const input = {
      ownerId,
      kind: kind === "idea" ? "idea" : "memo",
      content: clean,
      tags,
      sourceChannel,
      title,
      x,
      y,
      color,
      nowIso: new Date(now()).toISOString()
    };
    if (idempotencyKey) {
      if (typeof memoStore.saveMemoOnce !== "function") {
        return { ok: false, status: 503, code: "MEMO_RETRY_UNAVAILABLE" };
      }
      return memoStore.saveMemoOnce(input, idempotencyKey);
    }
    const memo = await memoStore.saveMemo(input);
    return { ok: true, code: "MEMO_SAVED", memo };
  }

  async function searchMemos({ ownerId, query = "", limit = 20 }) {
    const memos = await memoStore.searchMemos({ ownerId, query, limit });
    return { ok: true, query: String(query ?? ""), count: memos.length, items: memos };
  }

  return { saveMemo, searchMemos };
}
