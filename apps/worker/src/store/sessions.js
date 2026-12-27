// Chat sessions and their messages.

import { generateId } from "./shared.js";

export function memorySessions({ sessions, messages }) {
  return {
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

    async getRecentMessages({ sessionId, ownerId, limit = 8 }) {
      const session = sessions.get(sessionId);
      if (!session || session.owner_id !== ownerId) return [];
      const clamped = Math.min(Math.max(1, Number(limit) || 8), 30);
      return messages
        .filter((m) => m.session_id === sessionId)
        .slice(-clamped)
        .map((m) => structuredClone(m));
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

    async getLatestSessionWithMessages({ ownerId, channel = "web", limit = 30 }) {
      const mine = [...sessions.values()]
        .filter((s) => s.owner_id === ownerId && (!channel || s.channel === channel))
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      if (mine.length === 0) return null;
      const latest = mine[0];
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 100);
      const msgs = messages
        .filter((m) => m.session_id === latest.id)
        .slice(-clamped)
        .map((m) => structuredClone(m));
      return { session: structuredClone(latest), messages: msgs };
    }
  };
}

export function d1Sessions(db) {
  return {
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

    async getRecentMessages({ sessionId, ownerId, limit = 8 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 8), 30);
      const res = await db
        .prepare(
          "SELECT m.id, m.session_id, m.role, m.content, m.intent, m.ai_provider, m.degraded, m.created_at FROM messages m INNER JOIN sessions s ON s.id = m.session_id WHERE m.session_id = ? AND s.owner_id = ? ORDER BY m.created_at DESC LIMIT ?"
        )
        .bind(sessionId, ownerId, clamped)
        .all();
      return (res?.results || []).reverse();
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

    async getLatestSessionWithMessages({ ownerId, channel = "web", limit = 30 }) {
      const session = await db
        .prepare(
          "SELECT id, owner_id, channel, title, created_at, updated_at FROM sessions WHERE owner_id = ? AND channel = ? ORDER BY updated_at DESC LIMIT 1"
        )
        .bind(ownerId, String(channel || "web"))
        .first();
      if (!session) return null;
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 100);
      const res = await db
        .prepare(
          "SELECT id, session_id, role, content, intent, ai_provider, degraded, created_at FROM messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?"
        )
        .bind(session.id, clamped)
        .all();
      const msgs = (res?.results || []).reverse();
      return { session, messages: msgs };
    }
  };
}
