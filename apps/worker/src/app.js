/**
 * SONSEO OS — Cloudflare Worker API & Guardrail Hub (M1 + M2)
 *
 * Shared real-time backend for PWA Web App & Telegram Webhook.
 * All owner routes are strictly protected by P0 fail-closed authentication,
 * access-level filtering, and external-send guardrails.
 */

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
import {
  applyValidatedCloudMorningRecommendation,
  buildAdaptiveDayProposal,
  buildCloudGoodnightPrompt,
  buildCloudMorningPrompt,
  buildCloudRecoveryContextBlock,
  buildCoreTaskCandidatePool,
  buildDataFreshnessReport,
  buildDeterministicGoodnightMessage,
  buildDeterministicMorningMotivation,
  buildDeterministicRecoveryGuidance,
  buildEveningComparison,
  buildLongTermPatternSummary,
  buildMinimalRouterLog,
  buildPurposeMemoryView,
  buildSafetyFirstResponse,
  computeEffectiveMonthlyCapCents,
  computeRemainingScheduleBudget,
  computeScheduledProactivePlan,
  createCoreEngine,
  detectCrisisOrSafetyConcern,
  evaluateGoalCompassDrift,
  evaluateProactiveEvent,
  extractCallTranscriptCandidates,
  extractEmailCandidates,
  hhmmToMinutes,
  isoToKstDate,
  mapProactiveReasonToKorean,
  minutesToHhmm,
  RECOVERY_ACTION_CHOICES,
  RECOVERY_STALL_TYPES,
  reverifyBeforeDispatch,
  routeAiTask,
  runLocalAiBatchAssistant,
  selectDeterministicCoreTask,
  selectRecoveryContext,
  validateLocalHelperOutput,
  validateLocalNodeConfig,
  VALID_PURPOSE_VIEW_KEYS,
  VALID_STALL_TYPES
} from "@sonseo/core";
import {
  ALLOWED_RETRIEVAL_TIERS,
  createGoogleOAuthClient,
  createLiveGoogleCalendarTasks,
  createLiveGoogleMemoryCore,
  createSyntheticCalendarTasks,
  createSyntheticMemoryCore,
  hasFormulaInjection,
  hasSecretContent,
  MEMORY_CATEGORY_LABELS,
  neutralizeUntrustedText,
  sha256Hex,
  SHAREABLE_LIFE_CATEGORIES
} from "@sonseo/google-bridge";
import { createD1OperationalStore, createInMemoryOperationalStore } from "./d1-store.js";
import {
  buildCorsHeaders,
  evaluateExternalSendPolicy,
  isConfiguredValue,
  jsonResponse,
  readSafeJsonBody,
  verifyOwnerRequest,
  verifyTelegramOwnerChat,
  verifyTelegramSecretHeader
} from "./security.js";

const SAFE_SESSION_ID_REGEX = /^[A-Za-z0-9_-]{3,80}$/;
const SAFE_APPROVAL_ID_REGEX = /^appr_[A-Za-z0-9_-]{3,80}$/;
const SAFE_NOTIFICATION_ID_REGEX = /^ntf_[A-Za-z0-9_-]{3,80}$/;
const SAFE_GOAL_ID_REGEX = /^goal_[A-Za-z0-9_-]{3,80}$/;
const SAFE_RECOVERY_ID_REGEX = /^rec_[A-Za-z0-9_-]{3,80}$/;
const SAFE_RECOVERY_SESSION_ID_REGEX = /^rsess_[A-Za-z0-9_-]{3,80}$/;
const SAFE_CORE_TASK_ID_REGEX = /^dct_[A-Za-z0-9_-]{3,80}$/;
const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SAFE_CANDIDATE_ID_REGEX = /^cand_[A-Za-z0-9_-]{3,80}$/;
const SAFE_MEMORY_ID_REGEX = /^mem_[A-Za-z0-9_-]{3,80}$/;
const DATE_KST_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_SURFACES = new Set(["local_owner", "external_ai"]);
const SHAREABLE_LIFE_CATEGORY_SET = new Set(SHAREABLE_LIFE_CATEGORIES);

function validateIncludeCategories(rawCategories) {
  if (rawCategories === undefined || rawCategories === null) {
    return { ok: true, explicit: false, categories: null };
  }
  if (!Array.isArray(rawCategories)) {
    return { ok: false, status: 400, code: "INVALID_CATEGORIES" };
  }
  const unique = [];
  const seen = new Set();
  for (const raw of rawCategories) {
    const cat = String(raw ?? "").trim().toLowerCase();
    if (!cat) continue;
    if (cat === "credentials") {
      return { ok: false, status: 403, code: "CREDENTIALS_HARD_BLOCKED" };
    }
    if (!SHAREABLE_LIFE_CATEGORY_SET.has(cat)) {
      return { ok: false, status: 400, code: "INVALID_CATEGORY" };
    }
    if (!seen.has(cat)) {
      seen.add(cat);
      unique.push(cat);
    }
  }
  return { ok: true, explicit: true, categories: unique };
}

const CONFIRMED_MEMORY_STATUS_ALLOWLIST = new Set(["", "confirmed", "verified", "user_confirmed", "approved"]);
const MAX_M5_CONTEXT_PACKAGE_CHARS = 6000;

function parseAiWakeWord(rawMessage) {
  const text = String(rawMessage ?? "").trim();
  if (!text || text.startsWith("/")) return null;
  let m = text.match(/^(?:지피티야|지피티|gpt야|@gpt)(?:[,:：\s]+|\s*$)([\s\S]*)$/i);
  if (m) {
    return {
      provider: "openai_api",
      label: "GPT",
      stripped: String(m[1] ?? "").trim()
    };
  }
  m = text.match(/^(?:제미나이야|제미나아|제미나이|gemini야|@gemini)(?:[,:：\s]+|\s*$)([\s\S]*)$/i);
  if (m) {
    return {
      provider: "gemini_paid_api",
      label: "Gemini",
      stripped: String(m[1] ?? "").trim()
    };
  }
  return null;
}

function safeFilterShareableMemories(items, allowedCategorySet = null) {
  if (!Array.isArray(items)) return [];
  return items.filter((m) => {
    if (!m || typeof m !== "object") return false;
    const cat = String(m.category || "").trim().toLowerCase();
    if (cat === "credentials" || !SHAREABLE_LIFE_CATEGORY_SET.has(cat)) return false;
    if (allowedCategorySet && !allowedCategorySet.has(cat)) return false;
    if (m.is_revoked === true || String(m.is_revoked || "").trim().toLowerCase() === "true") return false;
    if (String(m.sensitivity_level || "").toLowerCase() === "prohibited") return false;
    const confStatus = String(m.confirmation_status ?? "").trim().toLowerCase();
    if (!CONFIRMED_MEMORY_STATUS_ALLOWLIST.has(confStatus)) return false;
    if (hasFormulaInjection(m.value) || hasFormulaInjection(m.key)) return false;
    if (hasSecretContent(m.value) || hasSecretContent(m.key)) return false;
    return true;
  });
}

function groupMemoriesByCategory(items) {
  const grouped = {};
  for (const cat of SHAREABLE_LIFE_CATEGORIES) {
    grouped[cat] = [];
  }
  for (const item of items) {
    const cat = SHAREABLE_LIFE_CATEGORY_SET.has(item.category) ? item.category : "profile_preference";
    grouped[cat].push(item);
  }
  return grouped;
}

function generateRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `req_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `req_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

function validateSensitivityAndSurface(maxSensitivityRaw, surfaceRaw = "local_owner") {
  const maxSensitivity = String(maxSensitivityRaw ?? "personal").trim();
  const surface = String(surfaceRaw ?? "local_owner").trim();

  if (!ALLOWED_SURFACES.has(surface)) {
    return { ok: false, status: 400, code: "INVALID_TARGET_SURFACE" };
  }
  if (maxSensitivity === "prohibited") {
    return { ok: false, status: 403, code: "ACCESS_LEVEL_DENIED" };
  }
  if (!ALLOWED_RETRIEVAL_TIERS.has(maxSensitivity)) {
    return { ok: false, status: 400, code: "INVALID_SENSITIVITY_TIER" };
  }
  if (surface === "external_ai" && maxSensitivity !== "non_sensitive") {
    return { ok: false, status: 403, code: "EXTERNAL_SENSITIVE_ACCESS_DENIED" };
  }
  return { ok: true, maxSensitivity, surface };
}

export function createWorkerApp(deps = {}) {
  let cachedMemoryCore = deps.memoryCore || null;
  const sharedCalendarTasks = deps.calendarTasks || createSyntheticCalendarTasks();
  const fallbackStore = deps.store || createInMemoryOperationalStore();
  const nowFn = typeof deps.now === "function" ? deps.now : () => Date.now();
  const fetchFn = deps.fetchFn ?? ((...args) => globalThis.fetch(...args));
  const telegramSender = typeof deps.telegramSender === "function" ? deps.telegramSender : null;

  // M1/M2 synthetic isolate-local limiter (no cross-request env.DB closure capture;
  // M4 live external AI enablement will migrate quota reservation to atomic D1/Durable Object).
  let cachedLimiter = deps.usageLimiter || null;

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
      externalSendEnabled,
      telegramSendEnabled,
      emergencyKillSwitch
    };
  }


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

  async function evaluateSharedM5Policy({
    runtime,
    env = {},
    ownerId,
    taskType,
    requestedProvider = "auto",
    payloadText = "",
    sensitivity = "non_sensitive",
    containsPii = false,
    explicitCloudConsent = false,
    localNode = { enabled: false, online: false },
    estimatedCostCents = 1,
    simulateUnknownBudget = false,
    overrideKillSwitch = false,
    overrideExternalSend = null,
    overrideCloudConfigured = false
  }) {
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const kstDate = isoToKstDate(nowIso);
    const kstMonth = kstDate.slice(0, 7);
    const capCents = computeEffectiveMonthlyCapCents(Number(env.AI_MONTHLY_BUDGET_USD || 2) * 100);

    const summary =
      typeof runtime.store.getAiRouterMonthlySummary === "function"
        ? await runtime.store.getAiRouterMonthlySummary({ ownerId, kstMonth })
        : { spent_cents: 0 };
    const limiterSnap =
      typeof runtime.usageLimiter?.getSnapshot === "function" ? runtime.usageLimiter.getSnapshot() : null;
    const limiterMonthCents = Math.round(Number(limiterSnap?.months?.[kstMonth]?.estimatedCostUsd || 0) * 100);
    const dailyLimit = Number(env.AI_DAILY_LIMIT ?? 100);
    const dailyReserved = Number(limiterSnap?.days?.[kstDate]?.reserved || 0);
    const spentCents = Math.max(Number(summary.spent_cents || 0), limiterMonthCents);

    let remainingBudgetCents = simulateUnknownBudget ? null : Math.max(0, capCents - spentCents);
    if (remainingBudgetCents !== null && dailyReserved >= dailyLimit) {
      remainingBudgetCents = 0;
    }

    const killSwitch =
      String(env.EMERGENCY_KILL_SWITCH || "false").trim().toLowerCase() === "true" || overrideKillSwitch === true;
    const externalSendEnabled =
      String(env.EXTERNAL_SEND_ENABLED || "false").trim() === "true" && overrideExternalSend !== false;

    const normReqProv = String(requestedProvider || "auto").trim().toLowerCase();
    const targetAdapterKey =
      normReqProv === "gemini_paid" || normReqProv === "gemini_paid_api" ? "gemini_paid_api" : "openai_api";
    const extPolicy = evaluateExternalSendPolicy(env, { provider: normReqProv === "auto" ? targetAdapterKey : normReqProv });

    let cloudConfigured = Boolean(overrideCloudConfigured);
    if (!cloudConfigured) {
      if (targetAdapterKey === "gemini_paid_api") {
        cloudConfigured =
          (Boolean(deps.geminiPaidAdapter || deps.aiRouter) || isConfiguredValue(env.GEMINI_PAID_API_KEY)) &&
          (Boolean(deps.geminiPaidAdapter || deps.aiRouter) ||
            String(env.GEMINI_PAID_BILLING_CONFIRMED ?? "false").trim().toLowerCase() === "true");
      } else {
        cloudConfigured = Boolean(deps.openaiAdapter || deps.aiRouter || isConfiguredValue(env.OPENAI_API_KEY));
      }
    }
    if (!extPolicy.allowed && !/gemini.*free/i.test(normReqProv)) {
      cloudConfigured = cloudConfigured && extPolicy.code !== "GEMINI_PAID_BILLING_UNCONFIRMED" && extPolicy.code !== "PROVIDER_KEY_MISSING";
    }

    const clampedEstCost = Math.min(200, Math.max(0, Math.floor(Number(estimatedCostCents ?? 1) || 0)));
    const decision = routeAiTask({
      taskType,
      sensitivity,
      containsPii,
      payloadText,
      explicitCloudConsent,
      requestedProvider: normReqProv,
      killSwitch,
      externalSendEnabled: externalSendEnabled && (extPolicy.allowed || /gemini.*free/i.test(normReqProv)),
      cloudProviderConfigured: cloudConfigured,
      cloudProviderName: targetAdapterKey,
      localNode,
      remainingBudgetCents,
      estimatedCostCents: clampedEstCost
    });

    const preDispatch = reverifyBeforeDispatch({
      decision,
      payloadText,
      sensitivity,
      containsPii,
      explicitCloudConsent,
      killSwitch,
      remainingBudgetCents
    });

    return {
      nowIso,
      kstMonth,
      capCents,
      spentCents,
      remainingBudgetCents,
      clampedEstCost,
      targetAdapterKey,
      decision,
      preDispatch
    };
  }

  async function executeSharedM5CloudCall({
    runtime,
    env = {},
    ownerId,
    taskType,
    requestedProvider = "openai_api",
    prompt = "",
    systemPrompt = "",
    kind = "daily_lifecycle",
    estimatedCostCents = 1
  }) {
    const evalRes = await evaluateSharedM5Policy({
      runtime,
      env,
      ownerId,
      taskType,
      requestedProvider,
      payloadText: `${systemPrompt}\n${prompt}`,
      sensitivity: "non_sensitive",
      containsPii: false,
      explicitCloudConsent: false,
      estimatedCostCents
    });

    const inputHash = (await sha256Hex(`${taskType}:${prompt}`)).slice(0, 12);
    if (evalRes.decision.route !== "cloud_ai" || !evalRes.preDispatch.ok) {
      if (typeof runtime.store.recordAiRouterLog === "function") {
        const logEntry = buildMinimalRouterLog({
          decision: { ...evalRes.decision, estimated_cost_cents: 0 },
          inputHash12: inputHash,
          nowIso: evalRes.nowIso
        });
        await runtime.store.recordAiRouterLog({ ownerId, kstMonth: evalRes.kstMonth, logEntry });
      }
      return { ok: false, modelCalled: false, text: "", decision: evalRes.decision };
    }

    let aiRes = null;
    let uncertainError = false;
    try {
      aiRes = await runtime.aiRouter.generate({
        provider: evalRes.targetAdapterKey,
        prompt,
        systemPrompt,
        kind
      });
      await persistLatestUsageEvent(runtime.store, runtime.usageLimiter);
    } catch {
      uncertainError = true;
      aiRes = { ok: false, modelCalled: true, text: "", code: "PROVIDER_CALL_UNCERTAIN" };
    }

    const succeeded = Boolean(aiRes?.ok && String(aiRes.text || "").trim());
    const actualChargedCents = aiRes?.modelCalled ? Math.max(1, evalRes.clampedEstCost) : 0;
    if (typeof runtime.store.recordAiRouterLog === "function") {
      const logEntry = buildMinimalRouterLog({
        decision: {
          ...evalRes.decision,
          route: succeeded ? "cloud_ai" : "deterministic_code",
          reason_code: succeeded ? "CLOUD_APPROVED" : String(aiRes?.code || "CLOUD_CALL_FALLBACK"),
          estimated_cost_cents: actualChargedCents
        },
        inputHash12: inputHash,
        nowIso: evalRes.nowIso
      });
      await runtime.store.recordAiRouterLog({ ownerId, kstMonth: evalRes.kstMonth, logEntry });
    }

    return {
      ok: succeeded,
      modelCalled: Boolean(aiRes?.modelCalled),
      uncertain: uncertainError || Boolean(aiRes?.modelCalled && !succeeded),
      text: succeeded ? String(aiRes.text).trim() : "",
      decision: evalRes.decision
    };
  }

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

  async function safeAudit(store, entry) {
    if (!store || typeof store.recordAudit !== "function") return;
    try {
      await store.recordAudit({ ...entry, nowIso: new Date(nowFn()).toISOString() });
    } catch {
      // Audit storage failure must never crash fail-closed responses.
    }
  }

  async function persistLatestUsageEvent(store, usageLimiter) {
    if (!store || typeof store.recordUsageEvent !== "function") return;
    try {
      const snap = usageLimiter.snapshot(nowFn());
      const latest = snap.recentEvents[snap.recentEvents.length - 1];
      if (latest) {
        await store.recordUsageEvent(latest);
      }
    } catch {
      // Usage persistence error must not break fail-closed responses.
    }
  }

  function attachCors(response, corsHeaders) {
    if (!corsHeaders || Object.keys(corsHeaders).length === 0) return response;
    const merged = new Headers(response.headers);
    for (const [k, v] of Object.entries(corsHeaders)) {
      if (!merged.has(k)) merged.set(k, v);
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
  }

  async function fetch(request, env = {}) {
    const corsHeaders = buildCorsHeaders(request, env);
    const res = await handleFetch(request, env, corsHeaders);
    return attachCors(res, corsHeaders);
  }

  async function handleFetch(request, env = {}, corsHeaders = {}) {
    const requestId = generateRequestId();
    let store = fallbackStore;
    let method = "UNKNOWN";
    let pathname = "/";

    try {
      const url = new URL(request.url);
      pathname = url.pathname.replace(/\/+$/, "") || "/";
      method = String(request.method || "GET").toUpperCase();

      // Strict-origin CORS preflight
      if (method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { ...corsHeaders, "x-request-id": requestId } });
      }

      const runtime = resolveRuntime(env);
      store = runtime.store;
      const {
        memoryCore,
        usageLimiter,
        aiRouter,
        core,
        externalSendEnabled,
        telegramSendEnabled,
        emergencyKillSwitch
      } = runtime;

      // 1. Minimal non-sensitive health endpoint
      if (pathname === "/health" || pathname === "/api/health") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        return jsonResponse(
          {
            ok: true,
            service: "sonseo-os-worker",
            stage: "STAGE_1_M4",
            env: String(env.APP_ENV || "development"),
            storage: store.backend,
            memoryBackend: memoryCore.backend || "synthetic_memory_core",
            workspaceBackend: runtime.calendarTasks?.backend || "synthetic_workspace",
            guardrails: {
              authEnforced: true,
              externalSendEnabled,
              telegramSendEnabled,
              emergencyKillSwitch,
              freeGeminiPiiBlocked: true
            },
            aiProvider: String(env.AI_PROVIDER || "deterministic"),
            aiDailyLimit: Number(env.AI_DAILY_LIMIT ?? 100),
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 2. Telegram Webhook (P0: pre-body secret check + owner chat_id + update_id deduplication)
      if (pathname === "/webhook/telegram") {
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

      // 3. P0 Owner Authentication Gate for all operational API routes
      const auth = await verifyOwnerRequest(request, env, { now: nowFn, fetchFn });
      if (!auth.ok) {
        await safeAudit(store, {
          layer: "WORKER_SECURITY",
          requestId,
          action: `${method} ${pathname}`,
          decision: "DENY",
          code: auth.code
        });
        return jsonResponse({ ok: false, code: auth.code, request_id: requestId }, { status: auth.status, requestId });
      }

      const ownerId = auth.ownerId;

      // 4. Chat endpoint: POST /chat or /api/chat (M2-01 multi-turn context + M2-05/06/07)
      if (pathname === "/chat" || pathname === "/api/chat") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }

        const message = String(parsed.data.message ?? "").trim();
        if (!message) {
          return jsonResponse({ ok: false, code: "EMPTY_MESSAGE", request_id: requestId }, { status: 400, requestId });
        }

        let requestedSessionId = null;
        if (parsed.data.session_id !== undefined && parsed.data.session_id !== null && String(parsed.data.session_id).trim() !== "") {
          const candidateId = String(parsed.data.session_id).trim();
          if (!SAFE_SESSION_ID_REGEX.test(candidateId)) {
            return jsonResponse({ ok: false, code: "INVALID_SESSION_ID", request_id: requestId }, { status: 400, requestId });
          }
          requestedSessionId = candidateId;
        }

        const wake = parseAiWakeWord(message);
        const allowAi =
          parsed.data.allow_ai === true ||
          (Boolean(wake) && parsed.data.allow_ai !== false && externalSendEnabled);
        const requestedProvider = wake
          ? wake.provider
          : parsed.data.ai_provider
            ? String(parsed.data.ai_provider).trim().toLowerCase()
            : String(env.AI_PROVIDER || "deterministic").trim().toLowerCase();
        const effectivePromptMessage = wake ? wake.stripped || "안녕! 지금 나에게 간단히 인사해 줘." : message;

        const isExternalProvider =
          allowAi && requestedProvider !== "deterministic" && requestedProvider !== "local_ollama";
        const effectiveSurface =
          isExternalProvider && parsed.data.max_sensitivity !== undefined ? "external_ai" : "local_owner";

        const defaultChatSensitivity = isExternalProvider ? "non_sensitive" : "sensitive_personal";
        const sensCheck = validateSensitivityAndSurface(
          parsed.data.max_sensitivity ?? defaultChatSensitivity,
          effectiveSurface
        );
        if (!sensCheck.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "POST_CHAT_ACCESS_LEVEL",
            decision: "DENY",
            code: sensCheck.code
          });
          return jsonResponse({ ok: false, code: sensCheck.code, request_id: requestId }, { status: sensCheck.status, requestId });
        }

        const catCheck = validateIncludeCategories(parsed.data.include_categories);
        if (!catCheck.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "POST_CHAT_CATEGORY_DENY",
            decision: "DENY",
            code: catCheck.code
          });
          return jsonResponse({ ok: false, code: catCheck.code, request_id: requestId }, { status: catCheck.status, requestId });
        }

        // P0 Secret Guard: Never send passwords, bank accounts, 16-digit cards, resident IDs, or API keys to external AI!
        if (isExternalProvider && hasSecretContent(message)) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "POST_CHAT_SECRET_BLOCKED",
            decision: "DENY",
            code: "SECRET_CONTENT_BLOCKED"
          });
          return jsonResponse(
            {
              ok: true,
              session_id: requestedSessionId || null,
              intent: "secret_blocked",
              reply:
                "[보안 차단 · AI 미호출] 비밀번호·계좌번호·카드번호·주민번호·API 키가 감지되어 외부 AI로 전송하지 않았습니다. 해당 정보를 빼고 다시 질문해 주세요.",
              ai_called: false,
              ai_provider: "deterministic_guard",
              degraded: true,
              fallback_code: "SECRET_CONTENT_BLOCKED",
              data: null,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        }

        // Friendly fail-closed guide when owner invokes Gemini before paid API key + billing confirmation are configured
        const geminiPaidReady =
          Boolean(deps.geminiPaidAdapter) ||
          (isConfiguredValue(env.GEMINI_PAID_API_KEY) &&
            String(env.GEMINI_PAID_BILLING_CONFIRMED ?? "false").trim().toLowerCase() === "true");
        if (allowAi && requestedProvider === "gemini_paid_api" && !geminiPaidReady) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "POST_CHAT_GEMINI_PAID_REQUIRED",
            decision: "DENY",
            code: "GEMINI_PAID_NOT_CONFIGURED"
          });
          return jsonResponse(
            {
              ok: true,
              session_id: requestedSessionId || null,
              intent: "gemini_paid_not_configured",
              reply:
                "✨ 아직 제미나이 서비스 준비 중이에요! (돈 벌어라 💸)\n지금은 '지피티야 ...'로 바로 대화하거나, 기억 탭에서 M5 맥락 복사로 공식 Gemini 앱을 이용해 주세요!",
              ai_called: false,
              ai_provider: "deterministic_guard",
              ai_model: null,
              degraded: true,
              fallback_code: "GEMINI_PAID_NOT_CONFIGURED",
              data: null,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        }

        const nowIso = new Date(nowFn()).toISOString();
        let session;
        try {
          session = await store.ensureSession({
            sessionId: requestedSessionId,
            ownerId,
            channel: "web",
            title: message.slice(0, 60),
            nowIso
          });
        } catch (err) {
          if (err?.code === "SESSION_FORBIDDEN") {
            await safeAudit(store, {
              layer: "WORKER_SECURITY",
              requestId,
              action: "CHAT_SESSION_ACCESS",
              decision: "DENY",
              code: "SESSION_FORBIDDEN"
            });
            return jsonResponse({ ok: false, code: "SESSION_FORBIDDEN", request_id: requestId }, { status: 403, requestId });
          }
          throw err;
        }

        // Load recent conversation context BEFORE appending current message
        const rawRecentMessages =
          typeof store.getRecentMessages === "function"
            ? await store.getRecentMessages({ sessionId: session.id, ownerId, limit: 8 })
            : [];
        const LOCAL_SENSITIVE_INTENTS = new Set([
          "memory_search",
          "memo_search",
          "memo_save",
          "briefing",
          "schedule_list",
          "task_list",
          "secret_blocked"
        ]);
        const recentMessages = isExternalProvider
          ? rawRecentMessages
              .filter((m) => {
                const txt = String(m?.content ?? "");
                if (!txt || hasSecretContent(txt)) return false;
                if (m?.role === "assistant") {
                  if (LOCAL_SENSITIVE_INTENTS.has(String(m?.intent || ""))) return false;
                  if (String(m?.ai_provider || "") === "deterministic") return false;
                  if (/\[승인 기억 (?:참고|검색)|\[일일 브리핑|\[메모/.test(txt)) return false;
                }
                if (m?.role === "user" && /^\s*\//.test(txt)) return false;
                return true;
              })
              .map((m) => ({ ...m, content: neutralizeUntrustedText(m.content).text }))
          : rawRecentMessages;

        // Owner-selected life categories for AI chat (hard-blocks secrets, credentials, pending, revoked, conflicts, stale)
        let overrideContextSummary = null;
        let overrideApprovedItems = null;
        let memoryDegradedOverride = false;
        let memoryFallbackCodeOverride = null;
        if (allowAi && catCheck.explicit) {
          overrideApprovedItems = [];
          overrideContextSummary = "";
          if (catCheck.categories.length > 0 && typeof memoryCore.listMemories === "function") {
            try {
              const listed = await memoryCore.listMemories({
                categories: catCheck.categories,
                excludeOpenConflicts: true,
                excludeStale: true,
                limit: 200
              });
              const safeItems = safeFilterShareableMemories(
                listed?.items || [],
                new Set(catCheck.categories)
              ).slice(0, 40);
              overrideApprovedItems = safeItems;
              const grouped = groupMemoriesByCategory(safeItems);
              const blocks = [];
              for (const cat of SHAREABLE_LIFE_CATEGORIES) {
                const catList = grouped[cat] || [];
                if (catList.length === 0) continue;
                blocks.push(`[${MEMORY_CATEGORY_LABELS[cat] || cat}]`);
                for (const m of catList) {
                  const flatVal = neutralizeUntrustedText(String(m.value ?? "").replace(/[\r\n]+/g, " ").trim()).text;
                  if (flatVal) blocks.push(`- ${flatVal}`);
                }
              }
              overrideContextSummary = blocks.join("\n").slice(0, 3200);
            } catch {
              memoryDegradedOverride = true;
              memoryFallbackCodeOverride = "MEMORY_SEARCH_FAILED_FALLBACK";
            }
          }
        }

        await store.appendMessage({ sessionId: session.id, role: "user", content: message, nowIso });

        const turn = await core.handleChatTurn({
          ownerId,
          message: effectivePromptMessage,
          channel: "web",
          allowAi,
          aiProvider: requestedProvider,
          recentMessages,
          maxSensitivity: sensCheck.maxSensitivity,
          overrideContextSummary,
          overrideApprovedItems,
          memoryDegradedOverride,
          memoryFallbackCodeOverride
        });

        if (allowAi) {
          await persistLatestUsageEvent(store, usageLimiter);
        }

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
          action: "POST_CHAT",
          decision: turn.degraded ? "FALLBACK" : "ALLOW",
          code: turn.fallbackCode || turn.code
        });

        return jsonResponse(
          {
            ok: turn.ok,
            session_id: session.id,
            intent: turn.intent,
            reply: turn.reply,
            ai_called: turn.aiCalled,
            ai_provider: turn.aiProvider,
            ai_model: turn.aiModel || null,
            degraded: turn.degraded,
            fallback_code: turn.fallbackCode || null,
            data: turn.data ?? null,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 5. Session history lookup: GET /sessions/latest & GET /sessions/:id
      if (pathname === "/sessions/latest" || pathname === "/api/sessions/latest") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const channel = String(url.searchParams.get("channel") || "web").trim();
        const latest =
          typeof store.getLatestSessionWithMessages === "function"
            ? await store.getLatestSessionWithMessages({ ownerId, channel, limit: 30 })
            : null;
        return jsonResponse(
          { ok: true, session: latest?.session || null, messages: latest?.messages || [], request_id: requestId },
          { status: 200, requestId }
        );
      }

      const sessionMatch = pathname.match(/^\/(?:api\/)?sessions\/([A-Za-z0-9_-]{3,80})$/);
      if (sessionMatch) {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const sessionId = sessionMatch[1];
        const found = await store.getSessionWithMessages({ sessionId, ownerId });
        if (!found) {
          return jsonResponse({ ok: false, code: "SESSION_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
        }
        if (found.forbidden) {
          return jsonResponse({ ok: false, code: "SESSION_FORBIDDEN", request_id: requestId }, { status: 403, requestId });
        }
        return jsonResponse(
          { ok: true, session: found.session, messages: found.messages, request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 6. Deterministic Morning Briefing (M3-02 date-aware), Schedule, Tasks
      if (pathname === "/briefing" || pathname === "/api/briefing") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawDate = url.searchParams.get("date");
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const briefing = await core.buildDailyBriefing({ ownerId, dateKst: rawDate || undefined });
        return jsonResponse({ ...briefing, request_id: requestId }, { status: 200, requestId });
      }

      // 6b. M3-01 Goals CRUD: GET/POST /api/goals, PATCH /api/goals/:id
      if (pathname === "/goals" || pathname === "/api/goals") {
        if (method === "GET") {
          const statusFilter = url.searchParams.get("status") || null;
          const result = await core.listGoals({ ownerId, status: statusFilter });
          return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const created = await core.createGoal({
            ownerId,
            title: parsed.data.title,
            horizon: parsed.data.horizon || "long",
            reason: parsed.data.reason,
            importance: parsed.data.importance || "high",
            doneCriteria: parsed.data.done_criteria
          });
          return jsonResponse({ ...created, request_id: requestId }, { status: created.status, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      const goalPatchMatch = pathname.match(/^\/(?:api\/)?goals\/([^/]+)$/);
      if (goalPatchMatch) {
        if (method !== "PATCH") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const goalId = goalPatchMatch[1];
        if (!SAFE_GOAL_ID_REGEX.test(goalId)) {
          return jsonResponse({ ok: false, code: "INVALID_GOAL_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const updated = await core.updateGoal({ ownerId, goalId, patch: parsed.data });
        return jsonResponse({ ...updated, request_id: requestId }, { status: updated.status, requestId });
      }

      // 6c. M3-03 Task Prioritization, 5-Min Decomposition & Interruption Recovery
      if (pathname === "/tasks/prioritized" || pathname === "/api/tasks/prioritized") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const pri = await core.prioritizeTasks({ ownerId });
        return jsonResponse({ ...pri, request_id: requestId }, { status: 200, requestId });
      }

      if (pathname === "/tasks/decompose" || pathname === "/api/tasks/decompose") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const dec = core.decomposeTask({
          title: parsed.data.title,
          priority: parsed.data.priority || "normal",
          blockerReason: parsed.data.blocker_reason ?? null
        });
        return jsonResponse({ ...dec, request_id: requestId }, { status: dec.status, requestId });
      }

      if (pathname === "/recovery" || pathname === "/api/recovery") {
        if (method === "GET") {
          const card = await core.getRecoveryCard({ ownerId });
          return jsonResponse({ ...card, request_id: requestId }, { status: 200, requestId });
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const saved = await core.saveRecoveryCheckpoint({
            ownerId,
            title: parsed.data.title,
            lastCheckpoint: parsed.data.last_checkpoint,
            priority: parsed.data.priority || "normal",
            rewardHint: parsed.data.reward_hint || ""
          });
          return jsonResponse({ ...saved, request_id: requestId }, { status: saved.status, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      const recoveryOutcomeMatch = pathname.match(/^\/(?:api\/)?recovery\/([^/]+)\/outcome$/);
      if (recoveryOutcomeMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const recoveryId = recoveryOutcomeMatch[1];
        if (!SAFE_RECOVERY_ID_REGEX.test(recoveryId)) {
          return jsonResponse({ ok: false, code: "INVALID_RECOVERY_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const res = await core.recordRecoveryOutcome({
          ownerId,
          recoveryId,
          outcome: String(parsed.data.outcome ?? "").trim(),
          abortReason: String(parsed.data.abort_reason ?? "").trim()
        });
        return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
      }

      // 6b-2. M3-09/M3-10 Recovery Dialogue Sessions: GET /api/recovery/sessions
      if (pathname === "/recovery/sessions" || pathname === "/api/recovery/sessions") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const limit = Number(url.searchParams.get("limit") || 20);
        const items =
          typeof store.listRecoverySessions === "function"
            ? await store.listRecoverySessions({ ownerId, limit })
            : [];
        return jsonResponse(
          {
            ok: true,
            items,
            stall_types: RECOVERY_STALL_TYPES,
            action_choices: RECOVERY_ACTION_CHOICES,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 6b-3. M3-09/M3-10 Memory-Grounded Recovery Dialogue & ₩0 Deterministic Fallback: POST /api/recovery/dialogue
      if (pathname === "/recovery/dialogue" || pathname === "/api/recovery/dialogue") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const rawStall = String(parsed.data.stall_type ?? "other").trim().toLowerCase();
        const stallType = VALID_STALL_TYPES.has(rawStall) ? rawStall : "other";
        const userInput = String(parsed.data.user_input ?? "").trim().slice(0, 600);
        const rawEnergy = String(parsed.data.energy_mode ?? "normal").trim().toLowerCase();
        const energyMode = ["normal", "low", "recovery"].includes(rawEnergy) ? rawEnergy : "normal";
        const useAi = parsed.data.use_ai !== false;
        const requestedProvider = String(parsed.data.provider ?? "openai_api").trim().toLowerCase();
        const nowIso = new Date(nowFn()).toISOString();

        if (userInput && hasSecretContent(userInput)) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "RECOVERY_DIALOGUE_SECRET_BLOCKED",
            decision: "DENY",
            code: "SECRET_CONTENT_BLOCKED"
          });
          return jsonResponse(
            { ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId },
            { status: 400, requestId }
          );
        }

        // 1. Safety-first crisis override (deterministic, non-diagnostic)
        if (detectCrisisOrSafetyConcern(userInput)) {
          const safetyRes = buildSafetyFirstResponse();
          const savedSession =
            typeof store.createRecoverySession === "function"
              ? await store.createRecoverySession({
                  ownerId,
                  stallType,
                  userInput: "[safety_override_redacted]",
                  energyMode,
                  linkedGoalId: null,
                  referencedMemoryIds: [],
                  responseMode: "safety_first",
                  aiProvider: "deterministic_safety",
                  guidanceText: safetyRes.guidance_text,
                  nowIso
                })
              : null;
          return jsonResponse(
            {
              ok: true,
              session: savedSession,
              ...safetyRes,
              action_choices: safetyRes.suggested_choices,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        }

        // 2. Single-source approved memory, goal & paused checkpoint recall
        let rawMemories = [];
        try {
          if (typeof memoryCore.listMemories === "function") {
            const listed = await memoryCore.listMemories({ limit: 300 });
            rawMemories = safeFilterShareableMemories(listed?.items || []);
          }
        } catch {
          rawMemories = [];
        }
        const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
        const recoveryTasks =
          typeof store.listRecoveryTasks === "function" ? await store.listRecoveryTasks({ ownerId }) : [];

        const context = selectRecoveryContext({
          stallType,
          userInput,
          energyMode,
          memories: rawMemories,
          goals,
          recoveryTasks
        });

        // 3. Cloud AI (only approved cloud providers — NEVER local AI for core guidance) or ₩0 Deterministic Fallback
        let responseMode = "deterministic_fallback";
        let aiProviderUsed = "deterministic";
        let guidanceText = buildDeterministicRecoveryGuidance({ stallType, energyMode, context });
        let fallbackReason = useAi ? "AI_UNAVAILABLE" : "USER_DISABLED_AI";

        const isAllowedCloudProvider = requestedProvider === "openai_api" || requestedProvider === "gemini_paid_api";
        if (useAi && isAllowedCloudProvider) {
          const policy = evaluateExternalSendPolicy(env, { provider: requestedProvider });
          if (policy.allowed) {
            const promptPack = buildCloudRecoveryContextBlock({
              stallType,
              userInput: neutralizeUntrustedText(userInput).text,
              energyMode,
              context,
              includeSensitivePersonal: false
            });
            try {
              const aiRes = await aiRouter.generate({
                provider: requestedProvider,
                prompt: promptPack.userPrompt,
                systemPrompt: promptPack.systemPrompt,
                kind: "recovery_dialogue"
              });
              await persistLatestUsageEvent(store, usageLimiter);
              if (aiRes?.ok && String(aiRes.text || "").trim()) {
                responseMode = "cloud_ai";
                aiProviderUsed = aiRes.provider || requestedProvider;
                guidanceText = String(aiRes.text).trim();
                fallbackReason = null;
              } else {
                fallbackReason = aiRes?.code || "CLOUD_AI_FAILED";
              }
            } catch {
              fallbackReason = "CLOUD_AI_ERROR";
            }
          } else {
            fallbackReason = policy.code || "EXTERNAL_SEND_BLOCKED";
          }
        }

        const savedSession =
          typeof store.createRecoverySession === "function"
            ? await store.createRecoverySession({
                ownerId,
                stallType,
                userInput,
                energyMode,
                linkedGoalId: context.linked_goal_id,
                referencedMemoryIds: context.referenced_memory_ids,
                responseMode,
                aiProvider: aiProviderUsed,
                guidanceText,
                nowIso
              })
            : null;

        return jsonResponse(
          {
            ok: true,
            session: savedSession,
            response_mode: responseMode,
            ai_provider: aiProviderUsed,
            fallback_reason: fallbackReason,
            guidance_text: guidanceText,
            context,
            action_choices: RECOVERY_ACTION_CHOICES,
            timer_optional: true,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 6b-4. M3-10 Record User Autonomous Choice: POST /api/recovery/sessions/:id/choose
      const recoverySessionChooseMatch = pathname.match(/^\/(?:api\/)?recovery\/sessions\/([^/]+)\/choose$/);
      if (recoverySessionChooseMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const sessionId = recoverySessionChooseMatch[1];
        if (!SAFE_RECOVERY_SESSION_ID_REGEX.test(sessionId)) {
          return jsonResponse({ ok: false, code: "INVALID_RECOVERY_SESSION_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const actionType = String(parsed.data.action_type ?? "none").trim().toLowerCase();
        const actionText = String(parsed.data.action_text ?? "").trim().slice(0, 400);
        const usedTimer = Boolean(parsed.data.used_timer);
        if (actionText && hasSecretContent(actionText)) {
          return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const updated = await store.updateRecoverySessionChoice({
          sessionId,
          ownerId,
          actionType,
          actionText,
          usedTimer,
          nowIso
        });
        if (!updated.ok) {
          return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
        }

        let createdCheckpoint = null;
        let createdApprovalCandidate = null;
        if (actionType === "save_checkpoint" && actionText) {
          const cpRes = await core.saveRecoveryCheckpoint({
            ownerId,
            title: String(parsed.data.checkpoint_title || actionText).slice(0, 120),
            lastCheckpoint: actionText,
            priority: "normal"
          });
          if (cpRes?.ok) createdCheckpoint = cpRes.task || cpRes.recovery || null;
        } else if (actionType === "reschedule_candidate" && typeof store.createApproval === "function") {
          const expiresAtIso = new Date(nowFn() + 10 * 60 * 1000).toISOString();
          const apprRes = await store.createApproval({
            ownerId,
            actionType: "schedule_adjust_candidate",
            payload: {
              recovery_session_id: sessionId,
              summary: actionText || "재시작 탭에서 요청한 일정 조정 후보 (승인 전 자동 변경 금지)"
            },
            idempotencyKey: `rec_resched_${sessionId}_${Date.now()}`,
            expiresAtIso,
            nowIso
          });
          createdApprovalCandidate = apprRes?.approval || null;
        }

        return jsonResponse(
          {
            ok: true,
            code: updated.code,
            session: updated.session,
            checkpoint: createdCheckpoint,
            approval_candidate: createdApprovalCandidate,
            timer_skipped: !usedTimer,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 6b-5. M3-10 Optional Feedback & Pending Candidate Handoff: POST /api/recovery/sessions/:id/feedback
      const recoverySessionFeedbackMatch = pathname.match(/^\/(?:api\/)?recovery\/sessions\/([^/]+)\/feedback$/);
      if (recoverySessionFeedbackMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const sessionId = recoverySessionFeedbackMatch[1];
        if (!SAFE_RECOVERY_SESSION_ID_REGEX.test(sessionId)) {
          return jsonResponse({ ok: false, code: "INVALID_RECOVERY_SESSION_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const feedback = parsed.data.feedback ? String(parsed.data.feedback).trim().toLowerCase() : null;
        const feedbackNote = String(parsed.data.feedback_note ?? "").trim().slice(0, 400);
        const saveAsCandidate = Boolean(parsed.data.save_as_memory_candidate);
        const candidateValue = String(parsed.data.candidate_value ?? feedbackNote ?? "").trim().slice(0, 400);

        if ((feedbackNote && hasSecretContent(feedbackNote)) || (candidateValue && hasSecretContent(candidateValue))) {
          return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        if ((feedbackNote && hasFormulaInjection(feedbackNote)) || (candidateValue && hasFormulaInjection(candidateValue))) {
          return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }

        const nowIso = new Date(nowFn()).toISOString();
        if (typeof store.getRecoverySession === "function") {
          const existingSession = await store.getRecoverySession({ sessionId, ownerId });
          if (!existingSession.ok) {
            return jsonResponse(
              { ok: false, code: existingSession.code, request_id: requestId },
              { status: existingSession.status, requestId }
            );
          }
        }
        let createdCandidate = null;
        if (saveAsCandidate && candidateValue && typeof memoryCore.createCandidate === "function") {
          const candRes = await memoryCore.createCandidate({
            category: "profile_preference",
            subject: "owner",
            attribute: "coping_pattern",
            value: candidateValue,
            sensitivity_level: "personal",
            source_label: `recovery_feedback:${sessionId}`,
            origin_type: "user_direct_statement",
            fact_type: "user_stated_fact"
          });
          if (candRes?.ok) {
            createdCandidate = candRes.candidate
              ? { ...candRes.candidate, id: candRes.candidate.candidate_id || candRes.candidate.id }
              : { id: candRes.candidate_id || null, status: "pending" };
          }
        }

        const updated = await store.updateRecoverySessionFeedback({
          sessionId,
          ownerId,
          feedback,
          feedbackNote,
          feedbackCandidateId: createdCandidate?.id || null,
          nowIso
        });
        if (!updated.ok) {
          return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
        }

        return jsonResponse(
          {
            ok: true,
            code: updated.code,
            session: updated.session,
            candidate: createdCandidate,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 6b-6. Stage 2 S2-M1 Proactive Prefs: GET/PATCH /api/proactive/prefs
      if (pathname === "/proactive/prefs" || pathname === "/api/proactive/prefs") {
        if (method === "GET") {
          const prefs =
            typeof store.getProactivePrefs === "function"
              ? await store.getProactivePrefs({ ownerId })
              : {
                  owner_id: ownerId,
                  morning_time_kst: "06:30",
                  evening_time_kst: "21:30",
                  dnd_start_kst: "22:30",
                  dnd_end_kst: "06:30",
                  max_non_essential_per_day: 2,
                  default_core_task_count: 1,
                  channel_prefs: { web: true, telegram: true }
                };
          return jsonResponse({ ok: true, prefs, request_id: requestId }, { status: 200, requestId });
        }
        if (method === "PATCH") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const patch = {};
          for (const field of ["morning_time_kst", "evening_time_kst", "dnd_start_kst", "dnd_end_kst"]) {
            if (parsed.data[field] !== undefined) {
              const val = String(parsed.data[field]).trim();
              if (!HHMM_REGEX.test(val)) {
                return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", field, request_id: requestId }, { status: 400, requestId });
              }
              patch[field] = val;
            }
          }
          if (parsed.data.max_non_essential_per_day !== undefined) {
            patch.max_non_essential_per_day = Number(parsed.data.max_non_essential_per_day);
          }
          if (parsed.data.default_core_task_count !== undefined) {
            patch.default_core_task_count = Number(parsed.data.default_core_task_count);
          }
          if (parsed.data.channel_prefs && typeof parsed.data.channel_prefs === "object") {
            const existingPrefs = await store.getProactivePrefs({ ownerId });
            const cur = existingPrefs?.channel_prefs && typeof existingPrefs.channel_prefs === "object" ? existingPrefs.channel_prefs : {};
            const cp = parsed.data.channel_prefs;
            patch.channel_prefs = {
              web: cp.web !== undefined ? Boolean(cp.web) : cur.web !== false,
              telegram: cp.telegram !== undefined ? Boolean(cp.telegram) : cur.telegram !== false,
              email_extraction_enabled:
                cp.email_extraction_enabled !== undefined
                  ? Boolean(cp.email_extraction_enabled)
                  : Boolean(cur.email_extraction_enabled),
              enabled_channels: Array.isArray(cp.enabled_channels)
                ? cp.enabled_channels.map((c) => String(c).slice(0, 32)).slice(0, 5)
                : Array.isArray(cur.enabled_channels)
                  ? cur.enabled_channels
                  : ["web"],
              muted_types: Array.isArray(cp.muted_types)
                ? cp.muted_types.map((t) => String(t).slice(0, 64)).slice(0, 20)
                : Array.isArray(cur.muted_types)
                  ? cur.muted_types
                  : [],
              paused_until_kst_date:
                cp.paused_until_kst_date !== undefined
                  ? cp.paused_until_kst_date
                    ? String(cp.paused_until_kst_date).slice(0, 16)
                    : null
                  : cur.paused_until_kst_date || null
            };
          }
          const nowIso = new Date(nowFn()).toISOString();
          const prefs = await store.upsertProactivePrefs({ ownerId, patch, nowIso });
          return jsonResponse({ ok: true, prefs, request_id: requestId }, { status: 200, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      // 6b-7. Stage 2 S2-M1 Daily Life Cycle Read: GET /api/daily/today
      if (pathname === "/daily/today" || pathname === "/api/daily/today") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawDate = url.searchParams.get("date");
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const kstDate = rawDate || isoToKstDate(new Date(nowFn()).toISOString());
        const prefs = typeof store.getProactivePrefs === "function" ? await store.getProactivePrefs({ ownerId }) : null;
        const cycle = typeof store.getDailyCycle === "function" ? await store.getDailyCycle({ ownerId, kstDate }) : null;
        const coreTasks =
          typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
        const recentCycles =
          typeof store.listRecentDailyCycles === "function"
            ? await store.listRecentDailyCycles({ ownerId, limit: 3 })
            : [];
        const prevReview =
          typeof store.getLatestDailyReviewBefore === "function"
            ? await store.getLatestDailyReviewBefore({ ownerId, beforeKstDate: kstDate })
            : null;
        const adaptiveProposal = buildAdaptiveDayProposal({
          energyMode: cycle?.energy_mode || "normal",
          recentCycles,
          coreTasks
        });
        const handoffRefId = prevReview ? `handoff:${prevReview.kst_date}` : null;
        const alreadyImported = Boolean(handoffRefId && coreTasks.some((t) => t.source_ref_id === handoffRefId));
        const alreadySkipped = Boolean(
          handoffRefId && cycle?.data_freshness?.handoff_skipped_ref === handoffRefId
        );
        return jsonResponse(
          {
            ok: true,
            kst_date: kstDate,
            prefs,
            cycle,
            core_tasks: coreTasks,
            adaptive_proposal: adaptiveProposal,
            previous_review_reference: prevReview
              ? {
                  kst_date: prevReview.kst_date,
                  status: prevReview.status,
                  achievements_text: prevReview.achievements_text || "",
                  next_day_handoff_note: prevReview.next_day_handoff_note,
                  incomplete_reason: prevReview.incomplete_reason,
                  helpful_methods_text: prevReview.helpful_methods_text,
                  already_imported: alreadyImported,
                  already_skipped: alreadySkipped,
                  auto_rolled_over: false
                }
              : null,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // Feature A: POST /api/daily/handoff/decision (import yesterday's '내일 첫 행동' as today's Core Task candidate or skip)
      if (pathname === "/daily/handoff/decision" || pathname === "/api/daily/handoff/decision") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const decision = String(parsed.data.decision || "").trim().toLowerCase();
        if (decision !== "import" && decision !== "skip") {
          return jsonResponse({ ok: false, code: "INVALID_HANDOFF_DECISION", request_id: requestId }, { status: 400, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const rawDate = parsed.data.date ? String(parsed.data.date).trim() : "";
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const kstDate = rawDate || isoToKstDate(nowIso);
        const prevReview =
          typeof store.getLatestDailyReviewBefore === "function"
            ? await store.getLatestDailyReviewBefore({ ownerId, beforeKstDate: kstDate })
            : null;
        if (!prevReview || !String(prevReview.next_day_handoff_note || "").trim()) {
          return jsonResponse({ ok: false, code: "HANDOFF_NOTE_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
        }

        const handoffRefId = `handoff:${prevReview.kst_date}`;
        const existingCycle = await store.getDailyCycle({ ownerId, kstDate });

        if (decision === "skip") {
          const savedCycle = await store.upsertDailyCycle({
            ownerId,
            kstDate,
            data: {
              status: existingCycle?.status || "not_started",
              data_freshness: {
                ...(existingCycle?.data_freshness || {}),
                handoff_skipped_ref: handoffRefId
              }
            },
            nowIso
          });
          return jsonResponse(
            { ok: true, decision: "skip", handoff_ref_id: handoffRefId, cycle: savedCycle, request_id: requestId },
            { status: 200, requestId }
          );
        }

        // Idempotent import: repeated clicks across Fold & PC create at most 1 candidate task
        const existingTasks = await store.listDailyCoreTasks({ ownerId, kstDate });
        const already = existingTasks.find((t) => t.source_ref_id === handoffRefId);
        if (already) {
          return jsonResponse(
            { ok: true, decision: "import", reused: true, task: already, core_tasks: existingTasks, request_id: requestId },
            { status: 200, requestId }
          );
        }

        const prefs = await store.getProactivePrefs({ ownerId });
        const cycle =
          existingCycle ||
          (await store.upsertDailyCycle({
            ownerId,
            kstDate,
            data: { status: "not_started" },
            nowIso
          }));
        const title = String(prevReview.next_day_handoff_note).trim().slice(0, 180);
        const savedTask = await store.saveDailyCoreTask({
          ownerId,
          cycleId: cycle.id,
          kstDate,
          task: {
            source_kind: "new_candidate",
            source_ref_id: handoffRefId,
            title,
            selection_reason: `어제(${prevReview.kst_date}) 저녁 리뷰에서 남긴 ‘내일 첫 행동’입니다.`,
            start_time_kst: prefs?.morning_time_kst || "06:30",
            estimated_minutes: 25,
            steps: [
              { text: "작업 자료·화면 열고 범위 확인하기", minutes: 5 },
              { text: `「${title.slice(0, 40)}」 집중 실행`, minutes: 15 },
              { text: "완료 상태 직접 체크하기", minutes: 5 }
            ],
            reduced_fallback: {
              title: `[10분 초경량] ${title.slice(0, 60)}`,
              estimated_minutes: 10,
              steps: [{ text: "10분만 열어서 첫 1단계만 가볍게 확인하기", minutes: 10 }],
              done_criteria: "10분 확인 또는 중단 지점 메모"
            },
            done_criteria: "어제 남긴 첫 행동 완료 확인",
            is_lite_mode: false,
            approval_status: "candidate",
            execution_status: "pending"
          },
          nowIso
        });
        const updatedList = [savedTask, ...existingTasks];
        return jsonResponse(
          { ok: true, decision: "import", reused: false, task: savedTask, core_tasks: updatedList, request_id: requestId },
          { status: 201, requestId }
        );
      }

      // 6b-8. Stage 2 S2-M1 Morning Start & Core Task Proposal: POST /api/daily/morning/start
      if (pathname === "/daily/morning/start" || pathname === "/api/daily/morning/start") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const body = parsed.ok ? parsed.data || {} : {};
        const nowIso = new Date(nowFn()).toISOString();
        const startedAtIso =
          body.started_at && Number.isFinite(Date.parse(String(body.started_at)))
            ? new Date(Date.parse(String(body.started_at))).toISOString()
            : nowIso;
        const rawDate = body.date ? String(body.date).trim() : "";
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const kstDate = rawDate || isoToKstDate(startedAtIso) || isoToKstDate(nowIso);
        const energyMode = ["normal", "low", "recovery"].includes(String(body.energy_mode || "").toLowerCase())
          ? String(body.energy_mode).toLowerCase()
          : "normal";
        const forceReplan = Boolean(body.force_replan);
        const useAi = body.use_ai !== false;
        const requestedProvider = String(body.provider ?? "openai_api").trim().toLowerCase();

        // Shared D1 atomic morning-start claim (works across separate Worker instances, zero duplicate AI calls)
        const claimToken = `mcl_${requestId}`;
        const staleBeforeIso = new Date(nowFn() - 90_000).toISOString();
        let existingCycle =
          typeof store.getDailyCycle === "function" ? await store.getDailyCycle({ ownerId, kstDate }) : null;
        let allowCloudForThisStart = useAi;

        if (!forceReplan) {
          if (typeof store.claimDailyCycleMorningStart === "function") {
            const claim = await store.claimDailyCycleMorningStart({
              ownerId,
              kstDate,
              claimToken,
              nowIso,
              staleBeforeIso
            });
            existingCycle = claim.cycle || existingCycle;

            if (claim.state === "already_started") {
              const existingTasks =
                typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
              return jsonResponse(
                {
                  ok: true,
                  reused: true,
                  kst_date: kstDate,
                  cycle: existingCycle,
                  core_tasks: existingTasks,
                  request_id: requestId
                },
                { status: 200, requestId }
              );
            }

            if (claim.state === "in_progress") {
              // Another Worker instance holds the atomic D1 claim -> wait briefly for completion (zero duplicate AI call)
              let latestCycle = existingCycle;
              for (let attempt = 0; attempt < 25; attempt += 1) {
                await new Promise((r) => setTimeout(r, 20));
                latestCycle = await store.getDailyCycle({ ownerId, kstDate });
                if (latestCycle && latestCycle.status === "started") break;
              }
              const latestTasks =
                typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
              return jsonResponse(
                {
                  ok: true,
                  reused: true,
                  in_progress: latestCycle?.status !== "started",
                  kst_date: kstDate,
                  cycle: latestCycle,
                  core_tasks: latestTasks,
                  request_id: requestId
                },
                { status: 200, requestId }
              );
            }

            if (claim.state === "uncertain_fallback") {
              // Previous paid AI call had uncertain outcome -> NEVER retry paid AI; complete with ₩0 deterministic plan
              allowCloudForThisStart = false;
            }
          } else if (existingCycle && existingCycle.status === "started") {
            const existingTasks =
              typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
            return jsonResponse(
              {
                ok: true,
                reused: true,
                kst_date: kstDate,
                cycle: existingCycle,
                core_tasks: existingTasks,
                request_id: requestId
              },
              { status: 200, requestId }
            );
          }
        }

        let aiDispatchedFlag = false;
        try {
          const prefs =
            typeof store.getProactivePrefs === "function"
              ? await store.getProactivePrefs({ ownerId })
              : { morning_time_kst: "06:30", evening_time_kst: "21:30" };

          let events = [];
          let eventsDegraded = false;
          try {
            events =
              typeof runtime.calendarTasks.listEventsByDate === "function"
                ? await runtime.calendarTasks.listEventsByDate(kstDate)
                : await runtime.calendarTasks.listTodayEvents();
          } catch {
            eventsDegraded = true;
          }

          let tasks = [];
          let tasksDegraded = false;
          try {
            tasks = await runtime.calendarTasks.listOpenTasks();
          } catch {
            tasksDegraded = true;
          }

          let memories = [];
          try {
            if (typeof memoryCore.listMemories === "function") {
              const listed = await memoryCore.listMemories({ limit: 300 });
              memories = safeFilterShareableMemories(listed?.items || []);
            }
          } catch {
            memories = [];
          }

          const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
          const recoveryTasks =
            typeof store.listRecoveryTasks === "function" ? await store.listRecoveryTasks({ ownerId }) : [];
          const recoverySessions =
            typeof store.listRecoverySessions === "function" ? await store.listRecoverySessions({ ownerId, limit: 10 }) : [];
          const prevReview =
            typeof store.getLatestDailyReviewBefore === "function"
              ? await store.getLatestDailyReviewBefore({ ownerId, beforeKstDate: kstDate })
              : null;

          const budget = computeRemainingScheduleBudget({
            startedAtIso,
            events,
            morningTimeKst: prefs.morning_time_kst || "06:30",
            eveningTimeKst: prefs.evening_time_kst || "21:30"
          });
          const freshness = buildDataFreshnessReport({
            eventsDegraded,
            tasksDegraded,
            goals,
            memories,
            recoverySessions,
            nowMs: nowFn()
          });
          if (existingCycle?.data_freshness?.handoff_skipped_ref) {
            freshness.handoff_skipped_ref = existingCycle.data_freshness.handoff_skipped_ref;
          }

          const fallbackTask = selectDeterministicCoreTask({
            budget,
            energyMode,
            tasks,
            goals,
            recoveryTasks
          });
          const candidatePool = buildCoreTaskCandidatePool({
            tasks,
            goals,
            recoveryTasks,
            previousHandoff:
              prevReview && freshness.handoff_skipped_ref !== `handoff:${prevReview.kst_date}` ? prevReview : null
          });

          let candidateTask = fallbackTask;
          let analysisMode = "deterministic_fallback";
          let motivationNote = buildDeterministicMorningMotivation({ budget, energyMode, coreTask: fallbackTask });
          let aiCallsDelta = 0;
          let cloudValidationCode = "DETERMINISTIC_DEFAULT";
          let finalClaimState = "completed";

          if (allowCloudForThisStart) {
            const promptPack = buildCloudMorningPrompt({
              kstDate,
              budget,
              freshness,
              energyMode,
              coreTask: fallbackTask,
              candidatePool,
              goals,
              memories
            });
            aiDispatchedFlag = true;
            if (!forceReplan && typeof store.updateDailyCycleClaimState === "function") {
              await store.updateDailyCycleClaimState({
                ownerId,
                kstDate,
                claimToken,
                state: "ai_dispatched",
                nowIso
              });
            }
            const cloudRes = await executeSharedM5CloudCall({
              runtime,
              env,
              ownerId,
              taskType: "core_task_selection",
              requestedProvider,
              prompt: promptPack.userPrompt,
              systemPrompt: promptPack.systemPrompt,
              kind: "morning_start",
              estimatedCostCents: 1
            });
            if (cloudRes.ok) {
              const validated = applyValidatedCloudMorningRecommendation({
                rawAiText: cloudRes.text,
                candidatePool,
                fallbackTask,
                budget,
                events,
                energyMode
              });
              candidateTask = validated.coreTask;
              motivationNote = validated.motivationNote;
              analysisMode = "cloud_ai";
              aiCallsDelta = 1;
              cloudValidationCode = validated.validationCode;
            } else if (cloudRes.uncertain) {
              finalClaimState = "uncertain";
              cloudValidationCode = "CLOUD_UNCERTAIN_FALLBACK";
            }
          } else if (!useAi) {
            finalClaimState = "completed";
          } else {
            finalClaimState = "uncertain";
            cloudValidationCode = "CLOUD_UNCERTAIN_FALLBACK";
          }

          freshness.morning_claim = {
            token: claimToken,
            state: finalClaimState,
            claimed_at: nowIso,
            updated_at: nowIso
          };

          const savedCycle = await store.upsertDailyCycle({
            ownerId,
            kstDate,
            data: {
              morning_started_at: startedAtIso,
              is_late_start: budget.is_late_start,
              energy_mode: energyMode,
              available_minutes: budget.available_minutes,
              conflicts: budget.conflicts,
              data_freshness: freshness,
              morning_analysis_mode: analysisMode,
              morning_ai_calls: Number(existingCycle?.morning_ai_calls || 0) + aiCallsDelta,
              morning_summary: `${budget.started_at_kst} 기점 · 남은 가용 ${budget.available_minutes}분 · 충돌 ${budget.conflicts.length}건`,
              motivation_note: motivationNote,
              status: "started"
            },
            nowIso
          });

          const existingTasks =
            typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
          let coreTasks = existingTasks;
          if (existingTasks.length === 0 || forceReplan) {
            const savedTask = await store.saveDailyCoreTask({
              ownerId,
              cycleId: savedCycle.id,
              kstDate,
              task: candidateTask,
              nowIso
            });
            coreTasks = [...existingTasks, savedTask];
          }

          return jsonResponse(
            {
              ok: true,
              reused: false,
              kst_date: kstDate,
              cycle: savedCycle,
              core_tasks: coreTasks,
              budget,
              freshness,
              cloud_validation_code: cloudValidationCode,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        } catch (err) {
          if (!forceReplan && typeof store.updateDailyCycleClaimState === "function") {
            await store.updateDailyCycleClaimState({
              ownerId,
              kstDate,
              claimToken,
              state: aiDispatchedFlag ? "uncertain" : "pre_call_failed",
              nowIso: new Date(nowFn()).toISOString()
            });
          }
          throw err;
        }
      }

      // 6b-9. Stage 2 S2-M1 Core Task Decision (approve / reduce / defer / reject): POST /api/daily/core-task/:id/decision
      const coreTaskDecisionMatch = pathname.match(/^\/(?:api\/)?daily\/core-task\/([^/]+)\/decision$/);
      if (coreTaskDecisionMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const taskId = coreTaskDecisionMatch[1];
        if (!SAFE_CORE_TASK_ID_REGEX.test(taskId)) {
          return jsonResponse({ ok: false, code: "INVALID_CORE_TASK_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const decision = String(parsed.data.decision ?? "").trim().toLowerCase();
        if (!["approve", "reduce", "defer", "reject"].includes(decision)) {
          return jsonResponse({ ok: false, code: "INVALID_DECISION", request_id: requestId }, { status: 400, requestId });
        }
        const editedTitle = parsed.data.title !== undefined ? String(parsed.data.title).trim() : undefined;
        const editedCriteria = parsed.data.done_criteria !== undefined ? String(parsed.data.done_criteria).trim() : undefined;
        if ((editedTitle && hasSecretContent(editedTitle)) || (editedCriteria && hasSecretContent(editedCriteria))) {
          return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        if ((editedTitle && hasFormulaInjection(editedTitle)) || (editedCriteria && hasFormulaInjection(editedCriteria))) {
          return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }

        const patch = {};
        if (editedTitle) patch.title = editedTitle;
        if (editedCriteria) patch.done_criteria = editedCriteria;
        if (parsed.data.start_time_kst !== undefined) {
          const stTime = String(parsed.data.start_time_kst).trim();
          if (stTime && !HHMM_REGEX.test(stTime)) {
            return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
          }
          patch.start_time_kst = stTime;
        }
        if (decision === "approve") {
          patch.approval_status = "approved";
          patch.execution_status = "in_progress";
        } else if (decision === "reduce") {
          patch.approval_status = "approved";
          patch.execution_status = "in_progress";
          patch.is_lite_mode = true;
          patch.estimated_minutes = 10;
          patch.steps = [{ text: "10분만 열어서 첫 1단계만 가볍게 확인하기", minutes: 10 }];
        } else if (decision === "defer") {
          patch.approval_status = "deferred";
          patch.execution_status = "deferred";
        } else {
          patch.approval_status = "rejected";
          patch.execution_status = "deferred";
        }

        const nowIso = new Date(nowFn()).toISOString();
        const updated = await store.updateDailyCoreTask({ taskId, ownerId, patch, nowIso });
        if (!updated.ok) {
          return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
        }
        return jsonResponse({ ok: true, code: updated.code, task: updated.task, request_id: requestId }, { status: 200, requestId });
      }

      // 6b-10. Stage 2 S2-M2 User-Confirmed Core Task Execution Status: POST /api/daily/core-task/:id/status
      const coreTaskStatusMatch = pathname.match(/^\/(?:api\/)?daily\/core-task\/([^/]+)\/status$/);
      if (coreTaskStatusMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const taskId = coreTaskStatusMatch[1];
        if (!SAFE_CORE_TASK_ID_REGEX.test(taskId)) {
          return jsonResponse({ ok: false, code: "INVALID_CORE_TASK_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        if (parsed.data.user_confirmed !== true) {
          return jsonResponse(
            { ok: false, code: "USER_CONFIRMATION_REQUIRED", message: "일정 경과나 추정만으로 자동 완료할 수 없습니다.", request_id: requestId },
            { status: 403, requestId }
          );
        }
        const execStatus = String(parsed.data.execution_status ?? "").trim().toLowerCase();
        if (!["pending", "in_progress", "completed", "paused", "deferred"].includes(execStatus)) {
          return jsonResponse({ ok: false, code: "INVALID_EXECUTION_STATUS", request_id: requestId }, { status: 400, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const updated = await store.updateDailyCoreTask({
          taskId,
          ownerId,
          patch: { execution_status: execStatus },
          nowIso
        });
        if (!updated.ok) {
          return jsonResponse({ ok: false, code: updated.code, request_id: requestId }, { status: updated.status, requestId });
        }
        return jsonResponse({ ok: true, code: updated.code, task: updated.task, auto_completed: false, request_id: requestId }, { status: 200, requestId });
      }

      // 6b-11. Stage 2 S2-M2 Adaptive Day Condition Update (Option A): POST /api/daily/condition
      if (pathname === "/daily/condition" || pathname === "/api/daily/condition") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const energyMode = String(parsed.data.energy_mode ?? "").trim().toLowerCase();
        if (!["normal", "low", "recovery"].includes(energyMode)) {
          return jsonResponse({ ok: false, code: "INVALID_ENERGY_MODE", request_id: requestId }, { status: 400, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const rawDate = parsed.data.date ? String(parsed.data.date).trim() : "";
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const kstDate = rawDate || isoToKstDate(nowIso);
        const cycle = await store.upsertDailyCycle({
          ownerId,
          kstDate,
          data: { energy_mode: energyMode },
          nowIso
        });
        const recentCycles =
          typeof store.listRecentDailyCycles === "function"
            ? await store.listRecentDailyCycles({ ownerId, limit: 3 })
            : [cycle];
        const coreTasks =
          typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
        const proposal = buildAdaptiveDayProposal({ energyMode, recentCycles, coreTasks });
        return jsonResponse(
          { ok: true, kst_date: kstDate, cycle, proposal, request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 6b-12. Stage 2 S2-M2 Goal Compass Non-Judgmental Drift Check: POST /api/daily/goal-check
      if (pathname === "/daily/goal-check" || pathname === "/api/daily/goal-check") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const currentActivity = String(parsed.data.current_activity ?? "").trim().slice(0, 300);
        if (!currentActivity) {
          return jsonResponse({ ok: false, code: "EMPTY_ACTIVITY", request_id: requestId }, { status: 400, requestId });
        }
        if (hasSecretContent(currentActivity)) {
          return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        if (hasFormulaInjection(currentActivity)) {
          return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
        const check = evaluateGoalCompassDrift({ currentActivity, activeGoals: goals });

        let savedIdeaMemo = null;
        if (parsed.data.save_as_idea === true && typeof store.saveMemo === "function") {
          const nowIso = new Date(nowFn()).toISOString();
          savedIdeaMemo = await store.saveMemo({
            ownerId,
            kind: "idea",
            content: currentActivity,
            tags: ["목표점검", "아이디어보관"],
            sourceChannel: "web",
            nowIso
          });
        }
        return jsonResponse(
          { ok: true, check, saved_idea_memo: savedIdeaMemo, request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 6b-13. Stage 2 S2-M3 Evening Review Read: GET /api/daily/evening
      if (pathname === "/daily/evening" || pathname === "/api/daily/evening") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawDate = url.searchParams.get("date");
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const kstDate = rawDate || isoToKstDate(new Date(nowFn()).toISOString());
        const coreTasks =
          typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
        let events = [];
        try {
          events =
            typeof runtime.calendarTasks.listEventsByDate === "function"
              ? await runtime.calendarTasks.listEventsByDate(kstDate)
              : await runtime.calendarTasks.listTodayEvents();
        } catch {
          events = [];
        }
        const comparison = buildEveningComparison({ coreTasks, events });
        const review =
          typeof store.getDailyReview === "function" ? await store.getDailyReview({ ownerId, kstDate }) : null;
        return jsonResponse(
          { ok: true, kst_date: kstDate, comparison, review, request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 6b-14. Stage 2 S2-M3 Evening Review Save / Skip / Goodnight: POST /api/daily/evening/review
      if (pathname === "/daily/evening/review" || pathname === "/api/daily/evening/review") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const body = parsed.ok ? parsed.data || {} : {};
        const nowIso = new Date(nowFn()).toISOString();
        const rawDate = body.date ? String(body.date).trim() : "";
        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const kstDate = rawDate || isoToKstDate(nowIso);
        const status = ["completed", "skipped", "snoozed"].includes(String(body.status || "").toLowerCase())
          ? String(body.status).toLowerCase()
          : "completed";

        const achievementsText = String(body.achievements_text ?? "").trim().slice(0, 800);
        const difficultiesText = String(body.difficulties_text ?? "").trim().slice(0, 800);
        const helpfulMethodsText = String(body.helpful_methods_text ?? "").trim().slice(0, 800);
        const incompleteReason = String(body.incomplete_reason ?? "").trim().slice(0, 400);
        const nextDayHandoffNote = String(body.next_day_handoff_note ?? "").trim().slice(0, 600);
        const saveIdeaText = String(body.save_idea_text ?? "").trim().slice(0, 400);
        const memoryCandidateText = String(body.memory_candidate_text ?? "").trim().slice(0, 400);

        const allTexts = [
          achievementsText,
          difficultiesText,
          helpfulMethodsText,
          incompleteReason,
          nextDayHandoffNote,
          saveIdeaText,
          memoryCandidateText
        ].join("\n");

        if (allTexts && hasSecretContent(allTexts)) {
          return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        if ((memoryCandidateText && hasFormulaInjection(memoryCandidateText)) || (saveIdeaText && hasFormulaInjection(saveIdeaText))) {
          return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }

        // Safety-first crisis override
        if (detectCrisisOrSafetyConcern(allTexts)) {
          const safetyRes = buildSafetyFirstResponse();
          return jsonResponse(
            { ok: true, kst_date: kstDate, ...safetyRes, request_id: requestId },
            { status: 200, requestId }
          );
        }

        const prefs =
          typeof store.getProactivePrefs === "function"
            ? await store.getProactivePrefs({ ownerId })
            : { dnd_start_kst: "22:30" };
        const coreTasks =
          typeof store.listDailyCoreTasks === "function" ? await store.listDailyCoreTasks({ ownerId, kstDate }) : [];
        const userConfirmedMap =
          body.user_confirmed_map && typeof body.user_confirmed_map === "object" ? body.user_confirmed_map : {};
        const comparison = buildEveningComparison({ coreTasks, events: [], userConfirmedMap });

        const linkedMemoIds = [];
        let savedIdeaMemo = null;
        if (saveIdeaText && typeof store.saveMemo === "function") {
          savedIdeaMemo = await store.saveMemo({
            ownerId,
            kind: "idea",
            content: saveIdeaText,
            tags: ["저녁리뷰", "아이디어"],
            sourceChannel: "web",
            nowIso
          });
          if (savedIdeaMemo?.id) linkedMemoIds.push(savedIdeaMemo.id);
        }

        const createdCandidateIds = [];
        let createdCandidate = null;
        if (memoryCandidateText && typeof memoryCore.createCandidate === "function") {
          const candRes = await memoryCore.createCandidate({
            category: "profile_preference",
            subject: "owner",
            attribute: "evening_reflection",
            value: memoryCandidateText,
            sensitivity_level: "personal",
            source_label: `evening_review:${kstDate}`,
            origin_type: "user_direct_statement",
            fact_type: "user_stated_fact"
          });
          if (candRes?.ok) {
            const cid = candRes.candidate?.candidate_id || candRes.candidate?.id || candRes.candidate_id || null;
            createdCandidate = { id: cid, status: "pending" };
            if (cid) createdCandidateIds.push(cid);
          }
        }

        let goodnightMode = "deterministic_fallback";
        let goodnightMessage = buildDeterministicGoodnightMessage({
          comparison,
          dndStartKst: prefs.dnd_start_kst || "22:30",
          skipped: status === "skipped"
        });

        const useAi = body.use_ai !== false && status === "completed";
        const requestedProvider = String(body.provider ?? "openai_api").trim().toLowerCase();
        if (useAi) {
          const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
          const promptPack = buildCloudGoodnightPrompt({
            kstDate,
            comparison,
            goals,
            achievementsText,
            difficultiesText
          });
          const cloudRes = await executeSharedM5CloudCall({
            runtime,
            env,
            ownerId,
            taskType: "evening_goodnight_message",
            requestedProvider,
            prompt: promptPack.userPrompt,
            systemPrompt: promptPack.systemPrompt,
            kind: "evening_goodnight",
            estimatedCostCents: 1
          });
          if (cloudRes.ok) {
            goodnightMode = "cloud_ai";
            goodnightMessage = cloudRes.text.slice(0, 800);
          }
        }

        const savedReview = await store.upsertDailyReview({
          ownerId,
          kstDate,
          data: {
            status,
            confirmed_outcomes: comparison.items,
            achievements_text: body.achievements_text !== undefined ? achievementsText : undefined,
            difficulties_text: body.difficulties_text !== undefined ? difficultiesText : undefined,
            helpful_methods_text: body.helpful_methods_text !== undefined ? helpfulMethodsText : undefined,
            incomplete_reason: body.incomplete_reason !== undefined ? incompleteReason : undefined,
            next_day_handoff_note: body.next_day_handoff_note !== undefined ? nextDayHandoffNote : undefined,
            linked_memo_ids: linkedMemoIds,
            created_candidate_ids: createdCandidateIds,
            goodnight_mode: goodnightMode,
            goodnight_message: goodnightMessage
          },
          nowIso
        });

        return jsonResponse(
          {
            ok: true,
            kst_date: kstDate,
            review: savedReview,
            comparison,
            saved_idea_memo: savedIdeaMemo,
            candidate: createdCandidate,
            auto_rolled_over: false,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 6c. Micro-Start Timer History (for lifestyle feedback): GET/POST /api/timer/history
      if (pathname === "/timer/history" || pathname === "/api/timer/history") {
        if (method === "GET") {
          const limit = Number(url.searchParams.get("limit") || 30);
          const listed =
            typeof store.listTimerSessions === "function"
              ? await store.listTimerSessions({ ownerId, limit })
              : { items: [], summary: { total_count: 0, completed_count: 0, incomplete_count: 0, completion_rate_pct: 0, top_abort_reasons: [] } };
          return jsonResponse({ ok: true, ...listed, request_id: requestId }, { status: 200, requestId });
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const outcome = String(parsed.data.outcome ?? "").trim().toLowerCase();
          if (outcome !== "completed" && outcome !== "incomplete") {
            return jsonResponse({ ok: false, code: "INVALID_TIMER_OUTCOME", request_id: requestId }, { status: 400, requestId });
          }
          const nowIso = new Date(nowFn()).toISOString();
          const saved = await store.recordTimerSession({
            ownerId,
            taskTitle: String(parsed.data.task_title ?? "5분 첫 행동").trim(),
            durationSec: Number(parsed.data.duration_sec ?? 300),
            outcome,
            abortReason: parsed.data.abort_reason ? String(parsed.data.abort_reason).trim() : null,
            energyMode: String(parsed.data.energy_mode ?? "normal").trim().toLowerCase(),
            nowIso
          });
          return jsonResponse({ ...saved, request_id: requestId }, { status: 201, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      if (pathname === "/schedule" || pathname === "/api/schedule") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawDate = url.searchParams.get("date");
        const rawStart = url.searchParams.get("start");
        const rawEnd = url.searchParams.get("end");
        const todayKst = new Date(nowFn() + 9 * 3600 * 1000).toISOString().slice(0, 10);

        if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        if ((rawStart && !DATE_KST_REGEX.test(rawStart)) || (rawEnd && !DATE_KST_REGEX.test(rawEnd))) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }

        const startDate = rawStart || rawDate || todayKst;
        const endDate = rawEnd || rawStart || rawDate || todayKst;
        const spanDays = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400_000);
        if (!Number.isFinite(spanDays) || spanDays < 0 || spanDays > 45) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_RANGE", request_id: requestId }, { status: 400, requestId });
        }

        try {
          let events;
          if (!rawDate && !rawStart && !rawEnd) {
            events = await runtime.calendarTasks.listTodayEvents();
          } else if (typeof runtime.calendarTasks.listEventsInRange === "function") {
            events = await runtime.calendarTasks.listEventsInRange(startDate, endDate);
          } else if (startDate === endDate && typeof runtime.calendarTasks.listEventsByDate === "function") {
            events = await runtime.calendarTasks.listEventsByDate(startDate);
          } else {
            events = await runtime.calendarTasks.listTodayEvents();
          }
          return jsonResponse(
            {
              ok: true,
              degraded: false,
              error_code: null,
              start_date: startDate,
              end_date: endDate,
              count: events.length,
              events,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        } catch (err) {
          return jsonResponse(
            {
              ok: true,
              degraded: true,
              error_code: err?.code || "GOOGLE_CALENDAR_UNAVAILABLE",
              start_date: startDate,
              end_date: endDate,
              count: 0,
              events: [],
              request_id: requestId
            },
            { status: 200, requestId }
          );
        }
      }

      if (pathname === "/tasks" || pathname === "/api/tasks") {
        if (method === "GET") {
          try {
            const tasks = await runtime.calendarTasks.listOpenTasks();
            return jsonResponse(
              { ok: true, degraded: false, count: tasks.length, tasks, request_id: requestId },
              { status: 200, requestId }
            );
          } catch (err) {
            return jsonResponse(
              {
                ok: true,
                degraded: true,
                error_code: err?.code || "GOOGLE_TASKS_READ_FAILED",
                count: 0,
                tasks: [],
                request_id: requestId
              },
              { status: 200, requestId }
            );
          }
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          if (parsed.data.approval_confirmed !== true) {
            return jsonResponse({ ok: false, code: "APPROVAL_REQUIRED", request_id: requestId }, { status: 403, requestId });
          }
          const title = String(parsed.data.title ?? "").trim().slice(0, 160);
          if (!title) {
            return jsonResponse({ ok: false, code: "EMPTY_TASK_TITLE", request_id: requestId }, { status: 400, requestId });
          }
          const dueDate = parsed.data.due_date ? String(parsed.data.due_date).trim() : "";
          if (dueDate && dueDate !== "today" && dueDate !== "unscheduled" && !DATE_KST_REGEX.test(dueDate)) {
            return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
          }
          const dueTime = parsed.data.due_time ? String(parsed.data.due_time).trim() : null;
          if (dueTime && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(dueTime)) {
            return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
          }
          const idempotencyKey =
            String(request.headers.get("idempotency-key") || parsed.data.idempotency_key || `web_task_${requestId}`).trim();
          const created = await runtime.calendarTasks.addApprovedTask({
            title,
            priority: parsed.data.priority === "high" ? "high" : "normal",
            dueDate: dueDate || (dueTime ? "today" : "unscheduled"),
            dueTime,
            notes: String(parsed.data.notes ?? "").trim().slice(0, 200),
            approvalId: `owner_web_${requestId}`,
            idempotencyKey
          });
          await safeAudit(store, {
            layer: "WORKER_API",
            requestId,
            action: "TASK_CREATE",
            decision: created.ok ? "ALLOW" : "DENY",
            code: created.code
          });
          return jsonResponse(
            { ...created, request_id: requestId },
            { status: created.ok ? (created.deduplicated ? 200 : 201) : 400, requestId }
          );
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      const taskActionMatch = pathname.match(/^\/(?:api\/)?tasks\/([^/]+)\/(complete|update)$/);
      if (taskActionMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const taskId = decodeURIComponent(taskActionMatch[1]);
        const verb = taskActionMatch[2];
        if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) {
          return jsonResponse({ ok: false, code: "INVALID_TASK_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        if (parsed.data.approval_confirmed !== true) {
          return jsonResponse({ ok: false, code: "APPROVAL_REQUIRED", request_id: requestId }, { status: 403, requestId });
        }
        if (verb === "update") {
          if (typeof runtime.calendarTasks.updateTask !== "function") {
            return jsonResponse({ ok: false, code: "TASK_UPDATE_UNSUPPORTED", request_id: requestId }, { status: 501, requestId });
          }
          const title = String(parsed.data.title ?? "").trim().slice(0, 160);
          if (!title) {
            return jsonResponse({ ok: false, code: "EMPTY_TASK_TITLE", request_id: requestId }, { status: 400, requestId });
          }
          const dueDate = parsed.data.due_date ? String(parsed.data.due_date).trim() : "";
          if (dueDate && dueDate !== "today" && dueDate !== "unscheduled" && !DATE_KST_REGEX.test(dueDate)) {
            return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
          }
          const dueTime = parsed.data.due_time ? String(parsed.data.due_time).trim() : null;
          if (dueTime && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(dueTime)) {
            return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
          }
          const updated = await runtime.calendarTasks.updateTask({
            taskId,
            title,
            dueDate: dueDate || (dueTime ? "today" : "unscheduled"),
            dueTime,
            notes: String(parsed.data.notes ?? "").trim().slice(0, 200),
            approvalId: `owner_web_${requestId}`
          });
          await safeAudit(store, {
            layer: "WORKER_API",
            requestId,
            action: "TASK_UPDATE",
            decision: updated.ok ? "ALLOW" : "DENY",
            code: updated.code
          });
          return jsonResponse({ ...updated, request_id: requestId }, { status: updated.ok ? 200 : 400, requestId });
        }

        if (typeof runtime.calendarTasks.completeTask !== "function") {
          return jsonResponse({ ok: false, code: "TASK_COMPLETE_UNSUPPORTED", request_id: requestId }, { status: 501, requestId });
        }
        const done = await runtime.calendarTasks.completeTask({
          taskId,
          approvalId: `owner_web_${requestId}`
        });
        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: "TASK_COMPLETE",
          decision: done.ok ? "ALLOW" : "DENY",
          code: done.code
        });
        return jsonResponse({ ...done, request_id: requestId }, { status: done.ok ? 200 : 400, requestId });
      }

      // 7. M2-02 Approval Cards: GET/POST /approvals, POST /approvals/:id/approve|reject
      if (pathname === "/approvals" || pathname === "/api/approvals") {
        if (method === "GET") {
          const statusFilter = url.searchParams.get("status") || null;
          const result = await core.listApprovalCards({ ownerId, status: statusFilter });
          return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const idempotencyKey = request.headers.get("idempotency-key") || parsed.data.idempotency_key || null;
          const card = await core.createApprovalCard({
            ownerId,
            actionType: String(parsed.data.action_type ?? "").trim(),
            payload: parsed.data.payload || {},
            idempotencyKey
          });
          return jsonResponse({ ...card, request_id: requestId }, { status: card.status, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      const approvalActionMatch = pathname.match(/^\/(?:api\/)?approvals\/([^/]+)\/(approve|reject|cancel)$/);
      if (approvalActionMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const approvalId = approvalActionMatch[1];
        const verb = approvalActionMatch[2];
        if (!SAFE_APPROVAL_ID_REGEX.test(approvalId)) {
          return jsonResponse({ ok: false, code: "INVALID_APPROVAL_ID", request_id: requestId }, { status: 400, requestId });
        }

        const res =
          verb === "approve"
            ? await core.approveCard({ ownerId, approvalId })
            : await core.rejectCard({ ownerId, approvalId });

        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: verb === "approve" ? "APPROVAL_APPROVE" : "APPROVAL_REJECT",
          decision: res.ok ? "ALLOW" : "DENY",
          code: res.code
        });
        return jsonResponse({ ...res, request_id: requestId }, { status: res.status || (res.ok ? 200 : 400), requestId });
      }

      // 8. M2-04 Notifications: GET/POST /notifications, dispatch, snooze, cancel
      if (pathname === "/notifications" || pathname === "/api/notifications") {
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

      if (pathname === "/notifications/telegram/test" || pathname === "/api/notifications/telegram/test") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const sent = await sendTelegramText(
          env,
          "🔔 [SONSEO OS] 텔레그램 실시간 알림 테스트 성공!\n예약 알림과 아침 일일 브리핑이 이 채팅으로 도착합니다."
        );
        return jsonResponse({ ...sent, request_id: requestId }, { status: sent.ok ? 200 : sent.status || 400, requestId });
      }

      if (pathname === "/notifications/telegram/briefing" || pathname === "/api/notifications/telegram/briefing") {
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

      if (pathname === "/notifications/dispatch" || pathname === "/api/notifications/dispatch") {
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

      const notifActionMatch = pathname.match(/^\/(?:api\/)?notifications\/([^/]+)\/(snooze|cancel|acknowledge)$/);
      if (notifActionMatch) {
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

      // 9. Deterministic Memos: GET/POST /memos or /api/memos
      if (pathname === "/memos" || pathname === "/api/memos") {
        if (method === "GET") {
          const query = url.searchParams.get("q") || "";
          const result = await core.searchMemos({ ownerId, query });
          return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const saved = await core.saveMemo({
            ownerId,
            content: parsed.data.content,
            kind: parsed.data.kind || "memo",
            tags: parsed.data.tags || [],
            sourceChannel: "web"
          });
          if (!saved.ok) {
            return jsonResponse({ ok: false, code: saved.code, request_id: requestId }, { status: 400, requestId });
          }
          return jsonResponse({ ok: true, memo: saved.memo, request_id: requestId }, { status: 201, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      // 10. Synthetic Memory Core Search (M2-05 + M2-07 P0 access-level enforcement & failure fallback)
      if (pathname === "/memory/search" || pathname === "/api/memory/search") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const query = url.searchParams.get("q") || "";
        const maxItems = Number(url.searchParams.get("maxItems") || 5);
        const sensCheck = validateSensitivityAndSurface(
          url.searchParams.get("maxSensitivity") ?? "personal",
          url.searchParams.get("surface") ?? "local_owner"
        );
        if (!sensCheck.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "MEMORY_SEARCH_ACCESS_LEVEL",
            decision: "DENY",
            code: sensCheck.code
          });
          return jsonResponse({ ok: false, code: sensCheck.code, request_id: requestId }, { status: sensCheck.status, requestId });
        }

        const result = await core.searchMemory({
          query,
          maxItems,
          maxSensitivity: sensCheck.maxSensitivity,
          targetSurface: sensCheck.surface
        });
        return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
      }

      // 10b. Owner Memory Browse by Category: GET /api/memory/list
      if (pathname === "/memory/list" || pathname === "/api/memory/list") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawCategory = String(url.searchParams.get("category") ?? "").trim().toLowerCase();
        if (rawCategory === "credentials") {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "MEMORY_LIST_CREDENTIALS_BLOCKED",
            decision: "DENY",
            code: "CREDENTIALS_HARD_BLOCKED"
          });
          return jsonResponse({ ok: false, code: "CREDENTIALS_HARD_BLOCKED", request_id: requestId }, { status: 403, requestId });
        }
        if (rawCategory && rawCategory !== "all" && !SHAREABLE_LIFE_CATEGORY_SET.has(rawCategory)) {
          return jsonResponse({ ok: false, code: "INVALID_CATEGORY", request_id: requestId }, { status: 400, requestId });
        }
        const query = url.searchParams.get("q") || "";
        const limitRaw = Number(url.searchParams.get("limit") || 200);
        const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, limitRaw), 500) : 200;
        try {
          if (typeof memoryCore.listMemories === "function") {
            const listed = await memoryCore.listMemories({
              category: rawCategory && rawCategory !== "all" ? rawCategory : null,
              query,
              limit
            });
            const safeItems = safeFilterShareableMemories(listed.items || []);
            return jsonResponse(
              {
                ok: true,
                categories: listed.categories || {},
                category_labels: MEMORY_CATEGORY_LABELS,
                total_count: listed.total_count ?? safeItems.length,
                count: safeItems.length,
                items: safeItems,
                degraded: false,
                request_id: requestId
              },
              { status: 200, requestId }
            );
          }
          const fallback = await core.searchMemory({
            query,
            maxItems: limit,
            maxSensitivity: "sensitive_personal",
            targetSurface: "local_owner"
          });
          const safeItems = safeFilterShareableMemories(
            fallback.verified_items || [],
            rawCategory && rawCategory !== "all" ? new Set([rawCategory]) : null
          );
          return jsonResponse(
            {
              ok: true,
              categories: {},
              category_labels: MEMORY_CATEGORY_LABELS,
              total_count: safeItems.length,
              count: safeItems.length,
              items: safeItems,
              degraded: Boolean(fallback.degraded),
              request_id: requestId
            },
            { status: 200, requestId }
          );
        } catch {
          return jsonResponse(
            {
              ok: false,
              code: "MEMORY_LIST_FALLBACK",
              categories: {},
              category_labels: MEMORY_CATEGORY_LABELS,
              total_count: 0,
              count: 0,
              items: [],
              degraded: true,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        }
      }

      // 10c. M3-08 Purpose-Based Memory Cross-Views (10 views, single-source, ₩0): GET /api/memory/views
      if (pathname === "/memory/views" || pathname === "/api/memory/views") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawView = String(url.searchParams.get("view") ?? "direction").trim().toLowerCase();
        if (!VALID_PURPOSE_VIEW_KEYS.has(rawView)) {
          return jsonResponse({ ok: false, code: "INVALID_MEMORY_VIEW", request_id: requestId }, { status: 400, requestId });
        }
        const query = url.searchParams.get("q") || "";
        let rawMemories = [];
        let openConflicts = [];
        let degraded = false;
        try {
          if (typeof memoryCore.listMemories === "function") {
            const listed = await memoryCore.listMemories({ limit: 500 });
            rawMemories = safeFilterShareableMemories(listed?.items || []);
          }
          if (typeof memoryCore.listConflicts === "function") {
            const cf = await memoryCore.listConflicts();
            openConflicts = Array.isArray(cf?.items) ? cf.items : Array.isArray(cf) ? cf : [];
          }
        } catch {
          degraded = true;
        }
        const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
        const memos =
          typeof store.searchMemos === "function"
            ? await store.searchMemos({ ownerId, query: "", limit: 100 })
            : [];
        const recoveryTasks =
          typeof store.listRecoveryTasks === "function" ? await store.listRecoveryTasks({ ownerId }) : [];
        const recoverySessions =
          typeof store.listRecoverySessions === "function" ? await store.listRecoverySessions({ ownerId, limit: 50 }) : [];
        const timerList =
          typeof store.listTimerSessions === "function" ? await store.listTimerSessions({ ownerId, limit: 20 }) : { items: [] };

        const projected = buildPurposeMemoryView({
          view: rawView,
          query,
          memories: rawMemories,
          goals,
          memos,
          recoveryTasks,
          recoverySessions,
          timerSessions: timerList?.items || [],
          conflicts: openConflicts
        });
        return jsonResponse({ ...projected, degraded, request_id: requestId }, { status: 200, requestId });
      }

      // 11. Synthetic Memory Core Candidate Create: GET/POST /memory/candidates
      if (pathname === "/memory/candidates" || pathname === "/api/memory/candidates") {
        if (method === "GET") {
          try {
            const candidates = await memoryCore.listCandidates({ status: "pending" });
            return jsonResponse(
              { ok: true, candidates: Array.isArray(candidates) ? candidates : [], degraded: false, request_id: requestId },
              { status: 200, requestId }
            );
          } catch {
            return jsonResponse(
              { ok: false, code: "MEMORY_CANDIDATE_LIST_FALLBACK", candidates: [], degraded: true, request_id: requestId },
              { status: 200, requestId }
            );
          }
        }
        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          const idempotencyKey =
            request.headers.get("idempotency-key") || parsed.data.idempotency_key || null;
          const created = await core.submitMemoryCandidate(parsed.data, { idempotencyKey });
          const status = created.ok ? (created.deduplicated ? 200 : 201) : 400;
          return jsonResponse({ ...created, request_id: requestId }, { status, requestId });
        }
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      // 11b. M3-04 & M3-05 Selective Memory Import: POST /api/memory/import
      if (pathname === "/memory/import" || pathname === "/api/memory/import") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const selectedItemIds = Array.isArray(parsed.data.selected_item_ids) ? parsed.data.selected_item_ids : null;
        const batch = parsed.data.batch || parsed.data;
        const res = await memoryCore.importSelectedBatch(batch, { selectedItemIds });
        return jsonResponse({ ...res, request_id: requestId }, { status: res.ok ? 200 : 400, requestId });
      }

      // 11c. M3-06 Candidate Review & Conflict Resolution: POST /api/memory/candidates/:id/review
      const candReviewMatch = pathname.match(/^\/(?:api\/)?memory\/candidates\/([^/]+)\/review$/);
      if (candReviewMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const candidateId = candReviewMatch[1];
        if (!SAFE_CANDIDATE_ID_REGEX.test(candidateId)) {
          return jsonResponse({ ok: false, code: "INVALID_CANDIDATE_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const res = await memoryCore.reviewCandidate({
          candidateId,
          decision: String(parsed.data.decision ?? "").trim(),
          conflictResolution: String(parsed.data.conflict_resolution ?? "auto").trim(),
          reason: String(parsed.data.reason ?? "").trim(),
          editedValue: parsed.data.edited_value !== undefined ? parsed.data.edited_value : null,
          editedCategory: parsed.data.edited_category !== undefined ? parsed.data.edited_category : null
        });
        return jsonResponse({ ...res, request_id: requestId }, { status: res.status || (res.ok ? 200 : 400), requestId });
      }

      // 11d. M3-06 List Open Conflicts: GET /api/memory/conflicts
      if (pathname === "/memory/conflicts" || pathname === "/api/memory/conflicts") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const statusFilter = url.searchParams.get("status") || "open";
        const conflicts = await memoryCore.listConflicts({ status: statusFilter });
        return jsonResponse({ ok: true, count: conflicts.length, conflicts, request_id: requestId }, { status: 200, requestId });
      }

      // 11e. M3-07 Approval-Gated Memory Correction & Revocation: POST /api/memory/:id/correct|revoke
      const memMutateMatch = pathname.match(/^\/(?:api\/)?memory\/([^/]+)\/(correct|revoke)$/);
      if (memMutateMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const memoryId = memMutateMatch[1];
        const verb = memMutateMatch[2];
        if (!SAFE_MEMORY_ID_REGEX.test(memoryId)) {
          return jsonResponse({ ok: false, code: "INVALID_MEMORY_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const res =
          verb === "correct"
            ? await memoryCore.correctMemory({
                memoryId,
                newValue: parsed.data.new_value,
                newCategory: parsed.data.new_category !== undefined ? parsed.data.new_category : null,
                expectedVersion: parsed.data.expected_version ?? null,
                reason: parsed.data.reason || "",
                approved: parsed.data.approval_confirmed === true,
                approvalId: parsed.data.approval_id || null
              })
            : await memoryCore.revokeMemory({
                memoryId,
                reason: parsed.data.reason || "",
                approved: parsed.data.approval_confirmed === true,
                approvalId: parsed.data.approval_id || null
              });
        return jsonResponse({ ...res, request_id: requestId }, { status: res.status || (res.ok ? 200 : 400), requestId });
      }

      // 11f. M5-01 ~ M5-05 Official AI App Context Sharing (owner-selected life categories or non_sensitive default; secrets/credentials always hard-blocked)
      if (pathname === "/m5/shared-profile" || pathname === "/api/m5/shared-profile") {
        if (method === "GET") {
          const hist =
            typeof store.getLatestSharedProfile === "function"
              ? await store.getLatestSharedProfile({ ownerId })
              : { latest: null, version_count: 0 };
          return jsonResponse({ ok: true, ...hist, request_id: requestId }, { status: 200, requestId });
        }
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        let bodyData = {};
        if (request.body) {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          bodyData = parsed.ok ? parsed.data || {} : {};
        }
        const catCheck = validateIncludeCategories(bodyData.include_categories);
        if (!catCheck.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "M5_SHARED_PROFILE_CATEGORY_DENY",
            decision: "DENY",
            code: catCheck.code
          });
          return jsonResponse({ ok: false, code: catCheck.code, request_id: requestId }, { status: catCheck.status, requestId });
        }

        const nowIso = new Date(nowFn()).toISOString();
        const prev =
          typeof store.getLatestSharedProfile === "function"
            ? await store.getLatestSharedProfile({ ownerId })
            : { version_count: 0 };
        const nextRev = Number(prev?.version_count || 0) + 1;

        let rawItems = [];
        let accessTier = "non_sensitive";
        let excludedTiers = ["personal", "sensitive_personal", "prohibited", "credentials", "pending", "revoked"];
        let includedCategories = ["project_dev"];

        if (catCheck.explicit) {
          accessTier = "owner_selected_categories";
          excludedTiers = ["credentials", "passwords_accounts_secrets", "prohibited", "pending", "revoked"];
          includedCategories = catCheck.categories;
          if (catCheck.categories.length > 0) {
            if (typeof memoryCore.listMemories === "function") {
              const listed = await memoryCore.listMemories({
                categories: catCheck.categories,
                excludeOpenConflicts: true,
                excludeStale: true,
                limit: 200
              });
              rawItems = Array.isArray(listed?.items) ? listed.items : [];
            } else {
              const memRes = await memoryCore.retrieveContext({
                query: "",
                maxSensitivity: "sensitive_personal",
                targetSurface: "local_owner",
                topK: 30
              });
              rawItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
            }
          }
        } else {
          const memRes = await memoryCore.retrieveContext({
            query: "",
            maxSensitivity: "non_sensitive",
            targetSurface: "external_ai",
            topK: 10
          });
          rawItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
        }

        const items = safeFilterShareableMemories(
          rawItems,
          catCheck.explicit ? new Set(catCheck.categories) : null
        );
        const activeGoals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId, status: "active" }) : [];
        const compactMemories = items.map((m) => ({
          memory_id: m.memory_id,
          category: m.category,
          category_label: MEMORY_CATEGORY_LABELS[m.category] || m.category,
          key: m.key,
          value: m.value,
          version: m.version
        }));
        const profile = {
          version: `sp_v${nextRev}_${nowIso.slice(0, 10).replace(/-/g, "")}`,
          generated_at: nowIso,
          approved_at: nowIso,
          access_tier: accessTier,
          included_categories: includedCategories,
          included_count: compactMemories.length,
          excluded_tiers: excludedTiers,
          auto_sync_supported: false,
          sync_policy:
            "공식 ChatGPT·Gemini 앱의 자체 메모리 직접 수정/자동 동기화는 미지원이며, 소유자가 선택한 카테고리의 승인 기억을 비밀번호·계좌번호·카드번호·API키 자동 차단 후 수동 전달합니다.",
          memories: compactMemories,
          memories_by_category: groupMemoriesByCategory(compactMemories),
          goals: activeGoals.slice(0, 3).map((g) => ({
            id: g.id,
            title: g.title,
            importance: g.importance
          }))
        };
        let savedRecord = null;
        if (typeof store.saveSharedProfile === "function") {
          savedRecord = await store.saveSharedProfile({
            ownerId,
            version: profile.version,
            accessTier: profile.access_tier,
            includedCount: profile.included_count,
            profile,
            approvedAt: nowIso,
            nowIso
          });
        }
        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: "M5_SHARED_PROFILE_GENERATE",
          decision: "ALLOW",
          code: "OK"
        });
        return jsonResponse(
          { ok: true, profile, record_id: savedRecord?.id || null, version_count: nextRev, request_id: requestId },
          { status: 200, requestId }
        );
      }

      if (pathname === "/m5/context-packages" || pathname === "/api/m5/context-packages") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const limit = Number(url.searchParams.get("limit") || 20);
        const items =
          typeof store.listContextPackages === "function"
            ? await store.listContextPackages({ ownerId, limit })
            : [];
        return jsonResponse({ ok: true, count: items.length, items, request_id: requestId }, { status: 200, requestId });
      }

      if (pathname === "/m5/context-package" || pathname === "/api/m5/context-package") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const targetApp = String(parsed.data.target_app || "chatgpt_app").trim().toLowerCase();
        if (targetApp !== "chatgpt_app" && targetApp !== "gemini_app") {
          return jsonResponse({ ok: false, code: "INVALID_TARGET_APP", request_id: requestId }, { status: 400, requestId });
        }
        const catCheck = validateIncludeCategories(parsed.data.include_categories);
        if (!catCheck.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "M5_CONTEXT_PACKAGE_CATEGORY_DENY",
            decision: "DENY",
            code: catCheck.code
          });
          return jsonResponse({ ok: false, code: catCheck.code, request_id: requestId }, { status: catCheck.status, requestId });
        }

        const taskTitle = String(parsed.data.task_title || "오늘의 작업 이어가기").trim().slice(0, 140);
        const includeGoals = parsed.data.include_goals !== false;
        const includeMemories = parsed.data.include_memories !== false;
        const approved = parsed.data.approved === true;

        let rawMemItems = [];
        let accessTier = "non_sensitive";
        let excludedFields = ["personal", "sensitive_personal", "prohibited", "credentials", "pending_candidates", "revoked_memories"];
        let includedCategories = ["project_dev"];

        if (catCheck.explicit) {
          accessTier = "owner_selected_categories";
          excludedFields = ["credentials", "passwords_accounts_secrets", "prohibited", "pending_candidates", "revoked_memories"];
          includedCategories = catCheck.categories;
          if (includeMemories && catCheck.categories.length > 0) {
            if (typeof memoryCore.listMemories === "function") {
              const listed = await memoryCore.listMemories({
                categories: catCheck.categories,
                excludeOpenConflicts: true,
                excludeStale: true,
                limit: 200
              });
              rawMemItems = Array.isArray(listed?.items) ? listed.items : [];
            } else {
              const memRes = await memoryCore.retrieveContext({
                query: taskTitle,
                maxSensitivity: "sensitive_personal",
                targetSurface: "local_owner",
                topK: 25
              });
              rawMemItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
            }
          }
        } else if (includeMemories) {
          const memRes = await memoryCore.retrieveContext({
            query: taskTitle,
            maxSensitivity: "non_sensitive",
            targetSurface: "external_ai",
            topK: 5
          });
          rawMemItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
        }

        const memItems = safeFilterShareableMemories(
          rawMemItems,
          catCheck.explicit ? new Set(catCheck.categories) : null
        ).slice(0, catCheck.explicit ? 40 : 5);

        const activeGoals =
          includeGoals && typeof store.listGoals === "function" ? await store.listGoals({ ownerId, status: "active" }) : [];

        const includedFields = [];
        const lines = [
          `[SONSEO OS · Context Package (${targetApp === "chatgpt_app" ? "ChatGPT 공식 앱" : "Gemini 공식 앱"})]`,
          `- 작업 주제: ${taskTitle}`,
          catCheck.explicit
            ? `- 포함 카테고리: ${includedCategories.map((c) => MEMORY_CATEGORY_LABELS[c] || c).join(", ") || "없음"} (비밀번호·계좌번호·카드번호·API키·미승인·철회 기억 자동 차단)`
            : `- 허용 접근 등급: non_sensitive 전용 (민감·개인·미승인·철회 기억 제외)`
        ];

        if (includeGoals && activeGoals.length > 0) {
          includedFields.push("active_goals");
          lines.push("", "[활성 목표]");
          for (const g of activeGoals.slice(0, 3)) {
            lines.push(`- ${g.title} (중요도: ${g.importance || "normal"})`);
          }
        } else {
          excludedFields.push("active_goals");
        }

        if (includeMemories && memItems.length > 0) {
          includedFields.push(catCheck.explicit ? "owner_selected_memories" : "non_sensitive_memories");
          lines.push("", catCheck.explicit ? "[카테고리별 승인 기억]" : "[승인된 비민감 기억]");
          const grouped = groupMemoriesByCategory(memItems);
          for (const cat of SHAREABLE_LIFE_CATEGORIES) {
            const catList = grouped[cat] || [];
            if (catList.length === 0) continue;
            lines.push(`### ${MEMORY_CATEGORY_LABELS[cat] || cat}`);
            for (const m of catList) {
              lines.push(`- ${m.value}`);
            }
          }
        } else {
          excludedFields.push(catCheck.explicit ? "owner_selected_memories" : "non_sensitive_memories");
        }

        lines.push("", "[요청]", "위 승인된 카테고리별 맥락을 참고해서 작업을 이어서 도와줘. 끝나면 핵심 결정 사항 2~3줄로 요약해 줘.");
        let copyText = lines.join("\n");
        if (copyText.length > MAX_M5_CONTEXT_PACKAGE_CHARS) {
          copyText = `${copyText.slice(0, MAX_M5_CONTEXT_PACKAGE_CHARS - 32)}\n... (최대 길이 제한으로 일부 생략됨)`;
        }

        let savedPkg = null;
        if (approved) {
          const nowIso = new Date(nowFn()).toISOString();
          if (typeof store.saveContextPackage === "function") {
            savedPkg = await store.saveContextPackage({
              ownerId,
              targetApp,
              taskTitle,
              accessTier,
              includedFields,
              excludedFields,
              charCount: copyText.length,
              status: "approved_ready",
              approvedAt: nowIso,
              nowIso
            });
          }
          await safeAudit(store, {
            layer: "WORKER_API",
            requestId,
            action: "M5_CONTEXT_PACKAGE_APPROVED",
            decision: "ALLOW",
            code: targetApp.toUpperCase()
          });
        }

        return jsonResponse(
          {
            ok: true,
            record_id: savedPkg?.id || null,
            status: approved ? "approved_ready" : "preview_only",
            target_app: targetApp,
            task_title: taskTitle,
            access_tier: accessTier,
            included_categories: includedCategories,
            included_fields: includedFields,
            excluded_fields: excludedFields,
            char_count: copyText.length,
            auto_sync_supported: false,
            copy_text: copyText,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      if (pathname === "/m5/feedback" || pathname === "/api/m5/feedback") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const sourceApp = String(parsed.data.source_app || "chatgpt_app").trim().toLowerCase();
        if (sourceApp !== "chatgpt_app" && sourceApp !== "gemini_app") {
          return jsonResponse({ ok: false, code: "INVALID_SOURCE_APP", request_id: requestId }, { status: 400, requestId });
        }
        const summary = String(parsed.data.summary || "").trim();
        if (!summary) {
          return jsonResponse({ ok: false, code: "EMPTY_FEEDBACK_SUMMARY", request_id: requestId }, { status: 400, requestId });
        }
        const created = await core.submitMemoryCandidate({
          category: String(parsed.data.category || "project_dev").trim(),
          subject: "self",
          attribute: String(parsed.data.attribute || `${sourceApp}_handoff`).trim().slice(0, 40),
          value: summary,
          sensitivity_level: "non_sensitive",
          source_label: `M5:${sourceApp}`
        });
        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: "M5_FEEDBACK_TO_CANDIDATE",
          decision: created.ok ? "ALLOW" : "DENY",
          code: created.code || "OK"
        });
        return jsonResponse(
          { ...created, auto_sync_supported: false, request_id: requestId },
          { status: created.ok ? 201 : 400, requestId }
        );
      }

      // 11g. M6-04 Operational Backup Export / Integrity Verify
      if (pathname === "/backup/export" || pathname === "/api/backup/export") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const data =
          typeof store.exportOwnerBackup === "function"
            ? await store.exportOwnerBackup({ ownerId })
            : { goals: [], memos: [], recovery_tasks: [], timer_sessions: [], shared_profiles: [], context_packages: [] };
        const checksum = await sha256Hex(JSON.stringify(data));
        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: "M6_BACKUP_EXPORT",
          decision: "ALLOW",
          code: "OK"
        });
        return jsonResponse(
          {
            ok: true,
            schema_version: "sonseo-os-backup-v1",
            exported_at: nowIso,
            storage: store.backend,
            checksum_sha256: checksum,
            counts: {
              goals: data.goals.length,
              memos: data.memos.length,
              recovery_tasks: data.recovery_tasks.length,
              timer_sessions: data.timer_sessions.length,
              shared_profiles: data.shared_profiles.length,
              context_packages: data.context_packages.length
            },
            data,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      if (pathname === "/backup/verify" || pathname === "/api/backup/verify") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const expected = String(parsed.data.checksum_sha256 || "").trim().toLowerCase();
        const payloadData = parsed.data.data;
        if (!expected || !payloadData || typeof payloadData !== "object" || Array.isArray(payloadData)) {
          return jsonResponse({ ok: false, code: "INVALID_BACKUP_SNAPSHOT", request_id: requestId }, { status: 400, requestId });
        }
        const computed = await sha256Hex(JSON.stringify(payloadData));
        if (computed !== expected) {
          return jsonResponse({ ok: false, code: "BACKUP_CHECKSUM_MISMATCH", request_id: requestId }, { status: 400, requestId });
        }
        return jsonResponse(
          { ok: true, code: "BACKUP_INTEGRITY_VERIFIED", checksum_sha256: computed, request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 12. Usage Snapshot & M4-08 P0 Live-Data Readiness Check (no secrets/IDs exposed)
      if (pathname === "/m4/readiness" || pathname === "/api/m4/readiness") {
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
              live_telegram_configured:
                isConfiguredValue(env.TELEGRAM_BOT_TOKEN) && isConfiguredValue(env.TELEGRAM_OWNER_CHAT_ID),
              gemini_paid_configured:
                isConfiguredValue(env.GEMINI_PAID_API_KEY) &&
                String(env.GEMINI_PAID_BILLING_CONFIRMED ?? "false").trim().toLowerCase() === "true",
              ai_daily_limit: Number(env.AI_DAILY_LIMIT ?? 100)
            },
            request_id: requestId
          },
          { status: 200, requestId, corsHeaders }
        );
      }

      if (pathname === "/usage" || pathname === "/api/usage") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        return jsonResponse(
          { ok: true, usage: usageLimiter.snapshot(nowFn()), request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 13. Explicit External Send Policy Check & Controlled Bridge Endpoint: POST /api/ai/external
      if (pathname === "/api/ai/external") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }

        // M2-07 P0: Reject any request attempting to send personal/sensitive_personal memory externally
        if (parsed.data.max_sensitivity !== undefined) {
          const extSensCheck = validateSensitivityAndSurface(parsed.data.max_sensitivity, "external_ai");
          if (!extSensCheck.ok) {
            await safeAudit(store, {
              layer: "WORKER_SECURITY",
              requestId,
              action: "EXTERNAL_AI_SENSITIVITY_GATE",
              decision: "DENY",
              code: extSensCheck.code
            });
            return jsonResponse(
              { ok: false, code: extSensCheck.code, model_called: false, request_id: requestId },
              { status: extSensCheck.status, requestId }
            );
          }
        }

        const provider = String(parsed.data.provider ?? "siwc_bridge").trim().toLowerCase();
        const policy = evaluateExternalSendPolicy(env, { provider });
        if (!policy.allowed) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "EXTERNAL_AI_SEND",
            decision: "DENY",
            code: policy.code
          });
          return jsonResponse(
            { ok: false, code: policy.code, message: policy.message, model_called: false, request_id: requestId },
            { status: policy.status, requestId }
          );
        }

        const rawExtPrompt = String(parsed.data.prompt ?? "");
        if (hasSecretContent(rawExtPrompt)) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "EXTERNAL_AI_SECRET_BLOCKED",
            decision: "DENY",
            code: "SECRET_CONTENT_BLOCKED"
          });
          return jsonResponse(
            { ok: false, code: "SECRET_CONTENT_BLOCKED", model_called: false, request_id: requestId },
            { status: 400, requestId }
          );
        }

        const aiRes = await aiRouter.generate({
          provider,
          prompt: rawExtPrompt,
          kind: "external_controlled"
        });
        await persistLatestUsageEvent(store, usageLimiter);
        await safeAudit(store, {
          layer: "WORKER_API",
          requestId,
          action: "EXTERNAL_AI_SEND",
          decision: aiRes.ok ? "ALLOW" : "DENY",
          code: aiRes.code
        });
        return jsonResponse(
          {
            ok: aiRes.ok,
            code: aiRes.code,
            provider: aiRes.provider,
            model_called: aiRes.modelCalled,
            text: aiRes.text,
            request_id: requestId
          },
          { status: aiRes.ok ? 200 : 429, requestId }
        );
      }

      // =========================================================================
      // Stage 2 S2-M4: Proactive Event Control & Call/Email Candidate Extraction
      // =========================================================================

      // S2-M4-01 & S2-M4-02: GET/POST /api/proactive/events
      if (pathname === "/proactive/events" || pathname === "/api/proactive/events") {
        const nowIso = new Date(nowFn()).toISOString();
        const kstDate = isoToKstDate(nowIso);
        const prefs = await store.getProactivePrefs({ ownerId });
        const chPrefs = prefs?.channel_prefs && typeof prefs.channel_prefs === "object" ? prefs.channel_prefs : {};
        const mergedPrefs = {
          ...prefs,
          enabled_channels: Array.isArray(chPrefs.enabled_channels) ? chPrefs.enabled_channels : ["web"],
          muted_types: Array.isArray(chPrefs.muted_types) ? chPrefs.muted_types : [],
          paused_until_kst_date: chPrefs.paused_until_kst_date || null
        };

        if (method === "GET") {
          const rawDateFilter = url.searchParams.get("date");
          if (rawDateFilter && !DATE_KST_REGEX.test(rawDateFilter)) {
            return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
          }
          const dateFilter = rawDateFilter || kstDate;
          const events = await store.listProactiveEvents({ ownerId, kstDate: dateFilter });
          const sentNonEssential = events.filter((e) => e.decision === "allow" && !e.is_essential).length;
          return jsonResponse(
            {
              ok: true,
              kst_date: dateFilter,
              budget_used: sentNonEssential,
              budget_cap: Number(prefs?.max_non_essential_per_day ?? 2),
              events,
              request_id: requestId
            },
            { status: 200, requestId }
          );
        }

        if (method === "POST") {
          const parsed = await readSafeJsonBody(request);
          if (!parsed.ok) {
            return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
          }
          // P0 [M-02]: Always use authoritative server clock (never trust client-supplied now_iso)
          const evalNowIso = nowIso;
          const evalKstDate = kstDate;
          const todayEvents = await store.listProactiveEvents({ ownerId, kstDate: evalKstDate });
          const sentNonEssential = todayEvents.filter((e) => e.decision === "allow" && !e.is_essential).length;
          const existingDedupKeys = todayEvents.map((e) => e.dedup_key);

          const evaluation = evaluateProactiveEvent({
            event: parsed.data,
            prefs: mergedPrefs,
            sentTodayCount: sentNonEssential,
            existingDedupKeys,
            nowIso: evalNowIso
          });

          if (evaluation.decision === "blocked_secret" || evaluation.decision === "blocked_formula") {
            await safeAudit(store, {
              layer: "WORKER_SECURITY",
              requestId,
              action: "PROACTIVE_EVENT_BLOCKED",
              decision: "DENY",
              code: evaluation.reason_code
            });
            return jsonResponse({ ok: false, evaluation, request_id: requestId }, { status: 400, requestId });
          }

          if (evaluation.decision === "reject") {
            return jsonResponse({ ok: false, evaluation, request_id: requestId }, { status: 400, requestId });
          }

          let saved = null;
          if (evaluation.decision === "allow") {
            saved = await store.saveProactiveEvent({
              ownerId,
              event: {
                kst_date: evalKstDate,
                event_type: parsed.data.event_type || "general_nudge",
                channel: parsed.data.channel || "web",
                dedup_key: evaluation.dedup_key,
                is_essential: Boolean(parsed.data.is_essential),
                decision: evaluation.decision,
                reason_code: evaluation.reason_code,
                title: parsed.data.title,
                summary: parsed.data.summary || ""
              },
              nowIso: evalNowIso
            });
          }

          return jsonResponse(
            {
              ok: true,
              evaluation,
              event: saved,
              request_id: requestId
            },
            { status: evaluation.decision === "allow" ? 201 : 200, requestId }
          );
        }

        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
      }

      // S2-M4-02: POST /api/proactive/events/:id/action (snooze | dismiss | feedback)
      const pevActionMatch = pathname.match(/^\/(?:api\/)?proactive\/events\/([^/]+)\/action$/);
      if (pevActionMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        if (!/^pev_[A-Za-z0-9_-]{3,80}$/.test(pevActionMatch[1])) {
          return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_EVENT_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const action = String(parsed.data.action || "").trim();
        if (!["snooze", "dismiss", "feedback"].includes(action)) {
          return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_ACTION", request_id: requestId }, { status: 400, requestId });
        }
        const res = await store.updateProactiveEventAction({
          eventId: pevActionMatch[1],
          ownerId,
          action,
          snoozedUntil: parsed.data.snoozed_until || null,
          feedback: parsed.data.feedback || null,
          nowIso: new Date(nowFn()).toISOString()
        });
        return jsonResponse({ ...res, request_id: requestId }, { status: res.status, requestId });
      }

      // S2-M4-03: POST /api/proactive/extract/call (P0: source_access_approved required, zero external AI)
      if (pathname === "/proactive/extract/call" || pathname === "/api/proactive/extract/call") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const kstDate = isoToKstDate(nowIso);
        const extracted = extractCallTranscriptCandidates({
          transcript: parsed.data.transcript,
          callMeta: parsed.data.call_meta || {},
          sourceAccessApproved: parsed.data.source_access_approved === true,
          kstDate
        });
        if (!extracted.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "CALL_EXTRACT_BLOCKED",
            decision: "DENY",
            code: extracted.code
          });
          const status = extracted.code === "SOURCE_ACCESS_NOT_APPROVED" ? 403 : 400;
          return jsonResponse({ ...extracted, request_id: requestId }, { status, requestId });
        }

        const savedCandidates = [];
        for (const c of extracted.candidates) {
          const saved = await store.saveProactiveCandidate({ ownerId, candidate: c, nowIso });
          savedCandidates.push(saved);
        }
        return jsonResponse(
          {
            ok: true,
            code: extracted.code,
            external_ai_sent: false,
            auto_mutated: false,
            raw_transcript_stored: false,
            candidates: savedCandidates,
            request_id: requestId
          },
          { status: 201, requestId }
        );
      }

      // S2-M4-04: POST /api/proactive/extract/email (P0: email scope opt-in + source_access_approved, zero external AI)
      if (pathname === "/proactive/extract/email" || pathname === "/api/proactive/extract/email") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const kstDate = isoToKstDate(nowIso);
        const prefs = await store.getProactivePrefs({ ownerId });
        const emailEnabled = Boolean(prefs?.channel_prefs?.email_extraction_enabled);

        const extracted = extractEmailCandidates({
          email: parsed.data.email || {},
          emailExtractionEnabled: emailEnabled,
          sourceAccessApproved: parsed.data.source_access_approved === true,
          kstDate
        });
        if (!extracted.ok) {
          await safeAudit(store, {
            layer: "WORKER_SECURITY",
            requestId,
            action: "EMAIL_EXTRACT_BLOCKED",
            decision: "DENY",
            code: extracted.code
          });
          const status = extracted.code === "SECRET_OR_SENSITIVE_EMAIL_BLOCKED" ? 400 : 403;
          return jsonResponse({ ...extracted, request_id: requestId }, { status, requestId });
        }

        const savedCandidates = [];
        for (const c of extracted.candidates) {
          const saved = await store.saveProactiveCandidate({ ownerId, candidate: c, nowIso });
          savedCandidates.push(saved);
        }
        return jsonResponse(
          {
            ok: true,
            code: extracted.code,
            external_ai_sent: false,
            auto_mutated: false,
            raw_email_stored: false,
            candidates: savedCandidates,
            request_id: requestId
          },
          { status: 201, requestId }
        );
      }

      // Feature C: GET /api/proactive/delivery-status (sanitized scheduled delivery diagnostics, zero personal body text)
      if (pathname === "/proactive/delivery-status" || pathname === "/api/proactive/delivery-status") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const prefs = await store.getProactivePrefs({ ownerId });
        const recentEvents = await store.listProactiveEvents({ ownerId });
        const plan = computeScheduledProactivePlan({
          prefs,
          recentEvents,
          nowMs: nowFn()
        });
        return jsonResponse(
          {
            ok: true,
            kst_date: plan.kst_date,
            now_kst_hhmm: plan.now_kst_hhmm,
            delivery_status: plan.delivery_status,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // Item 1 & Feature C: POST /api/proactive/schedule-slot/action (snooze or dismiss today's scheduled morning/evening slot)
      if (pathname === "/proactive/schedule-slot/action" || pathname === "/api/proactive/schedule-slot/action") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const slot = String(parsed.data.slot || "").trim().toLowerCase();
        if (slot !== "morning" && slot !== "evening") {
          return jsonResponse({ ok: false, code: "INVALID_SCHEDULE_SLOT", request_id: requestId }, { status: 400, requestId });
        }
        const action = String(parsed.data.action || "").trim().toLowerCase();
        if (action !== "snooze" && action !== "dismiss") {
          return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_ACTION", request_id: requestId }, { status: 400, requestId });
        }
        const nowMs = nowFn();
        const nowIso = new Date(nowMs).toISOString();
        const kstDate = isoToKstDate(nowIso);
        const dedupKey = `${kstDate}:scheduled_${slot}`;
        const eventType = `scheduled_${slot}`;
        const title = slot === "morning" ? "정시 아침 시작 안내" : "정시 저녁 마무리 안내";

        let snoozedUntilIso = null;
        if (action === "snooze") {
          if (parsed.data.snoozed_until && Number.isFinite(Date.parse(String(parsed.data.snoozed_until)))) {
            snoozedUntilIso = new Date(Date.parse(String(parsed.data.snoozed_until))).toISOString();
          } else {
            const mins = Math.min(360, Math.max(5, Math.floor(Number(parsed.data.snooze_minutes || 30))));
            snoozedUntilIso = new Date(nowMs + mins * 60_000).toISOString();
          }
        }

        const saved = await store.upsertProactiveEventByDedup({
          ownerId,
          event: {
            kst_date: kstDate,
            event_type: eventType,
            channel: "web",
            dedup_key: dedupKey,
            is_essential: false,
            decision: action === "snooze" ? "user_snoozed" : "user_dismissed",
            reason_code: action === "snooze" ? "USER_SNOOZED" : "USER_DISMISSED",
            title,
            summary: "",
            status: action === "snooze" ? "snoozed" : "dismissed",
            snoozed_until: snoozedUntilIso
          },
          nowIso
        });
        return jsonResponse(
          {
            ok: true,
            slot,
            action,
            event: saved,
            label_ko: mapProactiveReasonToKorean({
              decision: saved.decision,
              reasonCode: saved.reason_code,
              status: saved.status
            }),
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // S2-M4-03/04: GET /api/proactive/candidates
      if (pathname === "/proactive/candidates" || pathname === "/api/proactive/candidates") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const statusFilter = url.searchParams.get("status") || null;
        const rawCandidates = await store.listProactiveCandidates({ ownerId, reviewStatus: statusFilter });
        const candidates = rawCandidates.map((c) => ({
          ...c,
          date_needs_confirmation: Boolean(String(c.source_ref_id || "").includes("#confirm_date"))
        }));
        return jsonResponse({ ok: true, candidates, request_id: requestId }, { status: 200, requestId });
      }

      // S2-M4-03/04 & Feature B: POST /api/proactive/candidates/:id/review (inline edit + approve -> 1-time approval card)
      const pcndReviewMatch = pathname.match(/^\/(?:api\/)?proactive\/candidates\/([^/]+)\/review$/);
      if (pcndReviewMatch) {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        if (!/^pcnd_[A-Za-z0-9_-]{3,80}$/.test(pcndReviewMatch[1])) {
          return jsonResponse({ ok: false, code: "INVALID_PROACTIVE_CANDIDATE_ID", request_id: requestId }, { status: 400, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const decision = String(parsed.data.decision || "").trim();
        if (!["approve", "reject"].includes(decision)) {
          return jsonResponse({ ok: false, code: "INVALID_REVIEW_DECISION", request_id: requestId }, { status: 400, requestId });
        }
        const nowMs = nowFn();
        const nowIso = new Date(nowMs).toISOString();
        const kstDate = isoToKstDate(nowIso);
        const target = await store.getProactiveCandidate({ candidateId: pcndReviewMatch[1], ownerId });
        if (!target) {
          return jsonResponse({ ok: false, code: "PROACTIVE_CANDIDATE_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
        }
        if (target.review_status !== "pending") {
          return jsonResponse({ ok: false, code: "PROACTIVE_CANDIDATE_ALREADY_REVIEWED", request_id: requestId }, { status: 409, requestId });
        }

        const editedTitle =
          parsed.data.title !== undefined ? String(parsed.data.title || "").trim() : String(target.title || "").trim();
        if (!editedTitle) {
          return jsonResponse({ ok: false, code: "EMPTY_CANDIDATE_TITLE", request_id: requestId }, { status: 400, requestId });
        }
        if (hasSecretContent(editedTitle)) {
          return jsonResponse({ ok: false, code: "SECRET_CONTENT_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }
        if (hasFormulaInjection(editedTitle)) {
          return jsonResponse({ ok: false, code: "FORMULA_INJECTION_BLOCKED", request_id: requestId }, { status: 400, requestId });
        }

        const rawEditedDate =
          parsed.data.due_date_kst !== undefined
            ? String(parsed.data.due_date_kst || "").trim()
            : String(target.due_date_kst || "").trim();
        if (rawEditedDate && !DATE_KST_REGEX.test(rawEditedDate)) {
          return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const finalDate = rawEditedDate || null;

        const rawEditedTime =
          parsed.data.due_time_kst !== undefined
            ? String(parsed.data.due_time_kst || "").trim()
            : String(target.due_time_kst || "").trim();
        if (rawEditedTime && !HHMM_REGEX.test(rawEditedTime)) {
          return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
        }
        const finalTime = rawEditedTime || null;

        const finalType =
          parsed.data.candidate_type && ["schedule_candidate", "task_candidate"].includes(parsed.data.candidate_type)
            ? parsed.data.candidate_type
            : target.candidate_type;
        const cleanedRefId = target.source_ref_id ? String(target.source_ref_id).replace(/#confirm_date$/i, "") : null;

        let approvalCard = null;
        if (decision === "approve") {
          const actionType = finalType === "schedule_candidate" ? "calendar_create" : "task_create";
          const startHhmm = finalTime || "15:00";
          const endHhmm = minutesToHhmm(Math.min(23 * 60 + 59, hhmmToMinutes(startHhmm, 900) + 60));
          const payload =
            actionType === "calendar_create"
              ? {
                  summary: editedTitle,
                  title: editedTitle,
                  dateKst: finalDate || kstDate,
                  start: startHhmm,
                  end: endHhmm,
                  category: "general",
                  source_kind: target.source_kind,
                  source_ref_id: cleanedRefId
                }
              : {
                  title: editedTitle,
                  dueDate: finalDate || "unscheduled",
                  dueTime: finalTime,
                  notes: `상담 검토함 승인 (${target.source_kind})`,
                  source_kind: target.source_kind,
                  source_ref_id: cleanedRefId
                };

          const apprRes = await core.createApprovalCard({
            ownerId,
            actionType,
            payload,
            idempotencyKey: `pcnd_appr_${target.id}`
          });
          approvalCard = apprRes?.approval || null;
        }

        const res = await store.reviewProactiveCandidate({
          candidateId: target.id,
          ownerId,
          reviewStatus: decision === "approve" ? "approved" : "rejected",
          approvedApprovalId: approvalCard?.id || null,
          patch: {
            title: editedTitle,
            due_date_kst: finalDate,
            due_time_kst: finalTime,
            candidate_type: finalType,
            source_ref_id: cleanedRefId
          },
          nowIso
        });
        return jsonResponse(
          {
            ...res,
            approval: approvalCard,
            auto_mutated: false,
            request_id: requestId
          },
          { status: res.status, requestId }
        );
      }

      // =========================================================================
      // Stage 2 S2-M5: Deterministic AI Router Policy, Combined Budget & Local Guard
      // =========================================================================

      // S2-M5-01 & S2-M5-02: POST /api/ai/route-preview (shares exact M5 policy with live calls; zero budget deduction)
      if (pathname === "/ai/route-preview" || pathname === "/api/ai/route-preview") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const payloadText = String(parsed.data.payload_text || "");
        const evalRes = await evaluateSharedM5Policy({
          runtime,
          env,
          ownerId,
          taskType: parsed.data.task_type,
          requestedProvider: parsed.data.requested_provider || "auto",
          payloadText,
          sensitivity: parsed.data.sensitivity || "non_sensitive",
          containsPii: Boolean(parsed.data.contains_pii),
          explicitCloudConsent: parsed.data.explicit_cloud_consent === true,
          localNode: parsed.data.local_node || { enabled: false, online: false },
          estimatedCostCents: parsed.data.estimated_cost_cents ?? 1,
          simulateUnknownBudget: parsed.data.simulate_unknown_budget === true,
          overrideKillSwitch: parsed.data.kill_switch === true,
          overrideExternalSend: parsed.data.external_send_enabled,
          overrideCloudConfigured: parsed.data.cloud_provider_configured === true
        });

        const inputHash = (await sha256Hex(payloadText || String(parsed.data.task_type || ""))).slice(0, 12);
        const logEntry = buildMinimalRouterLog({
          decision: { ...evalRes.decision, estimated_cost_cents: 0 },
          inputHash12: inputHash,
          nowIso: evalRes.nowIso
        });
        await store.recordAiRouterLog({ ownerId, kstMonth: evalRes.kstMonth, logEntry });

        return jsonResponse(
          {
            ok: true,
            decision: evalRes.decision,
            pre_dispatch_verification: evalRes.preDispatch,
            minimal_log: logEntry,
            budget: {
              cap_cents: evalRes.capCents,
              spent_cents: evalRes.spentCents,
              remaining_cents: evalRes.remainingBudgetCents
            },
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // S2-M5-02 & S2-M5-03: GET /api/ai/router/status
      if (pathname === "/ai/router/status" || pathname === "/api/ai/router/status") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const kstMonth = isoToKstDate(nowIso).slice(0, 7);
        const capCents = computeEffectiveMonthlyCapCents(Number(env.AI_MONTHLY_BUDGET_USD || 2) * 100);
        const summary = await store.getAiRouterMonthlySummary({ ownerId, kstMonth, limit: 20 });
        const limiterSnap =
          typeof usageLimiter?.getSnapshot === "function" ? usageLimiter.getSnapshot() : null;
        const limiterMonthCents = Math.round(Number(limiterSnap?.months?.[kstMonth]?.estimatedCostUsd || 0) * 100);
        const combinedSpentCents = Math.max(Number(summary.spent_cents || 0), limiterMonthCents);
        return jsonResponse(
          {
            ok: true,
            kst_month: kstMonth,
            cap_cents: capCents,
            spent_cents: combinedSpentCents,
            remaining_cents: Math.max(0, capCents - combinedSpentCents),
            by_provider: summary.by_provider,
            local_ai_policy: {
              core_reasoning_substitution_allowed: false,
              loopback_only_required: true,
              external_egress_allowed: false,
              direct_mutation_allowed: false
            },
            recent_logs: summary.recent_logs,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // S2-OPT-01: GET /api/daily/patterns?period=weekly|monthly (read-only approved-data pattern summary)
      if (pathname === "/daily/patterns" || pathname === "/api/daily/patterns") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const rawPeriod = String(url.searchParams.get("period") || "weekly").trim().toLowerCase();
        if (rawPeriod !== "weekly" && rawPeriod !== "monthly") {
          return jsonResponse({ ok: false, code: "INVALID_PATTERN_PERIOD", request_id: requestId }, { status: 400, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const limit = rawPeriod === "monthly" ? 30 : 7;
        const [cycles, reviews, goals] = await Promise.all([
          typeof store.listRecentDailyCycles === "function" ? store.listRecentDailyCycles({ ownerId, limit }) : [],
          typeof store.listRecentDailyReviews === "function" ? store.listRecentDailyReviews({ ownerId, limit }) : [],
          typeof store.listGoals === "function" ? store.listGoals({ ownerId }) : []
        ]);
        let approvedMemories = [];
        try {
          const mc = await getMemoryCore(env);
          if (typeof mc?.listMemories === "function") {
            const mRes = await mc.listMemories({ category: "all", maxItems: 50 });
            approvedMemories = Array.isArray(mRes?.items) ? mRes.items : [];
          }
        } catch {
          approvedMemories = [];
        }
        const pattern = buildLongTermPatternSummary({
          period: rawPeriod,
          cycles,
          reviews,
          goals,
          approvedMemories,
          nowIso
        });
        return jsonResponse({ ok: true, pattern, request_id: requestId }, { status: 200, requestId });
      }

      // S2-OPT-02: POST /api/ai/local-batch (optional PC local AI batch assistant, loopback-only, ₩0 fallback)
      if (pathname === "/ai/local-batch" || pathname === "/api/ai/local-batch") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
        }
        const nowIso = new Date(nowFn()).toISOString();
        const kstMonth = isoToKstDate(nowIso).slice(0, 7);
        const batchResult = await runLocalAiBatchAssistant({
          jobs: parsed.data.jobs,
          localNode: parsed.data.local_node || { enabled: false, online: false },
          localExecutor: typeof deps.localBatchExecutor === "function" ? deps.localBatchExecutor : null,
          nowIso
        });
        if (!batchResult.ok) {
          return jsonResponse({ ...batchResult, request_id: requestId }, { status: 400, requestId });
        }
        const inputHash = (await sha256Hex(`local_batch:${batchResult.summary.total}:${nowIso}`)).slice(0, 12);
        const logEntry = buildMinimalRouterLog({
          decision: {
            route: batchResult.summary.local_executed > 0 ? "local_ai_helper" : "deterministic_code",
            provider: batchResult.summary.local_executed > 0 ? "local_pc_node" : "none",
            task_type: "local_batch_helper",
            reason_code: batchResult.local_node_status,
            estimated_cost_cents: 0
          },
          inputHash12: inputHash,
          nowIso
        });
        await store.recordAiRouterLog({ ownerId, kstMonth, logEntry });
        return jsonResponse({ ...batchResult, minimal_log: logEntry, request_id: requestId }, { status: 200, requestId });
      }

      return jsonResponse({ ok: false, code: "NOT_FOUND", request_id: requestId }, { status: 404, requestId });
    } catch {
      // Never leak stack traces, env values, or raw SQL errors to clients.
      await safeAudit(store, {
        layer: "WORKER_FAIL_CLOSED",
        requestId,
        action: `${method} ${pathname}`,
        decision: "DENY",
        code: "INTERNAL_FAIL_CLOSED"
      });
      return jsonResponse(
        {
          ok: false,
          code: "INTERNAL_FAIL_CLOSED",
          message: "Unexpected error handled safely.",
          request_id: requestId
        },
        { status: 500, requestId }
      );
    }
  }

  return { fetch, scheduled, getMemoryCore, store: fallbackStore };
}
