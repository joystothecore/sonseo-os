import { isConfiguredValue } from "../security.js";

export function createTelegramService({ fetchFn, telegramSender }) {
  const SAFE_TELEGRAM_TEXT =
    "🔔 [SONSEO OS] 확인이 필요한 알림이 있습니다. 자세한 내용은 SONSEO OS에서 확인해 주세요.";

  function telegramSendPolicy(env = {}) {
    if (
      String(env.EMERGENCY_KILL_SWITCH ?? "false")
        .trim().toLowerCase() === "true"
    ) {
      return {
        ok: false,
        status: 503,
        code: "KILL_SWITCH_ACTIVE"
      };
    }

    if (
      String(env.TELEGRAM_SEND_ENABLED ?? "false")
        .trim() !== "true"
    ) {
      return {
        ok: false,
        status: 403,
        code: "TELEGRAM_SEND_BLOCKED"
      };
    }

    return { ok: true };
  }

  async function sendTelegramText(
    env = {}, _ignoredText = "", notificationId = null
  ) {
    const policy = telegramSendPolicy(env);
    if (!policy.ok) return policy;

    // Never forward notification titles, bodies,
    // calendar details, or arbitrary caller text.
    const cleanText = SAFE_TELEGRAM_TEXT;

    if (telegramSender) {
      const result = await telegramSender({
        id: notificationId,
        channel: "telegram",
        text: cleanText
      });

      return result?.ok === true
        ? { ok: true, code: "TELEGRAM_SENT_MOCK" }
        : { ok: false, code: "TELEGRAM_MOCK_FAILED" };
    }

    if (
      !isConfiguredValue(env.TELEGRAM_BOT_TOKEN) ||
      !isConfiguredValue(env.TELEGRAM_OWNER_CHAT_ID)
    ) {
      return {
        ok: false,
        status: 400,
        code: "TELEGRAM_NOT_CONFIGURED"
      };
    }

    const botToken =
      String(env.TELEGRAM_BOT_TOKEN).trim();

    const chatId =
      String(env.TELEGRAM_OWNER_CHAT_ID).trim();

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;
    try {
      const res = await fetchFn(
        `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
        {
          method: "POST",
          redirect: "error",
          headers: {
            "content-type": "application/json"
          },
          body: JSON.stringify({
            chat_id: chatId,
            text: cleanText
          }),
          ...(controller ? { signal: controller.signal } : {})
        }
      );

      if (!res.ok) {
        return {
          ok: false,
          status: 502,
          code: "TELEGRAM_SEND_FAILED"
        };
      }

      const result = await res.json();

      if (result?.ok !== true) {
        return {
          ok: false,
          status: 502,
          code: "TELEGRAM_SEND_FAILED"
        };
      }

      return {
        ok: true,
        status: 200,
        code: "TELEGRAM_SENT"
      };
    } catch {
      return {
        ok: false,
        status: 502,
        code: "TELEGRAM_SEND_FAILED"
      };
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  function makeNotificationSender(env = {}) {
    return async (notif) => {
      if (notif.channel !== "telegram") {
        return {
          ok: false,
          code: "NOTIFICATION_CHANNEL_BLOCKED"
        };
      }

      return sendTelegramText(env, "", notif.id);
    };
  }

  return { telegramSendPolicy, sendTelegramText, makeNotificationSender };
}
