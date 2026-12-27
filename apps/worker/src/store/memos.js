// Memos and where they sit on the memo board.

import { sha256Hex } from "@sonseo/google-bridge";
import { generateId, safeParseJson, nextTimestamp, versionConflict } from "./shared.js";

function memoFromRow(row) {
  return {
    id: row.id,
    owner_id: row.owner_id,
    kind: row.kind,
    content: row.content,
    tags: safeParseJson(row.tags_json || "[]", []),
    source_channel: row.source_channel,
    created_at: row.created_at,
    updated_at: row.updated_at ?? row.created_at,
    title: row.title ?? null,
    board_x: row.board_x ?? null,
    board_y: row.board_y ?? null,
    color: row.color ?? null,
    links: safeParseJson(row.links_json || "[]", [])
  };
}

// The title joins only when there is one, so keys used before titles existed still match.
async function memoFingerprint({ kind, content, tags, sourceChannel, title }) {
  return sha256Hex(JSON.stringify([kind, content, tags, sourceChannel, ...(title ? [title] : [])]));
}

function memoReplay(memo, originalHash, hash) {
  if (originalHash !== hash) return { ok: false, status: 409, code: "MEMO_KEY_CONFLICT" };
  return { ok: true, status: 200, code: "MEMO_REPLAYED", memo };
}

function memoEditError(row, ownerId, expectedUpdatedAt) {
  if (!row || row.deleted_at) return { ok: false, status: 404, code: "MEMO_NOT_FOUND" };
  if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "MEMO_FORBIDDEN" };
  if ((row.updated_at ?? row.created_at) !== expectedUpdatedAt) return versionConflict();
}

function makeMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso,
  title = null, x = null, y = null, color = null }) {
  return {
    id: generateId("memo"), owner_id: ownerId, kind, content: String(content),
    tags: Array.isArray(tags) ? tags.map(String) : [], source_channel: sourceChannel,
    created_at: nowIso, updated_at: nowIso,
    title: title || null, board_x: x, board_y: y, color, links: []
  };
}

const MEMO_LIMIT = 1000;
const linkText = (title) => `[[${title}]]`;
// Only the fields that were sent change.
function memoChange(row, { content = row.content, title = row.title ?? null, links }) {
  return { content, title, links_json: links ? JSON.stringify(links) : row.links_json ?? null };
}

export function memoryMemos({ memos, memoRequests }) {
  return {
    async saveMemo(input) {
      const memo = makeMemo(input);
      memos.unshift(memo);
      return structuredClone(memo);
    },

    async saveMemoOnce(input, key) {
      const ownerKey = JSON.stringify([input.ownerId, key]);
      const hash = await memoFingerprint(input);
      const prior = memoRequests.get(ownerKey);
      if (prior) {
        const memo = memos.find(item => item.id === prior.id && item.owner_id === input.ownerId);
        return memoReplay(structuredClone(memo), prior.hash, hash);
      }
      // No await between the key check and both writes.
      const memo = makeMemo(input);
      memos.unshift(memo);
      memoRequests.set(ownerKey, { id: memo.id, hash });
      return { ok: true, status: 201, code: "MEMO_SAVED", memo: structuredClone(memo) };
    },

    async updateMemo({ ownerId, memoId, expectedUpdatedAt, relinkFrom, relinkTo, nowIso, ...fields }) {
      const memo = memos.find(item => item.id === memoId);
      const error = memoEditError(memo, ownerId, expectedUpdatedAt);
      if (error) return error;
      const next = memoChange(memo, fields);
      memo.content = next.content;
      memo.title = next.title;
      if (fields.links) memo.links = [...fields.links];
      memo.updated_at = nextTimestamp(expectedUpdatedAt, nowIso);
      const name = memo.title || relinkTo;
      if (relinkFrom && name) {
        for (const other of memos) {
          if (other.owner_id !== ownerId || other.id === memoId || other.deleted_at) continue;
          if (!other.content.includes(linkText(relinkFrom))) continue;
          other.content = other.content.replaceAll(linkText(relinkFrom), () => linkText(name));
          other.updated_at = nextTimestamp(other.updated_at, nowIso);
        }
      }
      return { ok: true, memo: memoFromRow({ ...memo, links_json: JSON.stringify(memo.links ?? []), tags_json: JSON.stringify(memo.tags) }) };
    },

    async placeMemos({ ownerId, items, onlyEmpty }) {
      for (const { id, x, y, color } of items) {
        const memo = memos.find((m) => m.id === id && m.owner_id === ownerId && !m.deleted_at);
        if (!memo || (onlyEmpty && memo.board_x != null)) continue;
        Object.assign(memo, { board_x: x, board_y: y, color: memo.color ?? color ?? null });
      }
    },

    async paintMemo({ ownerId, memoId, color }) {
      const memo = memos.find((m) => m.id === memoId && m.owner_id === ownerId && !m.deleted_at);
      if (memo) memo.color = color;
      return !!memo;
    },

    async setMemoDeleted({ ownerId, memoId, deletedAt }) {
      const memo = memos.find((m) => m.id === memoId && m.owner_id === ownerId);
      if (!memo) return false;
      memo.deleted_at = deletedAt;
      return true;
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim().toLowerCase();
      return memos
        .filter((m) => m.owner_id === ownerId && !m.deleted_at)
        .filter((m) => !q || [m.title ?? "", m.content, ...m.tags].some((t) => t.toLowerCase().includes(q)))
        .slice(0, limit)
        .map(({ deleted_at, ...m }) => structuredClone(m));
    }
  };
}

export function d1Memos(db) {
  const insertMemo = (memo, key, hash) => db.prepare(
    `INSERT INTO memos (id, owner_id, kind, content, tags_json, source_channel, created_at,
      updated_at, idempotency_key, request_hash, title, board_x, board_y, color)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, idempotency_key) DO NOTHING`
  ).bind(memo.id, memo.owner_id, memo.kind, memo.content, JSON.stringify(memo.tags), memo.source_channel,
    memo.created_at, memo.updated_at, key, hash, memo.title, memo.board_x, memo.board_y, memo.color);

  return {
    async saveMemo(input) {
      const memo = makeMemo(input);
      await insertMemo(memo, null, null).run();
      return memo;
    },

    async saveMemoOnce(input, key) {
      const memo = makeMemo(input);
      const hash = await memoFingerprint(input);
      const result = await insertMemo(memo, key, hash).run();
      if (result.meta.changes === 1) return { ok: true, status: 201, code: "MEMO_SAVED", memo };
      const prior = await db.prepare("SELECT * FROM memos WHERE owner_id = ? AND idempotency_key = ?")
        .bind(input.ownerId, key).first();
      if (!prior) throw new Error("Memo replay unavailable");
      return memoReplay(memoFromRow(prior), prior.request_hash, hash);
    },

    async updateMemo({ ownerId, memoId, expectedUpdatedAt, relinkFrom, relinkTo, nowIso, ...fields }) {
      const row = await db.prepare("SELECT * FROM memos WHERE id = ?").bind(memoId).first();
      const error = memoEditError(row, ownerId, expectedUpdatedAt);
      if (error) return error;
      const updatedAt = nextTimestamp(expectedUpdatedAt, nowIso);
      const next = memoChange(row, fields);
      const result = await db.prepare(
        `UPDATE memos SET content = ?, title = ?, links_json = ?, updated_at = ?
         WHERE id = ? AND owner_id = ? AND deleted_at IS NULL AND COALESCE(updated_at, created_at) = ?`
      ).bind(next.content, next.title, next.links_json, updatedAt, memoId, ownerId, expectedUpdatedAt).run();
      if (result.meta.changes !== 1) return versionConflict();
      const name = next.title || relinkTo;
      if (relinkFrom && name) {
        const from = linkText(relinkFrom);
        await db.prepare(
          `UPDATE memos SET content = replace(content, ?, ?),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', max(julianday(?), julianday(COALESCE(updated_at, created_at)) + 0.00000002))
           WHERE owner_id = ? AND id <> ? AND deleted_at IS NULL AND instr(content, ?) > 0`
        ).bind(from, linkText(name), nowIso, ownerId, memoId, from).run();
      }
      return { ok: true, memo: memoFromRow({ ...row, ...next, updated_at: updatedAt }) };
    },

    // Where a memo sits is not part of its text, so this never touches updated_at.
    async placeMemos({ ownerId, items, onlyEmpty }) {
      await db.batch(items.map(({ id, x, y, color }) => db.prepare(
        `UPDATE memos SET board_x = ?, board_y = ?, color = COALESCE(color, ?)
         WHERE id = ? AND owner_id = ? AND deleted_at IS NULL${onlyEmpty ? " AND board_x IS NULL" : ""}`
      ).bind(x, y, color ?? null, id, ownerId)));
    },

    async paintMemo({ ownerId, memoId, color }) {
      const result = await db.prepare("UPDATE memos SET color = ? WHERE id = ? AND owner_id = ? AND deleted_at IS NULL")
        .bind(color, memoId, ownerId).run();
      return result.meta.changes === 1;
    },

    async setMemoDeleted({ ownerId, memoId, deletedAt }) {
      const result = await db.prepare("UPDATE memos SET deleted_at = ? WHERE id = ? AND owner_id = ?")
        .bind(deletedAt, memoId, ownerId).run();
      return result.meta.changes === 1;
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const pattern = `%${String(query ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
      const res = await db
        .prepare(
          `SELECT * FROM memos WHERE owner_id = ? AND deleted_at IS NULL
             AND (content LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')
           ORDER BY created_at DESC LIMIT ?`
        )
        .bind(ownerId, pattern, pattern, pattern, Math.min(Math.max(1, Number(limit) || 20), MEMO_LIMIT))
        .all();
      return (res?.results || []).map(memoFromRow);
    }
  };
}
