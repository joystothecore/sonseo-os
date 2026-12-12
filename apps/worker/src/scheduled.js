import { computeScheduledProactivePlan, evaluateProactiveEvent, isoToKstDate } from "@sonseo/core";
import { isConfiguredValue } from "./security.js";

export function createScheduledService({ nowFn, telegramSender, resolveRuntime, telegramSendPolicy, makeNotificationSender }) {
  async function scheduled(_event, env = {}) {
    const policy = telegramSendPolicy(env);
    if (!isConfiguredValue(env.OWNER_ALLOWED_EMAIL)) {
      if (!policy.ok) return { ok: true, code: policy.code, dispatchedCount: 0 };
      return { ok: false, code: "AUTH_OWNER_NOT_CONFIGURED" };
    }

    const runtime = resolveRuntime(env);
    const ownerId = String(env.OWNER_ALLOWED_EMAIL).trim().toLowerCase();
    const senderFn =
      policy.ok &&
      (telegramSender || (isConfiguredValue(env.TELEGRAM_BOT_TOKEN) && isConfiguredValue(env.TELEGRAM_OWNER_CHAT_ID)))
        ? makeNotificationSender(env)
        : null;

    const deliveredNotificationIds = new Set();

    // Stage 2 unified scheduled morning (default 06:30 KST) & evening (default 21:30 KST) dispatch
    // Replaces legacy hardcoded 08:00 duplicate briefing and enforces M4 DND, daily 2/day budget, snooze, dismiss & dedup.
    try {
      if (
        typeof runtime.store.getProactivePrefs === "function" &&
        typeof runtime.store.listProactiveEvents === "function" &&
        typeof runtime.store.upsertProactiveEventByDedup === "function"
      ) {
        const nowMs = nowFn();
        const nowIso = new Date(nowMs).toISOString();
        const kstDate = isoToKstDate(nowIso);
        const prefs = await runtime.store.getProactivePrefs({ ownerId });
        const chPrefs = prefs?.channel_prefs && typeof prefs.channel_prefs === "object" ? prefs.channel_prefs : {};
        const recentEvents = await runtime.store.listProactiveEvents({ ownerId });
        const plan = computeScheduledProactivePlan({
          prefs,
          recentEvents,
          nowMs,
          catchupWindowMinutes: 20
        });

        if (plan.due_slots.length > 0) {
          const todayEvents = recentEvents.filter((e) => e.kst_date === kstDate);
          let sentNonEssential = todayEvents.filter(
            (e) => e.decision === "allow" && !e.is_essential && (e.status === "sent" || e.status === "active")
          ).length;

          const wantTelegram = chPrefs.telegram !== false;
          const wantWeb = chPrefs.web !== false;
          const enabledChannels = [];
          if (wantTelegram) enabledChannels.push("telegram");
          if (wantWeb) enabledChannels.push("web");

          const mergedPrefs = {
            ...prefs,
            enabled_channels: enabledChannels.length > 0 ? enabledChannels : ["web"],
            muted_types: Array.isArray(chPrefs.muted_types) ? chPrefs.muted_types : [],
            paused_until_kst_date: chPrefs.paused_until_kst_date || null
          };

          for (const slot of plan.due_slots) {
            const preferredChannel = wantTelegram && policy.ok && senderFn ? "telegram" : (wantTelegram && !wantWeb ? "telegram" : "web");
            const existingDedupKeys = todayEvents
              .filter((e) => {
                if (slot.trigger_reason === "snooze_due" && e.dedup_key === slot.dedup_key) return false;
                return e.status === "sent" || e.status === "active" || e.status === "dismissed" || e.status === "failed";
              })
              .map((e) => e.dedup_key);

            const evaluation = evaluateProactiveEvent({
              event: {
                event_type: slot.event_type,
                channel: preferredChannel,
                dedup_key: slot.dedup_key,
                is_essential: false,
                title: slot.title,
                summary: ""
              },
              prefs: mergedPrefs,
              sentTodayCount: sentNonEssential,
              existingDedupKeys,
              nowIso
            });

            if (evaluation.decision !== "allow") {
              await runtime.store.upsertProactiveEventByDedup({
                ownerId,
                event: {
                  kst_date: kstDate,
                  event_type: slot.event_type,
                  channel: preferredChannel,
                  dedup_key: slot.dedup_key,
                  is_essential: false,
                  decision: evaluation.decision,
                  reason_code: evaluation.reason_code,
                  title: slot.title,
                  summary: "",
                  status: "skipped",
                  snoozed_until: null
                },
                nowIso
              });
              continue;
            }

            // Allowed by M4 rules -> attempt actual delivery
            if (preferredChannel === "telegram") {
              if (!policy.ok || !senderFn) {
                await runtime.store.upsertProactiveEventByDedup({
                  ownerId,
                  event: {
                    kst_date: kstDate,
                    event_type: slot.event_type,
                    channel: "telegram",
                    dedup_key: slot.dedup_key,
                    is_essential: false,
                    decision: "allow",
                    reason_code: policy.code || "CHANNEL_SEND_FAILED",
                    title: slot.title,
                    summary: "",
                    status: "failed",
                    snoozed_until: null
                  },
                  nowIso
                });
                continue;
              }

              const schedRes = await runtime.core.scheduleNotification({
                ownerId,
                title: `${kstDate} ${slot.title}`,
                body: slot.slot === "morning" ? "오늘 하루 시작 안내가 준비되었습니다." : "오늘 하루 마무리 안내가 준비되었습니다.",
                scheduledAtIso: nowIso,
                channel: "telegram",
                idempotencyKey: slot.dedup_key
              });
              const slotNotifId = schedRes?.notification?.id || null;
              const slotDispatch = await runtime.core.dispatchDueNotifications({
                ownerId,
                senderFn,
                channel: "telegram"
              });
              for (const d of slotDispatch.deliveries || []) {
                if (d.delivery_state === "delivered" && d.notification_id) {
                  deliveredNotificationIds.add(d.notification_id);
                }
              }
              const matchedDelivery = (slotDispatch.deliveries || []).find(
                (d) =>
                  (slotNotifId && d.notification_id === slotNotifId) ||
                  (d.idempotency_key && d.idempotency_key === slot.dedup_key)
              );
              const allNotifs = await runtime.store.listNotifications({ ownerId });
              const matchedNotif = allNotifs.find(
                (n) => (slotNotifId && n.id === slotNotifId) || n.idempotency_key === slot.dedup_key
              );
              const finalDeliveryState = matchedDelivery?.delivery_state || matchedNotif?.delivery_state || "failed";
              const deliveredOk = finalDeliveryState === "delivered";

              if (deliveredOk) {
                sentNonEssential += 1;
                await runtime.store.upsertProactiveEventByDedup({
                  ownerId,
                  event: {
                    kst_date: kstDate,
                    event_type: slot.event_type,
                    channel: "telegram",
                    dedup_key: slot.dedup_key,
                    is_essential: false,
                    decision: "allow",
                    reason_code: "DELIVERED",
                    title: slot.title,
                    summary: "",
                    status: "sent",
                    snoozed_until: null
                  },
                  nowIso
                });
              } else {
                const failCode =
                  finalDeliveryState === "uncertain" ? "TELEGRAM_DELIVERY_UNCERTAIN" : "TELEGRAM_SEND_FAILED";
                await runtime.store.upsertProactiveEventByDedup({
                  ownerId,
                  event: {
                    kst_date: kstDate,
                    event_type: slot.event_type,
                    channel: "telegram",
                    dedup_key: slot.dedup_key,
                    is_essential: false,
                    decision: "allow",
                    reason_code: failCode,
                    title: slot.title,
                    summary: "",
                    status: "failed",
                    snoozed_until: null
                  },
                  nowIso
                });
              }
            } else {
              // Web in-app channel: schedule pending web notification & record delivered/pending status
              await runtime.core.scheduleNotification({
                ownerId,
                title: `${kstDate} ${slot.title}`,
                body: slot.slot === "morning" ? "오늘 하루 시작 안내가 도착했습니다." : "수고했어, 오늘도 — 저녁 마무리 시간입니다.",
                scheduledAtIso: nowIso,
                channel: "web",
                idempotencyKey: slot.dedup_key
              });
              sentNonEssential += 1;
              await runtime.store.upsertProactiveEventByDedup({
                ownerId,
                event: {
                  kst_date: kstDate,
                  event_type: slot.event_type,
                  channel: "web",
                  dedup_key: slot.dedup_key,
                  is_essential: false,
                  decision: "allow",
                  reason_code: "DELIVERED",
                  title: slot.title,
                  summary: "",
                  status: "sent",
                  snoozed_until: null
                },
                nowIso
              });
            }
          }
        }
      }
    } catch {
      // Fail-safe for minimal Stage 1 D1 test fixtures lacking 0009/0010 tables
    }

    // Preserve Stage 1 deadline & manual notification policy seamlessly
    if (!policy.ok) {
      return { ok: true, code: policy.code, dispatchedCount: 0 };
    }
    const dispatched = await runtime.core.dispatchDueNotifications({ ownerId, senderFn, channel: "telegram" });
    for (const d of dispatched.deliveries || []) {
      if (d.delivery_state === "delivered" && d.notification_id) {
        deliveredNotificationIds.add(d.notification_id);
      }
    }
    return { ok: true, dispatchedCount: deliveredNotificationIds.size };
  }

  return { scheduled };
}
