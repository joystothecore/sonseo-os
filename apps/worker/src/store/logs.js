// The audit trail, and which Telegram updates have already arrived.

import { generateId } from "./shared.js";

export function memoryLogs({ telegramUpdates, auditLogs }) {
  return {
    async recordTelegramUpdateOnce({ updateId }) {
      const key = String(updateId);
      if (telegramUpdates.has(key)) return { duplicate: true };
      telegramUpdates.add(key);
      return { duplicate: false };
    },

    async recordAudit({ layer, requestId, action, decision, code, queryHash = null, nowIso }) {
      auditLogs.push({
        id: generateId("aud"),
        layer,
        request_id: requestId,
        action,
        decision,
        code,
        query_hash: queryHash,
        created_at: nowIso
      });
    },

    getAuditLogs() {
      return auditLogs.map((a) => ({ ...a }));
    }
  };
}

export function d1Logs(db) {
  return {
    async recordTelegramUpdateOnce({ updateId, chatId, nowIso }) {
      const res = await db
        .prepare("INSERT OR IGNORE INTO telegram_updates (update_id, chat_id, received_at) VALUES (?, ?, ?)")
        .bind(String(updateId), String(chatId), nowIso)
        .run();
      if (Number(res?.meta?.changes ?? 0) === 0) return { duplicate: true };
      return { duplicate: false };
    },

    async recordAudit({ layer, requestId, action, decision, code, queryHash = null, nowIso }) {
      await db
        .prepare(
          "INSERT INTO audit_logs (id, layer, request_id, action, decision, code, query_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(generateId("aud"), layer, requestId, action, decision, code, queryHash, nowIso)
        .run();
    }
  };
}
