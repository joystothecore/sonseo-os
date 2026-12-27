// One turn of the conversation: requests first, then a general answer, with AI when it is allowed.
import { classifyNaturalIntent, extractMemoryCandidatesFromText } from "../nlu.js";
import { formatMemoriesByCategory } from "./shared.js";
import { makeChatRecords } from "./chat-records.js";
import { makeChatRequests } from "./chat-requests.js";

export function makeChat({
  aiRouter, approveCard, buildDailyBriefing, calendarTasks, cancelNotification, createApprovalCard,
  createGoal, decomposeTask, getRecoveryCard, listApprovalCards, listGoals, listNotifications, memoryCore,
  now, prioritizeTasks, rejectCard, saveMemo, saveRecoveryCheckpoint, scheduleNotification, searchMemory,
  searchMemos, snoozeNotification, submitMemoryCandidate
}) {
  const answerRequest = makeChatRequests({
    approveCard, cancelNotification, createApprovalCard, listNotifications, rejectCard,
    scheduleNotification, snoozeNotification
  });
  const answerRecord = makeChatRecords({
    buildDailyBriefing, calendarTasks, createGoal, decomposeTask, getRecoveryCard, listGoals, now,
    prioritizeTasks, saveMemo, saveRecoveryCheckpoint, searchMemory, searchMemos, submitMemoryCandidate
  });

  async function handleChatTurn({
    ownerId,
    message,
    channel = "web",
    allowAi = false,
    aiProvider = "deterministic",
    recentMessages = [],
    maxSensitivity = "personal",
    overrideContextSummary = null,
    overrideApprovedItems = null,
    memoryDegradedOverride = false,
    memoryFallbackCodeOverride = null
  }) {
    const pendingApprovals = ownerId ? (await listApprovalCards({ ownerId, status: "pending" })).items : [];
    const classified = classifyNaturalIntent(message, {
      recentMessages,
      pendingApprovals,
      nowMs: now()
    });
    const { intent, payload } = classified;

    if (intent === "empty") {
      return {
        ok: false,
        code: "EMPTY_MESSAGE",
        intent,
        reply: "메시지 내용을 입력해 주세요.",
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    const turn = { ownerId, channel, maxSensitivity, classified };
    const answer = (await answerRequest(turn)) ?? (await answerRecord(turn));
    if (answer) return answer;

    // --- General conversation turn ---
    // M2-06: Auto-extract memory candidates from natural text -> CANDIDATES(pending) only!
    const extractedCandidates = [];
    const candidateSpecs = extractMemoryCandidatesFromText(payload);
    for (const spec of candidateSpecs) {
      const res = await submitMemoryCandidate(spec);
      if (res.ok && res.candidate) {
        extractedCandidates.push(res.candidate);
      }
    }

    // M2-05 + M2-07: Approved-only memory personalization (strictly excludes pending & revoked, honors access level & fails safely)
    const isExternalProvider =
      allowAi &&
      aiProvider !== "deterministic" &&
      aiProvider !== "local_ollama";

    let personalizationRes;
    let approvedContextItems;
    let contextSummary;

    if (overrideContextSummary !== null) {
      personalizationRes = {
        ok: !memoryDegradedOverride,
        degraded: Boolean(memoryDegradedOverride),
        code: memoryFallbackCodeOverride || "OK",
        verified_items: Array.isArray(overrideApprovedItems) ? overrideApprovedItems : []
      };
      approvedContextItems = personalizationRes.verified_items;
      contextSummary = String(overrideContextSummary);
    } else {
      personalizationRes = memoryCore
        ? await searchMemory({
            query: payload,
            maxItems: 6,
            maxSensitivity: isExternalProvider ? "non_sensitive" : maxSensitivity,
            targetSurface: isExternalProvider ? "external_ai" : "local_owner"
          })
        : { ok: true, degraded: false, verified_items: [], needs_confirmation_items: [] };

      approvedContextItems = personalizationRes.ok ? personalizationRes.verified_items : [];
      contextSummary = formatMemoriesByCategory(approvedContextItems);
    }

    const candidateNotice =
      extractedCandidates.length > 0
        ? `\n[기억 후보 ${extractedCandidates.length}건 검토 대기함(pending) 저장 · 승인 전까지 개인화에 미사용]`
        : "";

    const memoryFallbackNotice = personalizationRes.degraded
      ? `\n[기억 검색 폴백: ${personalizationRes.code || "MEMORY_UNAVAILABLE"}]`
      : "";

    // General conversation with optional AI adapter + guaranteed fail-closed fallback
    if (allowAi && aiRouter && typeof aiRouter.generate === "function") {
      try {
        const aiRes = await aiRouter.generate({
          provider: aiProvider,
          prompt: payload,
          contextSummary,
          recentMessages,
          kind: "chat"
        });
        if (aiRes.ok && aiRes.text) {
          return {
            ok: true,
            code: "OK",
            intent,
            reply: `${aiRes.text}${candidateNotice}${memoryFallbackNotice}`,
            aiCalled: Boolean(aiRes.modelCalled),
            aiProvider: aiRes.provider,
            aiModel: aiRes.model || null,
            degraded: Boolean(personalizationRes.degraded),
            fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
            data: {
              approved_memory_used: approvedContextItems,
              extracted_candidates: extractedCandidates,
              memory_degraded: Boolean(personalizationRes.degraded),
              usage: aiRes.usage || null
            }
          };
        }
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: aiRes.code || "AI_UNAVAILABLE",
          intent,
          reply: `[안전 폴백 · ${aiRes.code || "AI_UNAVAILABLE"}] AI 호출 없이 입력을 보존했습니다. 조회·저장은 /브리핑, /일정, /할일, /메모, /기억 명령으로 즉시 사용할 수 있습니다.${candidateNotice}`,
          aiCalled: Boolean(aiRes.modelCalled),
          aiProvider: "deterministic_fallback",
          degraded: true,
          data: {
            approved_memory_used: approvedContextItems,
            extracted_candidates: extractedCandidates,
            memory_degraded: Boolean(personalizationRes.degraded)
          }
        };
      } catch (err) {
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: err?.code || "AI_EXCEPTION",
          intent,
          reply: `[안전 폴백 · AI_EXCEPTION] AI 오류가 발생했지만 핵심 데이터 조회·저장은 정상 동작합니다.${candidateNotice}`,
          aiCalled: false,
          aiProvider: "deterministic_fallback",
          degraded: true,
          data: {
            approved_memory_used: approvedContextItems,
            extracted_candidates: extractedCandidates,
            memory_degraded: Boolean(personalizationRes.degraded)
          }
        };
      }
    }

    const personalizedBlock = contextSummary ? `\n[승인 기억 참고]\n${contextSummary}` : "";
    return {
      ok: true,
      code: personalizationRes.degraded ? "MEMORY_SEARCH_FALLBACK" : "DETERMINISTIC_OK",
      fallbackCode: personalizationRes.degraded ? personalizationRes.code : null,
      intent,
      reply: `[결정적 처리 · ₩0] "${payload}" 메시지를 세션에 기록했습니다.${personalizedBlock}${candidateNotice}${memoryFallbackNotice}`,
      aiCalled: false,
      aiProvider: "deterministic",
      degraded: Boolean(personalizationRes.degraded),
      data: {
        approved_memory_used: approvedContextItems,
        extracted_candidates: extractedCandidates,
        memory_degraded: Boolean(personalizationRes.degraded)
      }
    };
  }

  return { handleChatTurn };
}
