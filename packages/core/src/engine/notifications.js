// Notifications: planning, moving, cancelling and sending them.
import { STALE_DISPATCHING_MS } from "./shared.js";

export function makeNotifications({ notifications, now }) {
  async function scheduleNotification({
    ownerId,
    title,
    body,
    scheduledAtIso = null,
    delayMinutes = null,
    channel = "telegram",
    idempotencyKey = null
  }) {
    const cleanTitle = String(title ?? "").trim();
    const cleanBody = String(body ?? cleanTitle).trim();
    if (!cleanTitle) {
      return { ok: false, status: 400, code: "EMPTY_NOTIFICATION_TITLE", notification: null };
    }

    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    let targetMs;
    if (scheduledAtIso !== null && scheduledAtIso !== undefined && String(scheduledAtIso).trim() !== "") {
      targetMs = Date.parse(String(scheduledAtIso).trim());
      if (!Number.isFinite(targetMs)) {
        return { ok: false, status: 400, code: "INVALID_SCHEDULED_AT", notification: null };
      }
    } else {
      const mins = Number.isFinite(Number(delayMinutes)) ? Math.min(Math.max(0, Number(delayMinutes)), 10080) : 10;
      targetMs = currentMs + mins * 60 * 1000;
    }
    // M-3: Always canonicalize to UTC ISO-8601 so D1 TEXT lexicographical comparisons match chronologically
    const targetIso = new Date(targetMs).toISOString();

    const idem =
      idempotencyKey && String(idempotencyKey).trim()
        ? String(idempotencyKey).trim().slice(0, 120)
        : `ntf_${ownerId}_${cleanTitle.slice(0, 40)}_${targetIso}`;

    const res = await notifications.createNotification({
      ownerId,
      channel,
      title: cleanTitle,
      body: cleanBody,
      scheduledAtIso: targetIso,
      idempotencyKey: idem,
      nowIso
    });
    return { status: res.ok ? (res.deduplicated ? 200 : 201) : 409, ...res };
  }

  async function reconcileStaleDispatching({ ownerId, staleThresholdMs = STALE_DISPATCHING_MS }) {
    if (typeof notifications.reconcileStaleDispatchingNotifications !== "function") return 0;
    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    const staleBeforeIso = new Date(currentMs - Math.max(0, Number(staleThresholdMs) || STALE_DISPATCHING_MS)).toISOString();
    return notifications.reconcileStaleDispatchingNotifications({ ownerId, staleBeforeIso, nowIso });
  }

  async function listNotifications({ ownerId, status = null }) {
    await reconcileStaleDispatching({ ownerId });
    const items = await notifications.listNotifications({ ownerId, status });
    return { ok: true, count: items.length, items };
  }

  async function snoozeNotification({ ownerId, notificationId, minutes = 10 }) {
    const clamped = Math.min(Math.max(1, Math.floor(Number(minutes) || 10)), 1440);
    const currentMs = now();
    const nowIso = new Date(currentMs).toISOString();
    const nextScheduledAtIso = new Date(currentMs + clamped * 60 * 1000).toISOString();
    return notifications.snoozeNotification({ notificationId, ownerId, nextScheduledAtIso, nowIso });
  }

  async function cancelNotification({ ownerId, notificationId }) {
    const nowIso = new Date(now()).toISOString();
    return notifications.cancelNotification({ notificationId, ownerId, nowIso });
  }

  async function acknowledgeNotification({ ownerId, notificationId }) {
    if (typeof notifications.acknowledgeNotification !== "function") {
      return { ok: false, status: 501, code: "NOTIFICATION_ACK_UNSUPPORTED", notification: null };
    }
    await reconcileStaleDispatching({ ownerId });
    const nowIso = new Date(now()).toISOString();
    return notifications.acknowledgeNotification({ notificationId, ownerId, nowIso });
  }

  async function dispatchDueNotifications({
    ownerId, senderFn = null, channel = null
  }) {
    if (typeof senderFn !== "function") {
      return {
        ok: false,
        code: "NOTIFICATION_SENDER_NOT_CONFIGURED",
        dispatched_count: 0,
        deliveries: []
      };
    }

    await reconcileStaleDispatching({ ownerId });
    const nowIso = new Date(now()).toISOString();
    const claimed = await notifications.claimDueNotifications({
      ownerId, nowIso, channel
    });
    const deliveries = [];

    for (const notif of claimed) {
      let deliveryStatus = "delivery_failed";
      let deliveryState = "uncertain";

      try {
        const sent = await senderFn(notif);

        if (sent?.ok === true) {
          deliveryStatus = "delivered";
          deliveryState = "delivered";
        } else {
          deliveryStatus = sent?.code || "delivery_failed";
          if ([
            "TELEGRAM_NOT_CONFIGURED",
            "EMPTY_TELEGRAM_TEXT",
            "NOTIFICATION_CHANNEL_BLOCKED",
            "KILL_SWITCH_ACTIVE",
            "TELEGRAM_SEND_BLOCKED"
          ].includes(deliveryStatus)) {
            deliveryState = "failed";
          }
        }
      } catch {
        deliveryStatus = "delivery_exception";
      }

      const finishedAt = new Date(now()).toISOString();

      try {
        const saved = await notifications.finishNotificationDelivery({
          ownerId,
          notificationId: notif.id,
          deliveryState,
          nowIso: finishedAt
        });

        if (!saved) {
          deliveryStatus = "delivery_record_failed";
          deliveryState = "uncertain";
        }
      } catch {
        deliveryStatus = "delivery_record_failed";
        deliveryState = "uncertain";
      }

      deliveries.push({
        notification_id: notif.id,
        idempotency_key: notif.idempotency_key || null,
        channel: notif.channel,
        title: notif.title,
        status: deliveryStatus,
        delivery_state: deliveryState,
        sent_at: deliveryState === "delivered" ? finishedAt : null
      });
    }

    const deliveredCount = deliveries.filter((d) => d.delivery_state === "delivered").length;
    return {
      ok: true,
      dispatched_count: deliveries.length,
      delivered_count: deliveredCount,
      attempted_count: deliveries.length,
      deliveries
    };
  }

  return {
    scheduleNotification, reconcileStaleDispatching, listNotifications, snoozeNotification,
    cancelNotification, acknowledgeNotification, dispatchDueNotifications
  };
}
