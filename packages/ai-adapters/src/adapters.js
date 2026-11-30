/**
 * SONSEO OS — Pluggable AI Adapters & Router (M1-02 / BL-102)
 *
 * Tier 1: `deterministic` (₩0, zero network, always available)
 * Tier 2-A: `local_ollama` (₩0, strict loopback-only URL enforcement)
 * Tier 2-B: `siwc_bridge` / `openai_api` (external; fail-closed unless EXTERNAL_SEND_ENABLED=true
 *           and within KST daily + monthly USD hard caps; zero auto-retry)
 * Permanent Policy Block: `gemini_free_api` / `gemini_free` is ALWAYS blocked for personal data.
 */

import { createUsageLimiter } from "./usage-limiter.js";

export const PERMANENTLY_BLOCKED_PROVIDERS = new Set([
  "gemini_free",
  "gemini_free_api",
  "google_gemini_free"
]);

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const SAFE_MODEL_REGEX = /^[A-Za-z0-9._:/-]{1,120}$/;
const MAX_OUTPUT_CHARS = 4000;

function sanitizeOutputText(text) {
  return String(text ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .trim()
    .slice(0, MAX_OUTPUT_CHARS);
}

export function isLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.search || parsed.hash) return false;
    if (parsed.pathname !== "/" && parsed.pathname !== "") return false;
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function createDeterministicAdapter() {
  return {
    name: "deterministic",
    model: "deterministic-v1",
    isExternal: false,
    consumesQuota: false,
    estimatedCostUsd: 0,
    async generate({ prompt, contextSummary = "" }) {
      const cleanPrompt = String(prompt ?? "").trim();
      const text = contextSummary
        ? `[결정적 응답 · ₩0] "${cleanPrompt}" 요청을 AI 모델 호출 없이 처리했습니다.\n${contextSummary}`
        : `[결정적 응답 · ₩0] "${cleanPrompt}" 입력을 기록했습니다. (/브리핑, /일정, /할일, /메모, /검색, /기억 명령은 AI 없이 즉시 작동합니다.)`;
      return {
        text,
        model: "deterministic-v1",
        inputTokens: 0,
        outputTokens: 0,
        actualCostUsd: 0
      };
    }
  };
}

export function createLocalOllamaAdapter({
  baseUrl = "http://127.0.0.1:11434",
  model = "qwen2.5:7b",
  fetchFn = globalThis.fetch,
  timeoutMs = 15000
} = {}) {
  return {
    name: "local_ollama",
    model,
    isExternal: false,
    consumesQuota: true,
    estimatedCostUsd: 0,
    async generate({ prompt, systemPrompt = "" }) {
      if (!isLoopbackUrl(baseUrl)) {
        const err = new Error("Local Ollama adapter only permits loopback URLs (127.0.0.1/localhost).");
        err.code = "NON_LOOPBACK_LOCAL_URL_BLOCKED";
        throw err;
      }
      if (!SAFE_MODEL_REGEX.test(model)) {
        const err = new Error("Invalid local model identifier.");
        err.code = "INVALID_MODEL_SLUG";
        throw err;
      }
      if (typeof fetchFn !== "function") {
        const err = new Error("Fetch implementation unavailable.");
        err.code = "LOCAL_AI_UNAVAILABLE";
        throw err;
      }

      const parsedBase = new URL(String(baseUrl));
      const endpoint = new URL("/api/generate", parsedBase.origin).toString();
      const response = await fetchFn(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          prompt: systemPrompt ? `${systemPrompt}\n\n${prompt}` : String(prompt ?? ""),
          stream: false
        }),
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (!response.ok) {
        const err = new Error(`Local Ollama HTTP ${response.status}`);
        err.code = "LOCAL_AI_HTTP_ERROR";
        err.status = response.status;
        throw err;
      }

      const data = await response.json();
      const text = sanitizeOutputText(data?.response ?? data?.message?.content ?? "");
      if (!text) {
        const err = new Error("Local Ollama returned empty output.");
        err.code = "MODEL_CALL_UNCERTAIN_NO_RETRY";
        throw err;
      }

      return {
        text,
        model,
        inputTokens: Number.isSafeInteger(data?.prompt_eval_count) ? data.prompt_eval_count : null,
        outputTokens: Number.isSafeInteger(data?.eval_count) ? data.eval_count : null,
        actualCostUsd: 0
      };
    }
  };
}

/**
 * SIWC / Controlled Cloud Bridge Adapter (M1-02 synthetic & M4 controlled boundary).
 * Enforces store: false, single-shot no-retry, and explicit shared quota contract verification.
 */
export function createSiwcAdapter({
  name = "siwc_bridge",
  model = "gpt-4o-mini",
  estimatedCostUsd = 0.002,
  invokeFn = null,
  timeoutMs = 30000
} = {}) {
  return {
    name,
    model,
    isExternal: true,
    consumesQuota: true,
    estimatedCostUsd,
    async generate({ prompt, systemPrompt = "", sharedQuotaContract = null }) {
      if (!sharedQuotaContract || sharedQuotaContract.contractVerified !== true) {
        const err = new Error("Shared quota contract is not verified.");
        err.code = "SHARED_QUOTA_CONTRACT_UNVERIFIED";
        throw err;
      }
      if (!SAFE_MODEL_REGEX.test(model)) {
        const err = new Error("Invalid SIWC model slug.");
        err.code = "INVALID_MODEL_SLUG";
        throw err;
      }
      if (typeof invokeFn !== "function") {
        const err = new Error("SIWC bridge transport is not connected in this environment.");
        err.code = "SIWC_TRANSPORT_NOT_CONNECTED";
        throw err;
      }

      const result = await invokeFn({
        model,
        store: false,
        prompt: String(prompt ?? ""),
        systemPrompt: String(systemPrompt ?? ""),
        signal: AbortSignal.timeout(timeoutMs)
      });

      const text = sanitizeOutputText(result?.text ?? "");
      if (!text) {
        const err = new Error("Empty or uncertain model response.");
        err.code = "MODEL_CALL_UNCERTAIN_NO_RETRY";
        throw err;
      }

      return {
        text,
        model: result?.model || model,
        inputTokens: Number.isSafeInteger(result?.inputTokens) ? result.inputTokens : null,
        outputTokens: Number.isSafeInteger(result?.outputTokens) ? result.outputTokens : null,
        actualCostUsd: Number.isFinite(Number(result?.actualCostUsd)) ? Number(result.actualCostUsd) : estimatedCostUsd
      };
    }
  };
}

export function createAiRouter({
  adapters = {},
  defaultProvider = "deterministic",
  usageLimiter = createUsageLimiter(),
  externalSendEnabled = false,
  emergencyKillSwitch = false,
  now = () => Date.now()
} = {}) {
  const registry = new Map();
  registry.set("deterministic", createDeterministicAdapter());
  for (const [key, adapter] of Object.entries(adapters)) {
    if (adapter && typeof adapter.generate === "function") {
      registry.set(key, adapter);
    }
  }

  const sharedQuotaContract = usageLimiter.createSharedQuotaContract();

  async function generate({
    provider = defaultProvider,
    prompt,
    systemPrompt = "",
    contextSummary = "",
    kind = "chat",
    estimatedCostUsd = null
  } = {}) {
    const targetProvider = String(provider || defaultProvider).trim().toLowerCase();

    // 1. Permanent policy block (cannot be overridden by configuration)
    if (PERMANENTLY_BLOCKED_PROVIDERS.has(targetProvider)) {
      usageLimiter.recordRejected("FREE_GEMINI_PII_BLOCKED", targetProvider, now(), targetProvider);
      return {
        ok: false,
        provider: targetProvider,
        model: null,
        modelCalled: false,
        code: "FREE_GEMINI_PII_BLOCKED",
        text: null,
        degraded: true
      };
    }

    const adapter = registry.get(targetProvider);
    if (!adapter) {
      return {
        ok: false,
        provider: targetProvider,
        model: null,
        modelCalled: false,
        code: "UNKNOWN_AI_PROVIDER",
        text: null,
        degraded: true
      };
    }

    // 2. Deterministic adapter always succeeds offline at ₩0
    if (adapter.name === "deterministic" && !adapter.isExternal && !adapter.consumesQuota) {
      const out = await adapter.generate({ prompt, systemPrompt, contextSummary });
      return {
        ok: true,
        provider: adapter.name,
        model: out.model,
        modelCalled: false,
        code: "OK",
        text: out.text,
        degraded: false,
        usage: usageLimiter.snapshot(now())
      };
    }

    // 3. Emergency kill switch
    if (emergencyKillSwitch === true) {
      usageLimiter.recordRejected("KILL_SWITCH_ACTIVE", adapter.model, now(), adapter.name);
      return {
        ok: false,
        provider: adapter.name,
        model: adapter.model,
        modelCalled: false,
        code: "KILL_SWITCH_ACTIVE",
        text: null,
        degraded: true
      };
    }

    // 4. External send gate (strict opt-in; default false)
    if (adapter.isExternal && externalSendEnabled !== true) {
      usageLimiter.recordRejected("EXTERNAL_SEND_BLOCKED", adapter.model, now(), adapter.name);
      return {
        ok: false,
        provider: adapter.name,
        model: adapter.model,
        modelCalled: false,
        code: "EXTERNAL_SEND_BLOCKED",
        text: null,
        degraded: true
      };
    }

    // 5. Atomic usage reservation before invoking model (zero refund on uncertain errors)
    const costEstimate =
      estimatedCostUsd !== null && estimatedCostUsd !== undefined
        ? Number(estimatedCostUsd)
        : Number(adapter.estimatedCostUsd ?? 0);

    const reservation = usageLimiter.reserve({
      provider: adapter.name,
      model: adapter.model,
      kind,
      estimatedCostUsd: costEstimate,
      nowMs: now()
    });

    if (!reservation.ok) {
      return {
        ok: false,
        provider: adapter.name,
        model: adapter.model,
        modelCalled: false,
        code: reservation.code,
        text: null,
        degraded: true,
        usage: usageLimiter.snapshot(now())
      };
    }

    // 6. Single-shot invocation (zero auto-retry)
    try {
      const out = await adapter.generate({
        prompt,
        systemPrompt,
        contextSummary,
        sharedQuotaContract
      });
      const text = sanitizeOutputText(out?.text ?? "");
      if (!text) {
        usageLimiter.finalize(reservation.id, {
          outcome: "failure",
          errorCode: "MODEL_CALL_UNCERTAIN_NO_RETRY",
          nowMs: now()
        });
        return {
          ok: false,
          provider: adapter.name,
          model: adapter.model,
          modelCalled: true,
          code: "MODEL_CALL_UNCERTAIN_NO_RETRY",
          text: null,
          degraded: true,
          usage: usageLimiter.snapshot(now())
        };
      }

      usageLimiter.finalize(reservation.id, {
        outcome: "success",
        inputTokens: out?.inputTokens ?? null,
        outputTokens: out?.outputTokens ?? null,
        actualCostUsd: out?.actualCostUsd ?? costEstimate,
        nowMs: now()
      });

      return {
        ok: true,
        provider: adapter.name,
        model: out?.model || adapter.model,
        modelCalled: true,
        code: "OK",
        text,
        degraded: false,
        usage: usageLimiter.snapshot(now())
      };
    } catch (err) {
      const isTimeout = err && (err.name === "TimeoutError" || err.name === "AbortError");
      const isRateLimit = err && (err.status === 429 || err.code === "RATE_LIMITED");
      const code =
        err?.code ||
        (isTimeout
          ? "MODEL_TIMEOUT_NO_RETRY"
          : isRateLimit
            ? "MODEL_RATE_LIMITED_NO_RETRY"
            : "MODEL_CALL_UNCERTAIN_NO_RETRY");

      usageLimiter.finalize(reservation.id, {
        outcome: "failure",
        errorCode: code,
        nowMs: now()
      });

      return {
        ok: false,
        provider: adapter.name,
        model: adapter.model,
        modelCalled: true,
        code,
        text: null,
        degraded: true,
        usage: usageLimiter.snapshot(now())
      };
    }
  }

  return {
    generate,
    getUsageSnapshot: () => usageLimiter.snapshot(now()),
    listProviders: () => Array.from(registry.keys())
  };
}
