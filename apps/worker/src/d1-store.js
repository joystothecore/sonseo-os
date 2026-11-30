/**
 * SONSEO OS — Cloudflare D1 Operational State Store (M1-01 / BL-101)
 *
 * Uses real Cloudflare D1 SQL queries when `env.DB` is bound (local wrangler dev / production),
 * and provides a contract-identical in-memory store for isolated unit tests.
 */

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function createInMemoryOperationalStore() {
  const sessions = new Map();
  const messages = [];
  const memos = [];
  const auditLogs = [];
  const usageEvents = [];

  return {
    backend: "in_memory",
    async ensureSession({ sessionId, ownerId, channel = "web", title = "", nowIso }) {
      const id = sessionId || generateId("sess");
      const existing = sessions.get(id);
      if (existing) {
        if (existing.owner_id !== ownerId) {
          const err = new Error("Session owner mismatch");
          err.code = "SESSION_FORBIDDEN";
          throw err;
        }
        existing.updated_at = nowIso;
        return structuredClone(existing);
      }
      const created = {
        id,
        owner_id: ownerId,
        channel,
        title: String(title).slice(0, 120),
        created_at: nowIso,
        updated_at: nowIso
      };
      sessions.set(id, created);
      return structuredClone(created);
    },

    async appendMessage({ sessionId, role, content, intent = "general", aiProvider = "deterministic", degraded = false, nowIso }) {
      const msg = {
        id: generateId("msg"),
        session_id: sessionId,
        role,
        content: String(content),
        intent,
        ai_provider: aiProvider,
        degraded: degraded ? 1 : 0,
        created_at: nowIso
      };
      messages.push(msg);
      return structuredClone(msg);
    },

    async getSessionWithMessages({ sessionId, ownerId }) {
      const session = sessions.get(sessionId);
      if (!session) return null;
      if (session.owner_id !== ownerId) {
        return { forbidden: true };
      }
      const sessionMessages = messages
        .filter((m) => m.session_id === sessionId)
        .map((m) => structuredClone(m));
      return { session: structuredClone(session), messages: sessionMessages };
    },

    async saveMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso }) {
      const memo = {
        id: generateId("memo"),
        owner_id: ownerId,
        kind,
        content: String(content),
        tags: Array.isArray(tags) ? tags.map(String) : [],
        source_channel: sourceChannel,
        created_at: nowIso
      };
      memos.unshift(memo);
      return structuredClone(memo);
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim().toLowerCase();
      return memos
        .filter((m) => m.owner_id === ownerId)
        .filter((m) => !q || m.content.toLowerCase().includes(q) || m.tags.some((t) => t.toLowerCase().includes(q)))
        .slice(0, limit)
        .map((m) => structuredClone(m));
    },

    async recordUsageEvent(event) {
      usageEvents.push({ ...event });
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

export function createD1OperationalStore(db) {
  return {
    backend: "cloudflare_d1",
    async ensureSession({ sessionId, ownerId, channel = "web", title = "", nowIso }) {
      const id = sessionId || generateId("sess");
      const existing = await db
        .prepare("SELECT id, owner_id, channel, title, created_at, updated_at FROM sessions WHERE id = ?")
        .bind(id)
        .first();

      if (existing) {
        if (existing.owner_id !== ownerId) {
          const err = new Error("Session owner mismatch");
          err.code = "SESSION_FORBIDDEN";
          throw err;
        }
        await db.prepare("UPDATE sessions SET updated_at = ? WHERE id = ?").bind(nowIso, id).run();
        return { ...existing, updated_at: nowIso };
      }

      const cleanTitle = String(title).slice(0, 120);
      await db
        .prepare(
          "INSERT INTO sessions (id, owner_id, channel, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, channel, cleanTitle, nowIso, nowIso)
        .run();

      return {
        id,
        owner_id: ownerId,
        channel,
        title: cleanTitle,
        created_at: nowIso,
        updated_at: nowIso
      };
    },

    async appendMessage({ sessionId, role, content, intent = "general", aiProvider = "deterministic", degraded = false, nowIso }) {
      const id = generateId("msg");
      const degInt = degraded ? 1 : 0;
      await db
        .prepare(
          "INSERT INTO messages (id, session_id, role, content, intent, ai_provider, degraded, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, sessionId, role, String(content), intent, aiProvider, degInt, nowIso)
        .run();
      return {
        id,
        session_id: sessionId,
        role,
        content: String(content),
        intent,
        ai_provider: aiProvider,
        degraded: degInt,
        created_at: nowIso
      };
    },

    async getSessionWithMessages({ sessionId, ownerId }) {
      const session = await db
        .prepare("SELECT id, owner_id, channel, title, created_at, updated_at FROM sessions WHERE id = ?")
        .bind(sessionId)
        .first();
      if (!session) return null;
      if (session.owner_id !== ownerId) {
        return { forbidden: true };
      }
      const res = await db
        .prepare(
          "SELECT id, session_id, role, content, intent, ai_provider, degraded, created_at FROM messages WHERE session_id = ? ORDER BY created_at ASC"
        )
        .bind(sessionId)
        .all();
      return { session, messages: res?.results || [] };
    },

    async saveMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso }) {
      const id = generateId("memo");
      const tagsList = Array.isArray(tags) ? tags.map(String) : [];
      await db
        .prepare(
          "INSERT INTO memos (id, owner_id, kind, content, tags_json, source_channel, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, kind, String(content), JSON.stringify(tagsList), sourceChannel, nowIso)
        .run();
      return {
        id,
        owner_id: ownerId,
        kind,
        content: String(content),
        tags: tagsList,
        source_channel: sourceChannel,
        created_at: nowIso
      };
    },

    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim();
      const clampedLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
      let res;
      if (q) {
        const escaped = q.replace(/[\\%_]/g, "\\$&");
        const pattern = `%${escaped}%`;
        res = await db
          .prepare(
            "SELECT id, owner_id, kind, content, tags_json, source_channel, created_at FROM memos WHERE owner_id = ? AND (content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\') ORDER BY created_at DESC LIMIT ?"
          )
          .bind(ownerId, pattern, pattern, clampedLimit)
          .all();
      } else {
        res = await db
          .prepare(
            "SELECT id, owner_id, kind, content, tags_json, source_channel, created_at FROM memos WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?"
          )
          .bind(ownerId, clampedLimit)
          .all();
      }
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        kind: row.kind,
        content: row.content,
        tags: (() => {
          try {
            return JSON.parse(row.tags_json || "[]");
          } catch {
            return [];
          }
        })(),
        source_channel: row.source_channel,
        created_at: row.created_at
      }));
    },

    async recordUsageEvent(event) {
      await db
        .prepare(
          "INSERT OR REPLACE INTO ai_usage_events (id, kst_day, kst_month, provider, model, kind, outcome, error_code, input_tokens, output_tokens, estimated_cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          event.id,
          event.kstDay,
          event.kstMonth,
          event.provider,
          event.model,
          event.kind,
          event.outcome,
          event.errorCode,
          event.inputTokens,
          event.outputTokens,
          event.estimatedCostUsd ?? 0,
          event.at
        )
        .run();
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
