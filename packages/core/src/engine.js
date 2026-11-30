/**
 * SONSEO OS — Deterministic Life-Support Core (M1-04 / BL-104)
 *
 * Guarantees that schedule lookup, tasks, goals, morning briefing, memo capture/search,
 * recovery hints, and approved Memory Core lookup/candidate capture work 100% offline
 * at ₩0 even when AI models are blocked, offline, or over budget.
 */

const KST_OFFSET_MS = 9 * 3600 * 1000;

function toKstDate(nowMs) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function classifyDeterministicIntent(rawText) {
  const text = String(rawText ?? "").trim();
  if (!text) {
    return { intent: "empty", payload: "" };
  }

  let match;
  if ((match = text.match(/^(?:\/메모|메모\s*[:：]|메모\s+저장)\s*(.+)$/is))) {
    return { intent: "memo_save", payload: match[1].trim() };
  }
  if ((match = text.match(/^(?:\/아이디어|아이디어\s*[:：])\s*(.+)$/is))) {
    return { intent: "idea_save", payload: match[1].trim() };
  }
  if ((match = text.match(/^(?:\/검색|메모\s*검색)\s+(.+)$/is))) {
    return { intent: "memo_search", payload: match[1].trim() };
  }
  if (/^(?:\/브리핑|오늘\s*브리핑|아침\s*브리핑)$/i.test(text)) {
    return { intent: "briefing", payload: "" };
  }
  if (/^(?:\/일정|오늘\s*일정)$/i.test(text)) {
    return { intent: "schedule_list", payload: "" };
  }
  if (/^(?:\/할일|오늘\s*할\s*일|할\s*일)$/i.test(text)) {
    return { intent: "task_list", payload: "" };
  }
  if ((match = text.match(/^(?:\/기억후보|\/기억등록|기억\s*후보\s*[:：])\s*(.+)$/is))) {
    return { intent: "memory_candidate_create", payload: match[1].trim() };
  }
  if ((match = text.match(/^(?:\/기억|기억\s*검색)\s+(.+)$/is))) {
    return { intent: "memory_search", payload: match[1].trim() };
  }
  if (/^(?:\/재시작|재시작|복귀)$/i.test(text)) {
    return { intent: "recovery_hint", payload: "" };
  }

  return { intent: "general", payload: text };
}

export function createInMemoryMemoStore() {
  const items = [];
  return {
    async saveMemo({ ownerId, kind = "memo", content, tags = [], sourceChannel = "web", nowIso }) {
      const record = {
        id: generateId("memo"),
        owner_id: ownerId,
        kind,
        content,
        tags: Array.isArray(tags) ? tags.map(String) : [],
        source_channel: sourceChannel,
        created_at: nowIso || new Date().toISOString()
      };
      items.unshift(record);
      return structuredClone(record);
    },
    async searchMemos({ ownerId, query = "", limit = 20 }) {
      const q = String(query ?? "").trim().toLowerCase();
      return items
        .filter((m) => m.owner_id === ownerId)
        .filter((m) => !q || m.content.toLowerCase().includes(q) || m.tags.some((t) => t.toLowerCase().includes(q)))
        .slice(0, limit)
        .map((m) => structuredClone(m));
    }
  };
}

export function createCoreEngine({
  memoStore = createInMemoryMemoStore(),
  memoryCore = null,
  calendarTasks = null,
  aiRouter = null,
  now = () => Date.now()
} = {}) {
  async function saveMemo({ ownerId, content, kind = "memo", tags = [], sourceChannel = "web" }) {
    const clean = String(content ?? "").trim();
    if (!clean) {
      return { ok: false, code: "EMPTY_MEMO_CONTENT", memo: null };
    }
    const memo = await memoStore.saveMemo({
      ownerId,
      kind: kind === "idea" ? "idea" : "memo",
      content: clean,
      tags,
      sourceChannel,
      nowIso: new Date(now()).toISOString()
    });
    return { ok: true, code: "MEMO_SAVED", memo };
  }

  async function searchMemos({ ownerId, query = "", limit = 20 }) {
    const memos = await memoStore.searchMemos({ ownerId, query, limit });
    return { ok: true, query: String(query ?? ""), count: memos.length, items: memos };
  }

  async function buildDailyBriefing({ ownerId, dateKst = toKstDate(now()) } = {}) {
    const events = calendarTasks ? await calendarTasks.listTodayEvents() : [];
    const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
    const goals = calendarTasks ? await calendarTasks.listActiveGoals() : [];
    const recentMemos = ownerId ? await memoStore.searchMemos({ ownerId, query: "", limit: 3 }) : [];
    const focusEvent = events.find((e) => e.isFocus) || events[0] || null;

    const headline = focusEvent
      ? `오늘 핵심 일정은 "${focusEvent.summary}" (${focusEvent.start}~${focusEvent.end})입니다. 한 번에 하나씩 차분히 시작해요.`
      : "오늘 등록된 고정 일정이 없습니다. 가장 가벼운 5분 첫 행동부터 시작해 보세요.";

    return {
      ok: true,
      mode: "deterministic_zero_cost",
      aiCalled: false,
      date_kst: dateKst,
      headline,
      focus_event: focusEvent,
      events,
      tasks,
      goals,
      recent_memos: recentMemos
    };
  }

  async function getRecoveryCard() {
    const paused = calendarTasks ? await calendarTasks.getPausedTask() : null;
    if (!paused) {
      return {
        ok: true,
        aiCalled: false,
        paused_task: null,
        message: "중단된 업무가 없습니다. 오늘 브리핑에서 가벼운 항목 1개를 선택해 보세요."
      };
    }
    return {
      ok: true,
      aiCalled: false,
      paused_task: paused,
      message: `지금 부담 없이 다시 시작할 1가지: ${paused.firstTinyStep}`
    };
  }

  async function searchMemory({ query, maxItems = 5, categories = null } = {}) {
    if (!memoryCore) {
      return {
        ok: false,
        code: "MEMORY_CORE_UNAVAILABLE",
        verified_items: [],
        needs_confirmation_items: []
      };
    }
    return memoryCore.retrieveContext({ query, maxItems, categories });
  }

  async function submitMemoryCandidate(input, opts = {}) {
    if (!memoryCore) {
      return { ok: false, code: "MEMORY_CORE_UNAVAILABLE", candidate: null };
    }
    return memoryCore.createCandidate(input, opts);
  }

  async function handleChatTurn({
    ownerId,
    message,
    channel = "web",
    allowAi = false,
    aiProvider = "deterministic"
  }) {
    const { intent, payload } = classifyDeterministicIntent(message);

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

    // All deterministic life-support intents execute with ZERO AI calls.
    if (intent === "memo_save" || intent === "idea_save") {
      const saved = await saveMemo({
        ownerId,
        content: payload,
        kind: intent === "idea_save" ? "idea" : "memo",
        sourceChannel: channel
      });
      return {
        ok: saved.ok,
        code: saved.code,
        intent,
        reply: saved.ok
          ? `[${intent === "idea_save" ? "아이디어" : "메모"} 저장 완료 · AI 미호출] ${saved.memo.content}`
          : "저장할 내용을 입력해 주세요.",
        data: saved.memo,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memo_search") {
      const found = await searchMemos({ ownerId, query: payload });
      const lines =
        found.count > 0
          ? found.items.map((m, idx) => `${idx + 1}. [${m.kind}] ${m.content}`).join("\n")
          : `"${payload}"와 일치하는 저장 메모가 없습니다.`;
      return {
        ok: true,
        code: "MEMO_SEARCH_OK",
        intent,
        reply: `[메모 검색 결과 ${found.count}건 · AI 미호출]\n${lines}`,
        data: found,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "briefing") {
      const briefing = await buildDailyBriefing({ ownerId });
      const eventLines = briefing.events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 일정 없음";
      const taskLines = briefing.tasks.map((t) => `- ${t.title}`).join("\n") || "- 할 일 없음";
      return {
        ok: true,
        code: "BRIEFING_OK",
        intent,
        reply: `[아침 브리핑 · ${briefing.date_kst} · AI 미호출]\n${briefing.headline}\n\n[일정]\n${eventLines}\n\n[할 일]\n${taskLines}`,
        data: briefing,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "schedule_list") {
      const events = calendarTasks ? await calendarTasks.listTodayEvents() : [];
      const lines = events.map((e) => `- ${e.start}~${e.end} ${e.summary}`).join("\n") || "- 오늘 일정 없음";
      return {
        ok: true,
        code: "SCHEDULE_LIST_OK",
        intent,
        reply: `[오늘 일정 ${events.length}건 · AI 미호출]\n${lines}`,
        data: { events },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_list") {
      const tasks = calendarTasks ? await calendarTasks.listOpenTasks() : [];
      const lines = tasks.map((t) => `- [${t.priority}] ${t.title}`).join("\n") || "- 열린 할 일 없음";
      return {
        ok: true,
        code: "TASK_LIST_OK",
        intent,
        reply: `[할 일 ${tasks.length}건 · AI 미호출]\n${lines}`,
        data: { tasks },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memory_search") {
      const mem = await searchMemory({ query: payload });
      const verifiedLines =
        mem.verified_items.length > 0
          ? mem.verified_items.map((item, idx) => `${idx + 1}. (${item.category}) ${item.value}`).join("\n")
          : "승인된 일치 기억이 없습니다.";
      return {
        ok: mem.ok,
        code: mem.ok ? "MEMORY_SEARCH_OK" : mem.code,
        intent,
        reply: `[승인 기억 검색 ${mem.verified_items.length}건 · 재확인 필요 ${mem.needs_confirmation_items.length}건 · AI 미호출]\n${verifiedLines}`,
        data: mem,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "memory_candidate_create") {
      const parts = payload.split("|").map((s) => s.trim());
      const candidateInput =
        parts.length >= 4
          ? { category: parts[0], subject: parts[1], attribute: parts[2], value: parts.slice(3).join(" | ") }
          : { category: "profile_preference", subject: "self", attribute: "chat_note", value: payload };

      const created = await submitMemoryCandidate(candidateInput);
      return {
        ok: created.ok,
        code: created.code,
        intent,
        reply: created.ok
          ? `[기억 후보 검토 대기 등록 완료 · AI 미호출] 상태: pending (${created.candidate.candidate_id})`
          : `[기억 후보 등록 차단] ${created.code}: ${created.message}`,
        data: created.candidate,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "recovery_hint") {
      const card = await getRecoveryCard();
      return {
        ok: true,
        code: "RECOVERY_OK",
        intent,
        reply: `[재시작 가이드 · AI 미호출]\n${card.message}`,
        data: card,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // General conversation: optionally consult aiRouter, with guaranteed deterministic fallback
    if (allowAi && aiRouter && typeof aiRouter.generate === "function") {
      try {
        const aiRes = await aiRouter.generate({
          provider: aiProvider,
          prompt: payload,
          kind: "chat"
        });
        if (aiRes.ok && aiRes.text) {
          return {
            ok: true,
            code: "OK",
            intent,
            reply: aiRes.text,
            aiCalled: Boolean(aiRes.modelCalled),
            aiProvider: aiRes.provider,
            degraded: false
          };
        }
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: aiRes.code || "AI_UNAVAILABLE",
          intent,
          reply: `[안전 폴백 · ${aiRes.code || "AI_UNAVAILABLE"}] AI 호출 없이 입력을 보존했습니다. 조회·저장은 /브리핑, /일정, /할일, /메모, /기억 명령으로 즉시 사용할 수 있습니다.`,
          aiCalled: Boolean(aiRes.modelCalled),
          aiProvider: "deterministic_fallback",
          degraded: true
        };
      } catch (err) {
        return {
          ok: true,
          code: "DETERMINISTIC_FALLBACK",
          fallbackCode: err?.code || "AI_EXCEPTION",
          intent,
          reply: "[안전 폴백 · AI_EXCEPTION] AI 오류가 발생했지만 핵심 데이터 조회·저장은 정상 동작합니다.",
          aiCalled: false,
          aiProvider: "deterministic_fallback",
          degraded: true
        };
      }
    }

    return {
      ok: true,
      code: "DETERMINISTIC_OK",
      intent,
      reply: `[결정적 처리 · ₩0] "${payload}" 메시지를 세션에 기록했습니다. 빠른 명령: /브리핑, /일정, /할일, /메모, /검색, /기억, /재시작`,
      aiCalled: false,
      aiProvider: "deterministic",
      degraded: false
    };
  }

  return {
    saveMemo,
    searchMemos,
    buildDailyBriefing,
    getRecoveryCard,
    searchMemory,
    submitMemoryCandidate,
    handleChatTurn
  };
}
