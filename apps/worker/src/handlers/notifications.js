import { isConfiguredValue, jsonResponse, readSafeJsonBody } from "../security.js";

const SAFE_NOTIFICATION_ID_REGEX = /^ntf_[A-Za-z0-9_-]{3,80}$/;

export async function handleNotifications({ method, url, core, ownerId, requestId, request }) {
  if (method === "GET") {
    const statusFilter = url.searchParams.get("status") || null;
    const result = await core.listNotifications({ ownerId, status: statusFilter });
    return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const idempotencyKey = request.headers.get("idempotency-key") || parsed.data.idempotency_key || null;
    const scheduled = await core.scheduleNotification({
      ownerId,
      title: parsed.data.title,
      body: parsed.data.body,
      scheduledAtIso: parsed.data.scheduled_at ?? null,
      delayMinutes: parsed.data.delay_minutes ?? null,
      channel: parsed.data.channel || "telegram",
      idempotencyKey
    });
    return jsonResponse({ ...scheduled, request_id: requestId }, { status: scheduled.status, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

export async function handleTelegramTest({ method, requestId, sendTelegramText, env }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const sent = await sendTelegramText(
    env,
    "🔔 [SONSEO OS] 텔레그램 실시간 알림 테스트 성공!\n예약 알림과 아침 일일 브리핑이 이 채팅으로 도착합니다."
  );
  return jsonResponse({ ...sent, request_id: requestId }, { status: sent.ok ? 200 : sent.status || 400, requestId });
}

export async function handleTelegramBriefing({ method, requestId, telegramSendPolicy, env, sendTelegramText }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const policy = telegramSendPolicy(env);
  if (!policy.ok) {
    return jsonResponse({ ...policy, request_id: requestId }, { status: policy.status, requestId });
  }
  const sent = await sendTelegramText(env, "");
  return jsonResponse({ ...sent, request_id: requestId }, { status: sent.ok ? 200 : sent.status || 400, requestId });
}

export async function handleDispatch({ method, requestId, telegramSendPolicy, env, telegramSender, makeNotificationSender, core, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const policy = telegramSendPolicy(env);
  if (!policy.ok) {
    return jsonResponse({ ...policy, request_id: requestId }, { status: policy.status, requestId });
  }
  const senderFn =
    telegramSender || (isConfiguredValue(env.TELEGRAM_BOT_TOKEN) && isConfiguredValue(env.TELEGRAM_OWNER_CHAT_ID))
      ? makeNotificationSender(env)
      : null;
  const dispatched = await core.dispatchDueNotifications({
    ownerId,
    senderFn,
    channel: "telegram"
  });
  return jsonResponse({ ...dispatched, request_id: requestId }, { status: 200, requestId });
}

export async function handleNotificationAction({ method, requestId, notifActionMatch, request, core, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const notificationId = notifActionMatch[1];
  const verb = notifActionMatch[2];
  if (!SAFE_NOTIFICATION_ID_REGEX.test(notificationId)) {
    return jsonResponse({ ok: false, code: "INVALID_NOTIFICATION_ID", request_id: requestId }, { status: 400, requestId });
  }
  if (verb === "snooze") {
    let minutes = 10;
    if (request.body) {
      const parsed = await readSafeJsonBody(request);
      if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
        return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
      }
      if (parsed.ok && parsed.data.minutes !== undefined) {
        minutes = Number(parsed.data.minutes);
      }
    }
    const res = await core.snoozeNotification({ ownerId, notificationId, minutes });
    return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
  }
  if (verb === "acknowledge") {
    const res = await core.acknowledgeNotification({ ownerId, notificationId });
    return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
  }
  const res = await core.cancelNotification({ ownerId, notificationId });
  return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
}
