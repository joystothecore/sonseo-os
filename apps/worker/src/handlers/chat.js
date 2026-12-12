import {
  hasSecretContent,
  MEMORY_CATEGORY_LABELS,
  neutralizeUntrustedText,
  SHAREABLE_LIFE_CATEGORIES
} from "@sonseo/google-bridge";
import { isConfiguredValue, jsonResponse, readSafeJsonBody } from "../security.js";
import {
  validateIncludeCategories,
  safeFilterShareableMemories,
  groupMemoriesByCategory,
  validateSensitivityAndSurface
} from "../request-helpers.js";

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

const SAFE_SESSION_ID_REGEX = /^[A-Za-z0-9_-]{3,80}$/;

export async function handleChat({ method, requestId, request, externalSendEnabled, env, safeAudit, store, deps, nowFn, ownerId, memoryCore, core, persistLatestUsageEvent, usageLimiter }) {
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
