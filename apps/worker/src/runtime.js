import {
  createAiRouter,
  createGeminiPaidAdapter,
  createLocalOllamaAdapter,
  createOpenAiAdapter,
  createSiwcAdapter,
  createUsageLimiter,
  toKstDay,
  toKstMonth
} from "@sonseo/ai-adapters";
import { createCoreEngine } from "@sonseo/core";
import {
  createDriveFiles,
  createGoogleOAuthClient,
  createLiveGoogleCalendarTasks,
  createLiveGoogleMemoryCore,
  createSyntheticCalendarTasks,
  createSyntheticMemoryCore
} from "@sonseo/google-bridge";
import { createD1OperationalStore, createInMemoryOperationalStore } from "./d1-store.js";
import { isConfiguredValue } from "./security.js";

export function createRuntimeService({ deps }) {
  let cachedMemoryCore = deps.memoryCore || null;
  const sharedCalendarTasks = deps.calendarTasks || createSyntheticCalendarTasks();
  const fallbackStore = deps.store || createInMemoryOperationalStore();
  const nowFn = typeof deps.now === "function" ? deps.now : () => Date.now();
  const fetchFn = deps.fetchFn ?? ((...args) => globalThis.fetch(...args));
  const telegramSender = typeof deps.telegramSender === "function" ? deps.telegramSender : null;

  // M1/M2 synthetic isolate-local limiter (no cross-request env.DB closure capture;
  // M4 live external AI enablement will migrate quota reservation to atomic D1/Durable Object).
  let cachedLimiter = deps.usageLimiter || null;
  let cachedDailyLimit;

  let cachedLiveOAuth = null;
  let cachedLiveOAuthSig = null;

  function getMemoryCore(env = {}) {
    if (deps.memoryCore) return deps.memoryCore;
    const hasGoogleOAuth =
      isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_ID) &&
      isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_SECRET) &&
      isConfiguredValue(env.GOOGLE_OAUTH_REFRESH_TOKEN);
    if (hasGoogleOAuth && isConfiguredValue(env.GOOGLE_MEMORY_SHEET_ID)) {
      const oauthClient = getLiveOAuthClient(env);
      return createLiveGoogleMemoryCore({
        oauthClient,
        spreadsheetId: env.GOOGLE_MEMORY_SHEET_ID,
        fetchFn,
        now: nowFn
      });
    }
    if (!cachedMemoryCore) {
      cachedMemoryCore = createSyntheticMemoryCore({ now: nowFn });
    }
    return cachedMemoryCore;
  }

  function getLiveOAuthClient(env = {}) {
    const cId = String(env.GOOGLE_OAUTH_CLIENT_ID || "");
    const cSec = String(env.GOOGLE_OAUTH_CLIENT_SECRET || "");
    const rTok = String(env.GOOGLE_OAUTH_REFRESH_TOKEN || "");
    const changed =
      !cachedLiveOAuth ||
      !cachedLiveOAuthSig ||
      cachedLiveOAuthSig.cId !== cId ||
      cachedLiveOAuthSig.cSec !== cSec ||
      cachedLiveOAuthSig.rTok !== rTok;
    if (changed) {
      cachedLiveOAuthSig = { cId, cSec, rTok };
      cachedLiveOAuth = createGoogleOAuthClient({
        clientId: cId,
        clientSecret: cSec,
        refreshToken: rTok,
        fetchFn,
        now: nowFn
      });
    }
    return cachedLiveOAuth;
  }

  // Drive has a grant of its own, for the app's own files only, so the one for calendar and tasks stays as it is.
  let cachedDrive = null;
  let cachedDriveSig = "";
  function getDrive(env = {}) {
    if (deps.drive) return deps.drive;
    const parts = [env.GOOGLE_OAUTH_CLIENT_ID, env.GOOGLE_OAUTH_CLIENT_SECRET, env.GOOGLE_DRIVE_REFRESH_TOKEN];
    if (!parts.every(isConfiguredValue)) return null;
    const sig = parts.join("\n");
    if (sig !== cachedDriveSig) {
      const [clientId, clientSecret, refreshToken] = parts.map((s) => String(s).trim());
      cachedDrive = createDriveFiles({
        oauthClient: createGoogleOAuthClient({ clientId, clientSecret, refreshToken, fetchFn, now: nowFn }),
        fetchFn
      });
      cachedDriveSig = sig;
    }
    return cachedDrive;
  }

  function getCalendarTasks(env = {}) {
    if (deps.calendarTasks) return deps.calendarTasks;
    const hasGoogleOAuth =
      isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_ID) &&
      isConfiguredValue(env.GOOGLE_OAUTH_CLIENT_SECRET) &&
      isConfiguredValue(env.GOOGLE_OAUTH_REFRESH_TOKEN);
    if (hasGoogleOAuth) {
      return createLiveGoogleCalendarTasks({
        oauthClient: getLiveOAuthClient(env),
        calendarId: env.GOOGLE_CALENDAR_ID || "primary",
        taskListId: env.GOOGLE_TASK_LIST_ID || "@default",
        fetchFn,
        now: nowFn
      });
    }
    return sharedCalendarTasks;
  }

  function resolveRuntime(env = {}) {
    const store = env.DB ? createD1OperationalStore(env.DB) : fallbackStore;
    const memoryCore = getMemoryCore(env);
    const calendarTasks = getCalendarTasks(env);

    const usageLimiter =
      cachedLimiter ||
      (cachedLimiter = createUsageLimiter({
        dailyLimit: env.AI_DAILY_LIMIT ?? 100,
        monthlyBudgetUsd: env.AI_MONTHLY_BUDGET_USD ?? 2,
        now: nowFn
      }));

    // Reconfigure the same limiter so a limit change never resets usage.
    const dailyLimit = Number(env.AI_DAILY_LIMIT ?? 100);
    if (!deps.usageLimiter && dailyLimit !== cachedDailyLimit) {
      if (usageLimiter.setDailyLimit(dailyLimit).ok) cachedDailyLimit = dailyLimit;
    }

    const externalSendEnabled = String(env.EXTERNAL_SEND_ENABLED ?? "false").trim() === "true";
    const telegramSendEnabled = String(env.TELEGRAM_SEND_ENABLED ?? "false").trim() === "true";
    const emergencyKillSwitch = String(env.EMERGENCY_KILL_SWITCH ?? "false").trim().toLowerCase() === "true";
    const geminiPaidBillingConfirmed =
      String(env.GEMINI_PAID_BILLING_CONFIRMED ?? "false").trim().toLowerCase() === "true";

    const adapters = {
      local_ollama: createLocalOllamaAdapter({
        baseUrl: env.LOCAL_OLLAMA_BASE_URL || "http://127.0.0.1:11434",
        model: env.LOCAL_OLLAMA_MODEL || "qwen2.5:7b",
        fetchFn
      }),
      siwc_bridge:
        deps.siwcAdapter ||
        createSiwcAdapter({
          name: "siwc_bridge",
          model: env.OPENAI_MODEL || "gpt-4o-mini",
          invokeFn: deps.siwcInvokeFn || null
        }),
      openai_api:
        deps.openaiAdapter ||
        createOpenAiAdapter({
          apiKey: env.OPENAI_API_KEY || "",
          model: env.OPENAI_MODEL || "gpt-4o-mini",
          fetchFn
        }),
      gemini_paid_api:
        deps.geminiPaidAdapter ||
        createGeminiPaidAdapter({
          apiKey: env.GEMINI_PAID_API_KEY || "",
          billingConfirmed: geminiPaidBillingConfirmed,
          model: env.GEMINI_MODEL || "gemini-2.5-flash",
          fetchFn
        })
    };

    const externalQuotaGuard =
      typeof store.reserveAiQuotaAtomic === "function"
        ? async ({ estimatedCostUsd = 0.002, nowMs = nowFn() }) =>
            store.reserveAiQuotaAtomic({
              kstDay: toKstDay(nowMs),
              kstMonth: toKstMonth(nowMs),
              dailyLimit: env.AI_DAILY_LIMIT !== undefined ? Number(env.AI_DAILY_LIMIT) : 100,
              monthlyBudgetUsd: env.AI_MONTHLY_BUDGET_USD !== undefined ? Number(env.AI_MONTHLY_BUDGET_USD) : 2,
              estimatedCostUsd,
              nowIso: new Date(nowMs).toISOString()
            })
        : null;

    const aiRouter =
      deps.aiRouter ||
      createAiRouter({
        adapters,
        defaultProvider: env.AI_PROVIDER || "deterministic",
        usageLimiter,
        externalQuotaGuard,
        externalSendEnabled,
        emergencyKillSwitch,
        now: nowFn
      });

    const core = createCoreEngine({
      memoStore: store,
      approvalStore: store,
      notificationStore: store,
      goalStore: store,
      recoveryStore: store,
      memoryCore,
      calendarTasks,
      aiRouter,
      now: nowFn
    });

    return {
      store,
      memoryCore,
      calendarTasks,
      usageLimiter,
      aiRouter,
      core,
      drive: getDrive(env),
      externalSendEnabled,
      telegramSendEnabled,
      emergencyKillSwitch
    };
  }

  return { nowFn, fetchFn, telegramSender, fallbackStore, getMemoryCore, resolveRuntime };
}
