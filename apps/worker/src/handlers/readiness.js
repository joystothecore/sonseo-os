import { isConfiguredValue, jsonResponse } from "../security.js";
import { suggestAiEnabled } from "./suggest.js";

export async function handleReadiness({ method, requestId, corsHeaders, env, externalSendEnabled, telegramSendEnabled, emergencyKillSwitch }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId, corsHeaders });
  }
  const budgetUsd = Number(env.AI_MONTHLY_BUDGET_USD ?? 2);
  const hasGoogleOAuth =
    isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_ID) &&
    isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_SECRET) &&
    isConfiguredValue(env.GOOGLE_OAUTH_REFRESH_TOKEN);
  return jsonResponse(
    {
      ok: true,
      stage: "STAGE_1_M4_LIVE_READY",
      checks: {
        cloudflare_access_configured:
          isConfiguredValue(env.CF_ACCESS_AUD) && isConfiguredValue(env.CF_ACCESS_TEAM_DOMAIN),
        owner_email_configured: isConfiguredValue(env.OWNER_ALLOWED_EMAIL),
        external_send_default_off: !externalSendEnabled,
        telegram_send_default_off: !telegramSendEnabled,
        telegram_send_enabled: telegramSendEnabled,
        emergency_kill_switch_active: emergencyKillSwitch,
        free_gemini_pii_permanently_blocked: true,
        openai_budget_within_hard_cap: Number.isFinite(budgetUsd) && budgetUsd <= 2,
        openai_api_key_configured: isConfiguredValue(env.OPENAI_API_KEY),
        live_google_oauth_configured: hasGoogleOAuth,
        live_google_memory_connected: hasGoogleOAuth && isConfiguredValue(env.GOOGLE_MEMORY_SHEET_ID),
        live_drive_configured:
          isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_ID) &&
          isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_SECRET) &&
          isConfiguredValue(env.GOOGLE_DRIVE_REFRESH_TOKEN),
        live_telegram_configured:
          isConfiguredValue(env.TELEGRAM_BOT_TOKEN) && isConfiguredValue(env.TELEGRAM_OWNER_CHAT_ID),
        gemini_paid_configured:
          isConfiguredValue(env.GEMINI_PAID_API_KEY) &&
          String(env.GEMINI_PAID_BILLING_CONFIRMED ?? "false").trim().toLowerCase() === "true",
        suggest_ai_ready: suggestAiEnabled(env) && isConfiguredValue(env.OPENAI_API_KEY) && !emergencyKillSwitch,
        ai_daily_limit: Number(env.AI_DAILY_LIMIT ?? 100)
      },
      request_id: requestId
    },
    { status: 200, requestId, corsHeaders }
  );
}
