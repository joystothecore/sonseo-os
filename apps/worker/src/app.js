/**
 * SONSEO OS — Cloudflare Worker API & Guardrail Hub (M1-01 + M1-05)
 *
 * Shared real-time backend for PWA Web App & Telegram Webhook.
 * All owner routes are strictly protected by P0 fail-closed authentication.
 */

import {
  createAiRouter,
  createLocalOllamaAdapter,
  createSiwcAdapter,
  createUsageLimiter
} from "@sonseo/ai-adapters";
import { createCoreEngine } from "@sonseo/core";
import { createSyntheticCalendarTasks, createSyntheticMemoryCore } from "@sonseo/google-bridge";
import { createD1OperationalStore, createInMemoryOperationalStore } from "./d1-store.js";
import {
  evaluateExternalSendPolicy,
  isConfiguredValue,
  jsonResponse,
  readSafeJsonBody,
  verifyOwnerRequest,
  verifyTelegramOwnerChat,
  verifyTelegramSecretHeader
} from "./security.js";

const SAFE_SESSION_ID_REGEX = /^[A-Za-z0-9_-]{3,80}$/;

function generateRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `req_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `req_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function createWorkerApp(deps = {}) {
  let cachedMemoryCore = deps.memoryCore || null;
  const sharedCalendarTasks = deps.calendarTasks || createSyntheticCalendarTasks();
  const fallbackStore = deps.store || createInMemoryOperationalStore();
  const nowFn = typeof deps.now === "function" ? deps.now : () => Date.now();
  const fetchFn = deps.fetchFn ?? globalThis.fetch;

  // M1 synthetic isolate-local limiter (no cross-request env.DB closure capture;
  // M4 live external AI enablement will migrate quota reservation to atomic D1/Durable Object).
  let cachedLimiter = deps.usageLimiter || null;

  function getMemoryCore() {
    if (!cachedMemoryCore) {
      cachedMemoryCore = createSyntheticMemoryCore({ now: nowFn });
    }
    return cachedMemoryCore;
  }

  function resolveRuntime(env = {}) {
    const store = env.DB ? createD1OperationalStore(env.DB) : fallbackStore;
    const memoryCore = getMemoryCore();

    // Never capture a per-request D1 `store` in a module-level callback (prevents cross-request I/O errors).
    const usageLimiter =
      cachedLimiter ||
      (cachedLimiter = createUsageLimiter({
        dailyLimit: env.AI_DAILY_LIMIT ?? 30,
        monthlyBudgetUsd: env.AI_MONTHLY_BUDGET_USD ?? 2,
        now: nowFn
      }));

    const externalSendEnabled = String(env.EXTERNAL_SEND_ENABLED ?? "false").trim() === "true";
    const emergencyKillSwitch = String(env.EMERGENCY_KILL_SWITCH ?? "false").trim().toLowerCase() === "true";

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
        })
    };

    const aiRouter =
      deps.aiRouter ||
      createAiRouter({
        adapters,
        defaultProvider: env.AI_PROVIDER || "deterministic",
        usageLimiter,
        externalSendEnabled,
        emergencyKillSwitch,
        now: nowFn
      });

    const core = createCoreEngine({
      memoStore: store,
      memoryCore,
      calendarTasks: sharedCalendarTasks,
      aiRouter,
      now: nowFn
    });

    return { store, memoryCore, usageLimiter, aiRouter, core, externalSendEnabled, emergencyKillSwitch };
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

  async function fetch(request, env = {}) {
    const requestId = generateRequestId();
    let store = fallbackStore;
    let method = "UNKNOWN";
    let pathname = "/";

    try {
      const url = new URL(request.url);
      pathname = url.pathname.replace(/\/+$/, "") || "/";
      method = String(request.method || "GET").toUpperCase();

      const runtime = resolveRuntime(env);
      store = runtime.store;
      const { memoryCore, usageLimiter, aiRouter, core, externalSendEnabled, emergencyKillSwitch } = runtime;

      // 1. Minimal non-sensitive health endpoint
      if (pathname === "/health") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        return jsonResponse(
          {
            ok: true,
            service: "sonseo-os-worker",
            stage: "STAGE_1_M1",
            env: String(env.APP_ENV || "development"),
            storage: store.backend,
            guardrails: {
              authEnforced: true,
              externalSendEnabled,
              emergencyKillSwitch,
              freeGeminiPiiBlocked: true
            },
            aiProvider: String(env.AI_PROVIDER || "deterministic"),
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 2. Telegram Webhook (M-3: verify secret header BEFORE reading/parsing body)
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

        const text = String(parsed.data?.message?.text ?? parsed.data?.callback_query?.data ?? "").trim();
        if (!text) {
          return jsonResponse({ ok: false, code: "EMPTY_MESSAGE", request_id: requestId }, { status: 400, requestId });
        }

        const nowIso = new Date(nowFn()).toISOString();
        const ownerId = String(env.OWNER_ALLOWED_EMAIL).trim().toLowerCase();
        const session = await store.ensureSession({
          sessionId: `tg_${chatCheck.ownerChatId}`,
          ownerId,
          channel: "telegram",
          title: "Telegram Quick Capture",
          nowIso
        });
        await store.appendMessage({ sessionId: session.id, role: "user", content: text, nowIso });
        const turn = await core.handleChatTurn({
          ownerId,
          message: text,
          channel: "telegram",
          allowAi: false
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

      // 4. Chat endpoint: POST /chat or /api/chat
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

        const allowAi = parsed.data.allow_ai === true;
        const requestedProvider = parsed.data.ai_provider
          ? String(parsed.data.ai_provider).trim().toLowerCase()
          : String(env.AI_PROVIDER || "deterministic").trim().toLowerCase();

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

        await store.appendMessage({ sessionId: session.id, role: "user", content: message, nowIso });

        const turn = await core.handleChatTurn({
          ownerId,
          message,
          channel: "web",
          allowAi,
          aiProvider: requestedProvider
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
            degraded: turn.degraded,
            fallback_code: turn.fallbackCode || null,
            data: turn.data ?? null,
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 5. Session history lookup: GET /sessions/:id or /api/sessions/:id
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

      // 6. Deterministic Morning Briefing: GET /briefing or /api/briefing
      if (pathname === "/briefing" || pathname === "/api/briefing") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const briefing = await core.buildDailyBriefing({ ownerId });
        return jsonResponse({ ...briefing, request_id: requestId }, { status: 200, requestId });
      }

      // 7. Deterministic Memos: GET/POST /memos or /api/memos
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

      // 8. Synthetic Memory Core Search: GET /memory/search or /api/memory/search
      if (pathname === "/memory/search" || pathname === "/api/memory/search") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const query = url.searchParams.get("q") || "";
        const maxItems = Number(url.searchParams.get("maxItems") || 5);
        const result = await core.searchMemory({ query, maxItems });
        return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
      }

      // 9. Synthetic Memory Core Candidate Create: POST /memory/candidates or /api/memory/candidates
      if (pathname === "/memory/candidates" || pathname === "/api/memory/candidates") {
        if (method === "GET") {
          return jsonResponse(
            { ok: true, candidates: memoryCore.listCandidates({ status: "pending" }), request_id: requestId },
            { status: 200, requestId }
          );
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

      // 10. Usage Snapshot: GET /usage or /api/usage
      if (pathname === "/usage" || pathname === "/api/usage") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        return jsonResponse(
          { ok: true, usage: usageLimiter.snapshot(nowFn()), request_id: requestId },
          { status: 200, requestId }
        );
      }

      // 11. Explicit External Send Policy Check & Controlled Bridge Endpoint: POST /api/ai/external
      if (pathname === "/api/ai/external") {
        if (method !== "POST") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        const parsed = await readSafeJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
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

        const aiRes = await aiRouter.generate({
          provider,
          prompt: String(parsed.data.prompt ?? ""),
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

  return { fetch, getMemoryCore, store: fallbackStore };
}
