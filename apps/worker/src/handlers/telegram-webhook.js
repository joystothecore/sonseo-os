import {
  isConfiguredValue,
  jsonResponse,
  readSafeJsonBody,
  verifyTelegramOwnerChat,
  verifyTelegramSecretHeader
} from "../security.js";

export async function handleTelegramWebhook({ method, requestId, request, env, safeAudit, store, nowFn, core }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }

  const secretCheck = await verifyTelegramSecretHeader(request, env);
  if (!secretCheck.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "TELEGRAM_WEBHOOK",
      decision: "DENY",
      code: secretCheck.code
    });
    return jsonResponse(
      { ok: false, code: secretCheck.code, request_id: requestId },
      { status: secretCheck.status, requestId }
    );
  }

  if (!isConfiguredValue(env.OWNER_ALLOWED_EMAIL)) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "TELEGRAM_WEBHOOK",
      decision: "DENY",
      code: "AUTH_OWNER_NOT_CONFIGURED"
    });
    return jsonResponse(
      { ok: false, code: "AUTH_OWNER_NOT_CONFIGURED", request_id: requestId },
      { status: 401, requestId }
    );
  }

  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "TELEGRAM_WEBHOOK",
      decision: "DENY",
      code: parsed.code
    });
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }

  const chatCheck = verifyTelegramOwnerChat(env, parsed.data);
  if (!chatCheck.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "TELEGRAM_WEBHOOK",
      decision: "DENY",
      code: chatCheck.code
    });
    return jsonResponse({ ok: false, code: chatCheck.code, request_id: requestId }, { status: chatCheck.status, requestId });
  }

  // M2-02/M2-04: Deduplicate Telegram webhook retries by update_id
  const nowIso = new Date(nowFn()).toISOString();
  if (parsed.data.update_id !== undefined && parsed.data.update_id !== null) {
    const updateIdStr = String(parsed.data.update_id).trim();
    if (updateIdStr && typeof store.recordTelegramUpdateOnce === "function") {
      const dedup = await store.recordTelegramUpdateOnce({
        updateId: updateIdStr,
        chatId: chatCheck.ownerChatId,
        nowIso
      });
      if (dedup.duplicate) {
        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: "TELEGRAM_WEBHOOK",
          decision: "ALLOW",
          code: "TELEGRAM_UPDATE_DUPLICATE"
        });
        return jsonResponse(
          { ok: true, deduplicated: true, code: "TELEGRAM_UPDATE_DUPLICATE", request_id: requestId },
          { status: 200, requestId }
        );
      }
    }
  }

  const text = chatCheck.text;
  if (!text) {
    return jsonResponse({ ok: false, code: "EMPTY_MESSAGE", request_id: requestId }, { status: 400, requestId });
  }

  const ownerId = String(env.OWNER_ALLOWED_EMAIL).trim().toLowerCase();
  const session = await store.ensureSession({
    sessionId: `tg_${chatCheck.ownerChatId}`,
    ownerId,
    channel: "telegram",
    title: "Telegram Quick Capture",
    nowIso
  });
  const recentMessages =
    typeof store.getRecentMessages === "function"
      ? await store.getRecentMessages({ sessionId: session.id, ownerId, limit: 8 })
      : [];

  await store.appendMessage({ sessionId: session.id, role: "user", content: text, nowIso });
  const turn = await core.handleChatTurn({
    ownerId,
    message: text,
    channel: "telegram",
    allowAi: false,
    recentMessages
  });
  await store.appendMessage({
    sessionId: session.id,
    role: "assistant",
    content: turn.reply,
    intent: turn.intent,
    aiProvider: turn.aiProvider,
    degraded: turn.degraded,
    nowIso: new Date(nowFn()).toISOString()
  });
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "TELEGRAM_WEBHOOK",
    decision: "ALLOW",
    code: "OK"
  });
  return jsonResponse({ ok: true, session_id: session.id, turn, request_id: requestId }, { status: 200, requestId });
}
