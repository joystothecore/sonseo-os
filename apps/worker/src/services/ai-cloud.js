import { buildMinimalRouterLog } from "@sonseo/core";
import { sha256Hex } from "@sonseo/google-bridge";

export function createAiCloudService({ evaluateSharedM5Policy, persistLatestUsageEvent }) {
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

  return { executeSharedM5CloudCall };
}
