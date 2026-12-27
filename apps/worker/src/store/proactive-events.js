// What the app said first, or held back.

import { generateId } from "./shared.js";

export function memoryProactiveEvents() {
  return {
    async listProactiveEvents({ ownerId, kstDate = null }) {
      const list = [];
      for (const e of (this._proactiveEvents || new Map()).values()) {
        if (e.owner_id !== ownerId) continue;
        if (kstDate && e.kst_date !== kstDate) continue;
        list.push(structuredClone(e));
      }
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async saveProactiveEvent({ ownerId, event, nowIso }) {
      if (!this._proactiveEvents) this._proactiveEvents = new Map();
      const id = generateId("pev");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: String(event.kst_date || nowIso.slice(0, 10)),
        event_type: String(event.event_type || "general_nudge").slice(0, 64),
        channel: String(event.channel || "web").slice(0, 32),
        dedup_key: String(event.dedup_key || id).slice(0, 160),
        is_essential: event.is_essential ? 1 : 0,
        decision: String(event.decision || "allow").slice(0, 48),
        reason_code: String(event.reason_code || "ALLOWED").slice(0, 64),
        title: String(event.title || "").slice(0, 160),
        summary: String(event.summary || "").slice(0, 400),
        status: event.status ? String(event.status).slice(0, 32) : (event.decision === "allow" ? "active" : "suppressed"),
        snoozed_until: event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null,
        feedback: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      this._proactiveEvents.set(id, row);
      return structuredClone(row);
    },

    async upsertProactiveEventByDedup({ ownerId, event, nowIso }) {
      if (!this._proactiveEvents) this._proactiveEvents = new Map();
      const dedupKey = String(event.dedup_key || "").slice(0, 160);
      let existing = null;
      for (const e of this._proactiveEvents.values()) {
        if (e.owner_id === ownerId && e.dedup_key === dedupKey) {
          existing = e;
          break;
        }
      }
      if (existing) {
        if (event.channel !== undefined) existing.channel = String(event.channel).slice(0, 32);
        if (event.decision !== undefined) existing.decision = String(event.decision).slice(0, 48);
        if (event.reason_code !== undefined) existing.reason_code = String(event.reason_code).slice(0, 64);
        if (event.title !== undefined) existing.title = String(event.title).slice(0, 160);
        if (event.summary !== undefined) existing.summary = String(event.summary).slice(0, 400);
        if (event.status !== undefined) existing.status = String(event.status).slice(0, 32);
        if (event.snoozed_until !== undefined) {
          existing.snoozed_until = event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null;
        }
        existing.updated_at = nowIso;
        return structuredClone(existing);
      }
      return this.saveProactiveEvent({ ownerId, event, nowIso });
    },

    async updateProactiveEventAction({ eventId, ownerId, action, snoozedUntil = null, feedback = null, nowIso }) {
      const row = this._proactiveEvents?.get(eventId);
      if (!row) return { ok: false, status: 404, code: "PROACTIVE_EVENT_NOT_FOUND", event: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "PROACTIVE_EVENT_FORBIDDEN", event: null };
      if (action === "snooze") {
        row.status = "snoozed";
        row.snoozed_until = snoozedUntil ? String(snoozedUntil).slice(0, 40) : null;
      } else if (action === "dismiss") {
        row.status = "dismissed";
      } else if (action === "feedback" && feedback) {
        row.feedback = String(feedback).slice(0, 32);
      }
      row.updated_at = nowIso;
      return { ok: true, status: 200, code: "PROACTIVE_EVENT_UPDATED", event: structuredClone(row) };
    }
  };
}

export function d1ProactiveEvents(db) {
  return {
    async listProactiveEvents({ ownerId, kstDate = null }) {
      const res = kstDate
        ? await db
            .prepare("SELECT * FROM proactive_events WHERE owner_id = ? AND kst_date = ? ORDER BY created_at DESC LIMIT 100")
            .bind(ownerId, kstDate)
            .all()
        : await db
            .prepare("SELECT * FROM proactive_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100")
            .bind(ownerId)
            .all();
      return res?.results || [];
    },

    async saveProactiveEvent({ ownerId, event, nowIso }) {
      const id = generateId("pev");
      const row = {
        id,
        owner_id: ownerId,
        kst_date: String(event.kst_date || nowIso.slice(0, 10)),
        event_type: String(event.event_type || "general_nudge").slice(0, 64),
        channel: String(event.channel || "web").slice(0, 32),
        dedup_key: String(event.dedup_key || id).slice(0, 160),
        is_essential: event.is_essential ? 1 : 0,
        decision: String(event.decision || "allow").slice(0, 48),
        reason_code: String(event.reason_code || "ALLOWED").slice(0, 64),
        title: String(event.title || "").slice(0, 160),
        summary: String(event.summary || "").slice(0, 400),
        status: event.status ? String(event.status).slice(0, 32) : (event.decision === "allow" ? "active" : "suppressed"),
        snoozed_until: event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null,
        feedback: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT OR IGNORE INTO proactive_events (
            id, owner_id, kst_date, event_type, channel, dedup_key, is_essential,
            decision, reason_code, title, summary, status, snoozed_until, feedback, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_date,
          row.event_type,
          row.channel,
          row.dedup_key,
          row.is_essential,
          row.decision,
          row.reason_code,
          row.title,
          row.summary,
          row.status,
          row.snoozed_until,
          row.feedback,
          row.created_at,
          row.updated_at
        )
        .run();
      return row;
    },

    async upsertProactiveEventByDedup({ ownerId, event, nowIso }) {
      const id = generateId("pev");
      const dedupKey = String(event.dedup_key || id).slice(0, 160);
      const row = {
        id,
        owner_id: ownerId,
        kst_date: String(event.kst_date || nowIso.slice(0, 10)),
        event_type: String(event.event_type || "general_nudge").slice(0, 64),
        channel: String(event.channel || "web").slice(0, 32),
        dedup_key: dedupKey,
        is_essential: event.is_essential ? 1 : 0,
        decision: String(event.decision || "allow").slice(0, 48),
        reason_code: String(event.reason_code || "ALLOWED").slice(0, 64),
        title: String(event.title || "").slice(0, 160),
        summary: String(event.summary || "").slice(0, 400),
        status: event.status ? String(event.status).slice(0, 32) : (event.decision === "allow" ? "active" : "suppressed"),
        snoozed_until: event.snoozed_until ? String(event.snoozed_until).slice(0, 40) : null,
        feedback: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      await db
        .prepare(
          `INSERT INTO proactive_events (
            id, owner_id, kst_date, event_type, channel, dedup_key, is_essential,
            decision, reason_code, title, summary, status, snoozed_until, feedback, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner_id, dedup_key) DO UPDATE SET
            channel = excluded.channel,
            decision = excluded.decision,
            reason_code = excluded.reason_code,
            title = excluded.title,
            summary = excluded.summary,
            status = excluded.status,
            snoozed_until = excluded.snoozed_until,
            updated_at = excluded.updated_at`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_date,
          row.event_type,
          row.channel,
          row.dedup_key,
          row.is_essential,
          row.decision,
          row.reason_code,
          row.title,
          row.summary,
          row.status,
          row.snoozed_until,
          row.feedback,
          row.created_at,
          row.updated_at
        )
        .run();
      const saved = await db
        .prepare("SELECT * FROM proactive_events WHERE owner_id = ? AND dedup_key = ?")
        .bind(ownerId, dedupKey)
        .first();
      return saved || row;
    },

    async updateProactiveEventAction({ eventId, ownerId, action, snoozedUntil = null, feedback = null, nowIso }) {
      const row = await db.prepare("SELECT * FROM proactive_events WHERE id = ?").bind(eventId).first();
      if (!row) return { ok: false, status: 404, code: "PROACTIVE_EVENT_NOT_FOUND", event: null };
      if (row.owner_id !== ownerId) return { ok: false, status: 403, code: "PROACTIVE_EVENT_FORBIDDEN", event: null };
      let nextStatus = row.status;
      let nextSnooze = row.snoozed_until;
      let nextFeedback = row.feedback;
      if (action === "snooze") {
        nextStatus = "snoozed";
        nextSnooze = snoozedUntil ? String(snoozedUntil).slice(0, 40) : null;
      } else if (action === "dismiss") {
        nextStatus = "dismissed";
      } else if (action === "feedback" && feedback) {
        nextFeedback = String(feedback).slice(0, 32);
      }
      await db
        .prepare("UPDATE proactive_events SET status = ?, snoozed_until = ?, feedback = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
        .bind(nextStatus, nextSnooze, nextFeedback, nowIso, eventId, ownerId)
        .run();
      return {
        ok: true,
        status: 200,
        code: "PROACTIVE_EVENT_UPDATED",
        event: { ...row, status: nextStatus, snoozed_until: nextSnooze, feedback: nextFeedback, updated_at: nowIso }
      };
    }
  };
}
