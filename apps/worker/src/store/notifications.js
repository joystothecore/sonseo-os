// Scheduled notifications and how their delivery went.

import { generateId } from "./shared.js";

export function memoryNotifications({ notifications, notificationByIdem }) {
  return {
    async createNotification({ ownerId, channel = "telegram", title, body, scheduledAtIso, idempotencyKey, nowIso }) {
      const existingId = notificationByIdem.get(idempotencyKey);
      if (existingId && notifications.has(existingId)) {
        const existing = notifications.get(existingId);
        if (existing.owner_id !== ownerId) {
          return { ok: false, code: "NOTIFICATION_IDEMPOTENCY_CONFLICT", notification: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", notification: structuredClone(existing) };
      }

      const notif = {
        id: generateId("ntf"),
        owner_id: ownerId,
        channel: channel === "web" ? "web" : "telegram",
        title: String(title).slice(0, 120),
        body: String(body).slice(0, 500),
        scheduled_at: scheduledAtIso,
        status: "scheduled",
        delivery_state: "pending",
        idempotency_key: String(idempotencyKey),
        snooze_count: 0,
        sent_at: null,
        created_at: nowIso,
        updated_at: nowIso
      };
      notifications.set(notif.id, notif);
      notificationByIdem.set(notif.idempotency_key, notif.id);
      return { ok: true, deduplicated: false, code: "NOTIFICATION_SCHEDULED", notification: structuredClone(notif) };
    },

    async listNotifications({ ownerId, status = null }) {
      const list = [];
      for (const item of notifications.values()) {
        if (item.owner_id !== ownerId) continue;
        if (status === "active") {
          if (item.status !== "scheduled" && item.status !== "snoozed") continue;
        } else if (status && item.status !== status) {
          continue;
        }
        list.push(structuredClone(item));
      }
      list.sort((a, b) => {
        if (!status) {
          const rankA = a.status === "scheduled" || a.status === "snoozed" ? 0 : 1;
          const rankB = b.status === "scheduled" || b.status === "snoozed" ? 0 : 1;
          if (rankA !== rankB) return rankA - rankB;
        }
        return a.scheduled_at.localeCompare(b.scheduled_at);
      });
      return list.slice(0, 50);
    },

    async snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso }) {
      const item = notifications.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.delivery_state !== "pending" || item.status === "sent" || item.status === "cancelled") {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: structuredClone(item) };
      }
      item.status = "snoozed";
      item.scheduled_at = nextScheduledAtIso;
      item.snooze_count += 1;
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_SNOOZED", notification: structuredClone(item) };
    },

    async cancelNotification({ notificationId, ownerId, nowIso }) {
      const item = notifications.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.status === "sent") {
        return { ok: false, status: 409, code: "NOTIFICATION_ALREADY_SENT", notification: structuredClone(item) };
      }
      if (item.status === "cancelled") {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_CANCELLED", notification: structuredClone(item) };
      }
      if (item.delivery_state !== "pending") {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: structuredClone(item) };
      }
      item.status = "cancelled";
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_CANCELLED", notification: structuredClone(item) };
    },

    async claimDueNotifications({ ownerId, nowIso, channel = null }) {
      const nowMs = Date.parse(nowIso);
      const claimed = [];
      for (const item of notifications.values()) {
        if (item.owner_id !== ownerId) continue;
        if (channel !== null && item.channel !== channel) continue;
        if (item.delivery_state !== "pending") continue;
        if (item.status !== "scheduled" && item.status !== "snoozed") continue;
        if (Date.parse(item.scheduled_at) <= nowMs) {
          item.delivery_state = "dispatching";
          item.updated_at = nowIso;
          claimed.push(structuredClone(item));
        }
      }
      return claimed;
    },

    async finishNotificationDelivery({
      ownerId, notificationId, deliveryState, nowIso
    }) {
      if (!["delivered", "failed", "uncertain"].includes(deliveryState)) {
        return false;
      }
      const item = notifications.get(notificationId);
      if (!item || item.owner_id !== ownerId ||
          item.delivery_state !== "dispatching") return false;
      item.delivery_state = deliveryState;
      if (deliveryState === "delivered") {
        item.status = "sent";
        item.sent_at = nowIso;
      }
      item.updated_at = nowIso;
      return true;
    },

    async reconcileStaleDispatchingNotifications({ ownerId, staleBeforeIso, nowIso }) {
      const staleMs = Date.parse(staleBeforeIso);
      let count = 0;
      for (const item of notifications.values()) {
        if (item.owner_id !== ownerId) continue;
        if (item.delivery_state !== "dispatching") continue;
        if (Date.parse(item.updated_at) <= staleMs) {
          item.delivery_state = "uncertain";
          item.updated_at = nowIso;
          count += 1;
        }
      }
      return count;
    },

    async acknowledgeNotification({ notificationId, ownerId, nowIso }) {
      const item = notifications.get(notificationId);
      if (!item) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (item.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (item.status === "cancelled" && (item.delivery_state === "failed" || item.delivery_state === "uncertain")) {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_ACKNOWLEDGED", notification: structuredClone(item) };
      }
      if (
        (item.status !== "scheduled" && item.status !== "snoozed") ||
        (item.delivery_state !== "failed" && item.delivery_state !== "uncertain")
      ) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_ACKNOWLEDGEABLE", notification: structuredClone(item) };
      }
      item.status = "cancelled";
      item.updated_at = nowIso;
      return { ok: true, status: 200, code: "NOTIFICATION_ACKNOWLEDGED", notification: structuredClone(item) };
    }
  };
}

export function d1Notifications(db) {
  return {
    async createNotification({ ownerId, channel = "telegram", title, body, scheduledAtIso, idempotencyKey, nowIso }) {
      const idem = String(idempotencyKey);
      const id = generateId("ntf");
      const cleanChannel = channel === "web" ? "web" : "telegram";
      const cleanTitle = String(title).slice(0, 120);
      const cleanBody = String(body).slice(0, 500);
      const insertRes = await db
        .prepare(
          "INSERT OR IGNORE INTO notifications (id, owner_id, channel, title, body, scheduled_at, status, idempotency_key, snooze_count, sent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, 0, NULL, ?, ?)"
        )
        .bind(id, ownerId, cleanChannel, cleanTitle, cleanBody, scheduledAtIso, idem, nowIso, nowIso)
        .run();

      const inserted = Number(insertRes?.meta?.changes ?? 0);
      if (inserted === 0) {
        const existing = await db
          .prepare(
            "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE idempotency_key = ?"
          )
          .bind(idem)
          .first();
        if (!existing || existing.owner_id !== ownerId) {
          return { ok: false, code: "NOTIFICATION_IDEMPOTENCY_CONFLICT", notification: null };
        }
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", notification: existing };
      }

      return {
        ok: true,
        deduplicated: false,
        code: "NOTIFICATION_SCHEDULED",
        notification: {
          id,
          owner_id: ownerId,
          channel: cleanChannel,
          title: cleanTitle,
          body: cleanBody,
          scheduled_at: scheduledAtIso,
          status: "scheduled",
          delivery_state: "pending",
          idempotency_key: idem,
          snooze_count: 0,
          sent_at: null,
          created_at: nowIso,
          updated_at: nowIso
        }
      };
    },

    async listNotifications({ ownerId, status = null }) {
      const res =
        status === "active"
          ? await db
              .prepare(
                "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? AND status IN ('scheduled', 'snoozed') ORDER BY scheduled_at ASC LIMIT 50"
              )
              .bind(ownerId)
              .all()
          : status
            ? await db
                .prepare(
                  "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? AND status = ? ORDER BY scheduled_at ASC LIMIT 50"
                )
                .bind(ownerId, String(status))
                .all()
            : await db
                .prepare(
                  "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? ORDER BY CASE WHEN status IN ('scheduled', 'snoozed') THEN 0 ELSE 1 END ASC, scheduled_at ASC LIMIT 50"
                )
                .bind(ownerId)
                .all();
      return res?.results || [];
    },

    async snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (existing.status === "sent" || existing.status === "cancelled") {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: existing };
      }

      const upd = await db
        .prepare(
          "UPDATE notifications SET status = 'snoozed', scheduled_at = ?, snooze_count = snooze_count + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed')"
        )
        .bind(nextScheduledAtIso, nowIso, notificationId, ownerId)
        .run();

      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: existing };
      }

      const updated = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();

      return {
        ok: true,
        status: 200,
        code: "NOTIFICATION_SNOOZED",
        notification: updated || {
          ...existing,
          status: "snoozed",
          scheduled_at: nextScheduledAtIso,
          snooze_count: Number(existing.snooze_count || 0) + 1,
          updated_at: nowIso
        }
      };
    },

    async cancelNotification({ notificationId, ownerId, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (existing.status === "sent") {
        return { ok: false, status: 409, code: "NOTIFICATION_ALREADY_SENT", notification: existing };
      }
      if (existing.status === "cancelled") {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_CANCELLED", notification: existing };
      }

      const upd = await db
        .prepare("UPDATE notifications SET status = 'cancelled', updated_at = ? WHERE id = ? AND owner_id = ? AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed')")
        .bind(nowIso, notificationId, ownerId)
        .run();

      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_MODIFIABLE", notification: existing };
      }

      return {
        ok: true,
        status: 200,
        code: "NOTIFICATION_CANCELLED",
        notification: { ...existing, status: "cancelled", updated_at: nowIso }
      };
    },

    async claimDueNotifications({ ownerId, nowIso, channel = null }) {
      const dueRes = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE owner_id = ? AND (? IS NULL OR channel = ?) AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed') AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 20"
        )
        .bind(ownerId, channel, channel, nowIso)
        .all();

      const claimed = [];
      for (const row of dueRes?.results || []) {
        // M-2: Include `AND scheduled_at <= ?` and fail-closed `changes ?? 0` to prevent snooze-vs-dispatch TOCTOU
        const upd = await db
          .prepare(
            "UPDATE notifications SET delivery_state = 'dispatching', updated_at = ? WHERE id = ? AND owner_id = ? AND (? IS NULL OR channel = ?) AND delivery_state = 'pending' AND status IN ('scheduled', 'snoozed') AND scheduled_at <= ?"
          )
          .bind(nowIso, row.id, ownerId, channel, channel, nowIso)
          .run();
        if (Number(upd?.meta?.changes ?? 0) > 0) {
          claimed.push({ ...row, delivery_state: "dispatching", updated_at: nowIso });
        }
      }
      return claimed;
    },

    async finishNotificationDelivery({
      ownerId, notificationId, deliveryState, nowIso
    }) {
      if (!["delivered", "failed", "uncertain"].includes(deliveryState)) {
        return false;
      }
      const result = await db.prepare(
        "UPDATE notifications SET delivery_state = ?, status = CASE WHEN ? = 'delivered' THEN 'sent' ELSE status END, sent_at = CASE WHEN ? = 'delivered' THEN ? ELSE NULL END, updated_at = ? WHERE id = ? AND owner_id = ? AND delivery_state = 'dispatching'"
      ).bind(
        deliveryState, deliveryState, deliveryState,
        nowIso, nowIso, notificationId, ownerId
      ).run();
      return Number(result?.meta?.changes ?? 0) > 0;
    },

    async reconcileStaleDispatchingNotifications({ ownerId, staleBeforeIso, nowIso }) {
      const result = await db
        .prepare(
          "UPDATE notifications SET delivery_state = 'uncertain', updated_at = ? WHERE owner_id = ? AND delivery_state = 'dispatching' AND updated_at <= ?"
        )
        .bind(nowIso, ownerId, staleBeforeIso)
        .run();
      return Number(result?.meta?.changes ?? 0);
    },

    async acknowledgeNotification({ notificationId, ownerId, nowIso }) {
      const existing = await db
        .prepare(
          "SELECT id, owner_id, channel, title, body, scheduled_at, status, delivery_state, idempotency_key, snooze_count, sent_at, created_at, updated_at FROM notifications WHERE id = ?"
        )
        .bind(notificationId)
        .first();
      if (!existing) return { ok: false, status: 404, code: "NOTIFICATION_NOT_FOUND", notification: null };
      if (existing.owner_id !== ownerId) return { ok: false, status: 403, code: "NOTIFICATION_FORBIDDEN", notification: null };
      if (existing.status === "cancelled" && (existing.delivery_state === "failed" || existing.delivery_state === "uncertain")) {
        return { ok: true, status: 200, code: "NOTIFICATION_ALREADY_ACKNOWLEDGED", notification: existing };
      }

      const upd = await db
        .prepare(
          "UPDATE notifications SET status = 'cancelled', updated_at = ? WHERE id = ? AND owner_id = ? AND status IN ('scheduled', 'snoozed') AND delivery_state IN ('failed', 'uncertain')"
        )
        .bind(nowIso, notificationId, ownerId)
        .run();

      if (Number(upd?.meta?.changes ?? 0) === 0) {
        return { ok: false, status: 409, code: "NOTIFICATION_NOT_ACKNOWLEDGEABLE", notification: existing };
      }

      return {
        ok: true,
        status: 200,
        code: "NOTIFICATION_ACKNOWLEDGED",
        notification: { ...existing, status: "cancelled", updated_at: nowIso }
      };
    }
  };
}
