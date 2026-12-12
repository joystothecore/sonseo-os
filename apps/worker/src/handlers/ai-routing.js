import { buildMinimalRouterLog, computeEffectiveMonthlyCapCents, isoToKstDate } from "@sonseo/core";
import { sha256Hex } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleRoutePreview({ method, requestId, request, evaluateSharedM5Policy, runtime, env, ownerId, store }) {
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

export async function handleRouterStatus({ method, requestId, nowFn, env, store, ownerId, usageLimiter }) {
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
