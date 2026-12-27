// Ids for new rows, and the log of who asked for what.
import { queryHash12 } from "../validation.js";

export function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function makeRecords({ now, sheets }) {
  async function appendAudit({ action, decision, code, queryText = "", itemCount = 0 }) {
    const qHash = queryText ? await queryHash12(queryText) : null;
    sheets.AUDIT_LOG.push({
      audit_id: generateId("aud"),
      action,
      decision,
      code,
      query_hash: qHash,
      item_count: itemCount,
      at: new Date(now()).toISOString()
    });
  }

  return { appendAudit };
}
