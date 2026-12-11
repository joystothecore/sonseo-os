/**
 * SONSEO OS — Stage 2 S2-M5 Deterministic AI Router, Combined Budget Guard & Local AI Boundary
 * Zero-dependency, pure ESM core.
 *
 * S2-M5 Invariants:
 * 1. Exact 6-step deterministic inspection:
 *    task_type -> ai_needed -> sensitivity_and_permission -> quality_tier -> availability -> budget
 * 2. Pre-dispatch permission & budget re-verification right before payload leaves
 * 3. Sensitive personal data NEVER auto-escalates to cloud AI
 * 4. Free Gemini PII permanently blocked
 * 5. Local AI (optional PC helper) NEVER substitutes for core reasoning, Core Task selection,
 *    goal/condition synthesis, personalized motivation/goodnight messages, or recovery dialogue
 * 6. Combined multi-provider pre-flight budget reservation (existing $2 hard cap takes precedence over ₩5,000)
 * 7. Minimal structured logging: zero raw user text, zero tokens, zero secrets
 */

import { hasProactiveFormula, hasProactiveSecret } from "./proactive-engine.js";

export const DETERMINISTIC_ONLY_TASKS = new Set([
  "fact_lookup",
  "time_calculation",
  "conflict_detection",
  "notification_dispatch",
  "data_storage",
  "budget_check"
]);

export const LOCAL_HELPER_ELIGIBLE_TASKS = new Set([
  "simple_classification",
  "simple_extraction",
  "simple_summary",
  "call_mail_local_preprocess",
  "daily_log_cleanup"
]);

export const CLOUD_REASONING_ONLY_TASKS = new Set([
  "core_task_selection",
  "goal_condition_synthesis",
  "personalized_message",
  "evening_goodnight_message",
  "recovery_dialogue",
  "complex_reasoning"
]);

export const ALLOWED_SENSITIVITIES = new Set([
  "public",
  "non_sensitive",
  "personal",
  "sensitive_personal",
  "prohibited"
]);

export const ALLOWED_CLOUD_PROVIDERS = new Set([
  "auto",
  "openai",
  "openai_api",
  "gemini_paid",
  "gemini_paid_api"
]);

function normalizeSensitivity(value) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeProvider(value) {
  return String(value ?? "auto").trim().toLowerCase();
}

function isFreeGeminiProvider(normProvider) {
  return normProvider === "gemini_free" || /gemini.*free/i.test(normProvider);
}

// Existing $2.00/mo hard cap (200 cents) takes precedence over Stage 2 ₩5,000 ceiling (~350 cents)
export const DEFAULT_MONTHLY_BUDGET_CAP_CENTS = 200;
export const STAGE2_MAX_MONTHLY_CEILING_CENTS = 350;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function computeEffectiveMonthlyCapCents(configuredCapCents = DEFAULT_MONTHLY_BUDGET_CAP_CENTS) {
  const num = Number(configuredCapCents);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(Math.floor(num), DEFAULT_MONTHLY_BUDGET_CAP_CENTS, STAGE2_MAX_MONTHLY_CEILING_CENTS);
}

/**
 * S2-M5-03: Validate optional local AI helper node configuration.
 * Must bind strictly to private loopback, read-only, zero external egress, zero direct mutation.
 */
export function validateLocalNodeConfig(config = {}) {
  if (!config || !config.enabled) {
    return { valid: false, reason_code: "LOCAL_NODE_DISABLED" };
  }
  if (config.online === false) {
    return { valid: false, reason_code: "LOCAL_NODE_OFFLINE" };
  }
  if (config.allow_external_egress === true) {
    return { valid: false, reason_code: "LOCAL_NODE_EGRESS_FORBIDDEN" };
  }
  if (config.allow_direct_mutation === true) {
    return { valid: false, reason_code: "LOCAL_NODE_MUTATION_FORBIDDEN" };
  }

  let parsed;
  try {
    parsed = new URL(String(config.endpoint_url || ""));
  } catch {
    return { valid: false, reason_code: "LOCAL_NODE_INVALID_URL" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, reason_code: "LOCAL_NODE_INVALID_PROTOCOL" };
  }
  const host = String(parsed.hostname || "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    return { valid: false, reason_code: "LOCAL_NODE_NON_LOOPBACK_FORBIDDEN" };
  }

  return { valid: true, reason_code: "LOCAL_NODE_VERIFIED_PRIVATE" };
}

/**
 * S2-M5-01: Deterministic 6-step AI routing policy.
 */
export function routeAiTask({
  taskType = "fact_lookup",
  sensitivity = "non_sensitive",
  containsPii = false,
  payloadText = "",
  explicitCloudConsent = false,
  requestedProvider = "auto",
  killSwitch = false,
  externalSendEnabled = false,
  cloudProviderConfigured = false,
  cloudProviderName = "openai",
  localNode = { enabled: false, online: false },
  remainingBudgetCents = null,
  estimatedCostCents = 1
} = {}) {
  const trace = [];
  const task = String(taskType || "").trim();

  // Step 1: task_type classification
  const isDet = DETERMINISTIC_ONLY_TASKS.has(task);
  const isLocalEligible = LOCAL_HELPER_ELIGIBLE_TASKS.has(task);
  const isCloudReasoning = CLOUD_REASONING_ONLY_TASKS.has(task);
  trace.push({
    step: "1_task_type",
    task_type: task,
    category: isDet ? "deterministic_only" : isLocalEligible ? "local_helper_eligible" : isCloudReasoning ? "cloud_reasoning_only" : "unknown"
  });

  if (!isDet && !isLocalEligible && !isCloudReasoning) {
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: "UNKNOWN_TASK_FAIL_CLOSED",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: false,
      decision_trace: trace
    };
  }

  // Step 2: ai_needed
  trace.push({ step: "2_ai_needed", ai_needed: !isDet });
  if (isDet) {
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: "DETERMINISTIC_TASK_ZERO_COST",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: false,
      decision_trace: trace
    };
  }

  // Step 3: sensitivity_and_permission (strict normalization + allowlist fail-closed)
  const normSens = normalizeSensitivity(sensitivity);
  const normRequestedProvider = normalizeProvider(requestedProvider);
  const hasSecret = hasProactiveSecret(payloadText);

  if (!ALLOWED_SENSITIVITIES.has(normSens)) {
    trace.push({
      step: "3_sensitivity_and_permission",
      sensitivity: normSens || "empty",
      has_secret: hasSecret,
      explicit_cloud_consent: Boolean(explicitCloudConsent)
    });
    return {
      route: "blocked",
      provider: "none",
      task_type: task,
      reason_code: "UNKNOWN_SENSITIVITY_FAIL_CLOSED",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: true,
      decision_trace: trace
    };
  }

  const isProhibited = normSens === "prohibited" || hasSecret;
  const isFreeGeminiPii = isFreeGeminiProvider(normRequestedProvider) && (containsPii || normSens !== "public");
  const isSensitivePersonal = normSens === "sensitive_personal";

  trace.push({
    step: "3_sensitivity_and_permission",
    sensitivity: normSens,
    has_secret: hasSecret,
    explicit_cloud_consent: Boolean(explicitCloudConsent)
  });

  if (isProhibited) {
    return {
      route: "blocked",
      provider: "none",
      task_type: task,
      reason_code: hasSecret ? "SECRET_CONTENT_BLOCKED" : "PROHIBITED_CATEGORY_BLOCKED",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: true,
      decision_trace: trace
    };
  }

  if (isFreeGeminiPii) {
    return {
      route: "blocked",
      provider: "none",
      task_type: task,
      reason_code: "FREE_GEMINI_PII_PERMANENTLY_BLOCKED",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: true,
      decision_trace: trace
    };
  }

  // Step 4: quality_tier (Local AI NEVER substitutes for cloud reasoning / Core Task / recovery)
  const localAllowed = isLocalEligible;
  trace.push({
    step: "4_quality_tier",
    local_ai_allowed: localAllowed,
    requires_cloud_reasoning: isCloudReasoning
  });

  // Sensitive personal data NEVER auto-escalates to cloud AI
  if (isSensitivePersonal && explicitCloudConsent !== true) {
    if (localAllowed) {
      const localCheck = validateLocalNodeConfig(localNode);
      trace.push({ step: "5_availability", local_node: localCheck.reason_code });
      if (localCheck.valid && !killSwitch) {
        return {
          route: "local_ai_helper",
          provider: "local_pc_node",
          task_type: task,
          reason_code: "LOCAL_HELPER_PRIVACY_PRESERVED",
          estimated_cost_cents: 0,
          local_ai_allowed: true,
          cloud_auto_escalation_blocked: true,
          decision_trace: trace
        };
      }
    }
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: "SENSITIVE_PERSONAL_CLOUD_BLOCKED",
      estimated_cost_cents: 0,
      local_ai_allowed: localAllowed,
      cloud_auto_escalation_blocked: true,
      decision_trace: trace
    };
  }

  // Step 5: availability
  if (killSwitch) {
    trace.push({ step: "5_availability", kill_switch: true });
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: "KILL_SWITCH_ACTIVE",
      estimated_cost_cents: 0,
      local_ai_allowed: localAllowed,
      cloud_auto_escalation_blocked: false,
      decision_trace: trace
    };
  }

  // If task is local-helper eligible, prefer private local node (₩0); if offline, fall back to deterministic (never waste cloud budget on simple tasks unless explicitly requested)
  if (isLocalEligible) {
    const localCheck = validateLocalNodeConfig(localNode);
    trace.push({ step: "5_availability", local_node: localCheck.reason_code });
    if (localCheck.valid) {
      return {
        route: "local_ai_helper",
        provider: "local_pc_node",
        task_type: task,
        reason_code: "LOCAL_HELPER_SELECTED",
        estimated_cost_cents: 0,
        local_ai_allowed: true,
        cloud_auto_escalation_blocked: false,
        decision_trace: trace
      };
    }
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: `LOCAL_FALLBACK_${localCheck.reason_code}`,
      estimated_cost_cents: 0,
      local_ai_allowed: true,
      cloud_auto_escalation_blocked: false,
      decision_trace: trace
    };
  }

  // Cloud reasoning path (Core Task / Goal Synthesis / Personalized Message / Recovery Dialogue)
  const cloudAvailable = Boolean(externalSendEnabled) && Boolean(cloudProviderConfigured);
  trace.push({
    step: "5_availability",
    cloud_available: cloudAvailable,
    local_substitution_forbidden: true
  });
  if (!cloudAvailable) {
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: "CLOUD_UNAVAILABLE_DETERMINISTIC_FALLBACK",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: false,
      decision_trace: trace
    };
  }

  // Step 6: budget (fail-closed when remaining budget is unknown or insufficient)
  const rem = remainingBudgetCents === null || remainingBudgetCents === undefined ? NaN : Number(remainingBudgetCents);
  const est = Math.max(0, Number(estimatedCostCents || 0));
  const budgetOk = Number.isFinite(rem) && rem >= est && rem > 0;
  trace.push({
    step: "6_budget",
    remaining_budget_known: Number.isFinite(rem),
    budget_ok: budgetOk,
    estimated_cost_cents: est
  });

  if (!budgetOk) {
    return {
      route: "deterministic_code",
      provider: "none",
      task_type: task,
      reason_code: Number.isFinite(rem) ? "BUDGET_EXHAUSTED" : "BUDGET_UNKNOWN_FAIL_CLOSED",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: false,
      decision_trace: trace
    };
  }

  if (!ALLOWED_CLOUD_PROVIDERS.has(normRequestedProvider)) {
    return {
      route: "blocked",
      provider: "none",
      task_type: task,
      reason_code: "UNSUPPORTED_CLOUD_PROVIDER_BLOCKED",
      estimated_cost_cents: 0,
      local_ai_allowed: false,
      cloud_auto_escalation_blocked: true,
      decision_trace: trace
    };
  }

  const provider = normRequestedProvider !== "auto" ? normRequestedProvider : normalizeProvider(cloudProviderName || "openai");

  return {
    route: "cloud_ai",
    provider,
    task_type: task,
    reason_code: "CLOUD_APPROVED",
    estimated_cost_cents: est,
    local_ai_allowed: false,
    cloud_auto_escalation_blocked: false,
    decision_trace: trace
  };
}

/**
 * S2-M5-01: Mandatory permission & budget re-verification right before dispatching payload.
 */
export function reverifyBeforeDispatch({
  decision,
  payloadText = "",
  sensitivity = "non_sensitive",
  containsPii = false,
  explicitCloudConsent = false,
  killSwitch = false,
  remainingBudgetCents = null
} = {}) {
  if (!decision || decision.route === "blocked") {
    return { ok: false, reason_code: "DECISION_BLOCKED", fallback: "deterministic_code" };
  }
  if (decision.route === "deterministic_code") {
    return { ok: true, reason_code: "DETERMINISTIC_NO_EGRESS" };
  }
  if (killSwitch) {
    return { ok: false, reason_code: "KILL_SWITCH_RECHECK_BLOCKED", fallback: "deterministic_code" };
  }
  if (hasProactiveSecret(payloadText)) {
    return { ok: false, reason_code: "SECRET_DETECTED_PRE_DISPATCH", fallback: "blocked" };
  }
  const normSens = normalizeSensitivity(sensitivity);
  if (!ALLOWED_SENSITIVITIES.has(normSens)) {
    return { ok: false, reason_code: "UNKNOWN_SENSITIVITY_PRE_DISPATCH", fallback: "blocked" };
  }
  if (decision.route === "cloud_ai") {
    const normProv = normalizeProvider(decision.provider);
    if (isFreeGeminiProvider(normProv) && (containsPii || normSens !== "public")) {
      return { ok: false, reason_code: "FREE_GEMINI_PII_PRE_DISPATCH_BLOCKED", fallback: "blocked" };
    }
    if (!ALLOWED_CLOUD_PROVIDERS.has(normProv) || normProv === "auto") {
      return { ok: false, reason_code: "UNSUPPORTED_PROVIDER_PRE_DISPATCH", fallback: "blocked" };
    }
    if (normSens === "prohibited" || (normSens === "sensitive_personal" && explicitCloudConsent !== true)) {
      return { ok: false, reason_code: "PERMISSION_REVOKED_PRE_DISPATCH", fallback: "deterministic_code" };
    }
    const rem = remainingBudgetCents === null || remainingBudgetCents === undefined ? NaN : Number(remainingBudgetCents);
    if (!Number.isFinite(rem) || rem < Number(decision.estimated_cost_cents || 0)) {
      return { ok: false, reason_code: "BUDGET_RECHECK_FAILED", fallback: "deterministic_code" };
    }
  }
  if (decision.route === "local_ai_helper" && !LOCAL_HELPER_ELIGIBLE_TASKS.has(decision.task_type)) {
    return { ok: false, reason_code: "LOCAL_CORE_SUBSTITUTION_FORBIDDEN", fallback: "deterministic_code" };
  }
  return { ok: true, reason_code: "PRE_DISPATCH_VERIFIED" };
}

/**
 * S2-M5-02: Combined multi-provider pre-flight budget ledger (atomic synchronous check-and-reserve).
 */
export function createCombinedBudgetLedger({ capCents = DEFAULT_MONTHLY_BUDGET_CAP_CENTS } = {}) {
  const effectiveCap = computeEffectiveMonthlyCapCents(capCents);
  let spentCents = 0;
  const reservations = new Map();
  const byProvider = new Map();

  return {
    getEffectiveCapCents() {
      return effectiveCap;
    },
    getRemainingCents() {
      return Math.max(0, effectiveCap - spentCents);
    },
    reserve({ provider = "openai", costCents = 1, requestId }) {
      const reqId = String(requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      if (reservations.has(reqId)) {
        return { ok: true, reused: true, remaining_cents: Math.max(0, effectiveCap - spentCents), request_id: reqId };
      }
      const cost = Number(costCents);
      if (!Number.isFinite(cost) || cost <= 0) {
        return { ok: false, code: "INVALID_COST", remaining_cents: Math.max(0, effectiveCap - spentCents) };
      }
      if (spentCents + cost > effectiveCap) {
        return {
          ok: false,
          code: "COMBINED_BUDGET_EXCEEDED",
          remaining_cents: Math.max(0, effectiveCap - spentCents),
          cap_cents: effectiveCap
        };
      }
      spentCents += cost;
      reservations.set(reqId, { provider, costCents: cost, refunded: false });
      byProvider.set(provider, (byProvider.get(provider) || 0) + cost);
      return {
        ok: true,
        reused: false,
        request_id: reqId,
        spent_cents: spentCents,
        remaining_cents: Math.max(0, effectiveCap - spentCents),
        cap_cents: effectiveCap
      };
    },
    refund(requestId) {
      const rec = reservations.get(requestId);
      if (!rec || rec.refunded) return { ok: false };
      rec.refunded = true;
      spentCents = Math.max(0, spentCents - rec.costCents);
      byProvider.set(rec.provider, Math.max(0, (byProvider.get(rec.provider) || 0) - rec.costCents));
      return { ok: true, remaining_cents: Math.max(0, effectiveCap - spentCents) };
    },
    snapshot() {
      return {
        cap_cents: effectiveCap,
        spent_cents: spentCents,
        remaining_cents: Math.max(0, effectiveCap - spentCents),
        by_provider: Object.fromEntries(byProvider.entries())
      };
    }
  };
}

/**
 * S2-M5-02: Minimal structured router log — NEVER stores raw user text, tokens, or secret keys.
 */
export function buildMinimalRouterLog({ decision, inputHash12 = "000000000000", nowIso = new Date().toISOString() }) {
  return {
    ts: nowIso,
    route: decision?.route || "deterministic_code",
    provider: decision?.provider || "none",
    task_type: decision?.task_type || "unknown",
    reason_code: decision?.reason_code || "UNKNOWN",
    estimated_cost_cents: Number(decision?.estimated_cost_cents || 0),
    input_hash: String(inputHash12 || "").slice(0, 12),
    local_ai_substituted_core: false,
    cloud_auto_escalated_sensitive: false
  };
}

/**
 * S2-M5-03: Strict output validation for optional local AI helper node.
 * Rejects malformed output, secret leakage, formula injection, or disallowed task types.
 */
export function validateLocalHelperOutput({ taskType, rawOutput }) {
  if (!LOCAL_HELPER_ELIGIBLE_TASKS.has(String(taskType || ""))) {
    return { ok: false, code: "LOCAL_TASK_FORBIDDEN", fallback: "deterministic_code" };
  }
  let parsed = rawOutput;
  if (typeof rawOutput === "string") {
    try {
      parsed = JSON.parse(rawOutput);
    } catch {
      return { ok: false, code: "LOCAL_OUTPUT_MALFORMED_JSON", fallback: "deterministic_code" };
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "LOCAL_OUTPUT_INVALID_SCHEMA", fallback: "deterministic_code" };
  }
  const serialized = JSON.stringify(parsed);
  if (hasProactiveSecret(serialized)) {
    return { ok: false, code: "LOCAL_OUTPUT_SECRET_BLOCKED", fallback: "deterministic_code" };
  }
  const label = parsed.label !== undefined ? String(parsed.label) : "";
  const summary = parsed.summary !== undefined ? String(parsed.summary) : "";
  if (hasProactiveFormula(label) || hasProactiveFormula(summary)) {
    return { ok: false, code: "LOCAL_OUTPUT_FORMULA_BLOCKED", fallback: "deterministic_code" };
  }
  return {
    ok: true,
    code: "LOCAL_OUTPUT_VALID",
    result: {
      label: label.slice(0, 60),
      summary: summary.slice(0, 240),
      items: Array.isArray(parsed.items) ? parsed.items.slice(0, 5) : [],
      read_only_candidate: true,
      auto_mutated: false
    }
  };
}
