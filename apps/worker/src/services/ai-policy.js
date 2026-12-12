import { computeEffectiveMonthlyCapCents, isoToKstDate, reverifyBeforeDispatch, routeAiTask } from "@sonseo/core";
import { evaluateExternalSendPolicy, isConfiguredValue } from "../security.js";

export function createAiPolicyService({ nowFn, deps }) {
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

  return { evaluateSharedM5Policy };
}
