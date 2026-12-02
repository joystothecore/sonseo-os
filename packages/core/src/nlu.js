/**
 * SONSEO OS — Deterministic Natural Language Intent Classifier & Memory Candidate Extractor
 * (M2-01, M2-03, M2-06)
 *
 * Works 100% deterministically at ₩0 without requiring LLM calls.
 */

const KST_OFFSET_MS = 9 * 3600 * 1000;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toKstDate(nowMs, addDays = 0) {
  return new Date(nowMs + KST_OFFSET_MS + addDays * 86400 * 1000).toISOString().slice(0, 10);
}

function addOneHour(hhmm) {
  const [hStr, mStr] = hhmm.split(":");
  const h = (Number(hStr) + 1) % 24;
  return `${pad2(h)}:${pad2(Number(mStr) || 0)}`;
}

function extractTimeRange(text) {
  // Match "오후 3시 30분", "오전 10시", "15시 30분", "15:30"
  let m;
  if ((m = text.match(/(오전|오후)\s*(\d{1,2})시(?:\s*(\d{1,2})분)?/))) {
    let hour = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0;
    if (m[1] === "오후" && hour < 12) hour += 12;
    if (m[1] === "오전" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      const start = `${pad2(hour)}:${pad2(min)}`;
      return { start, end: addOneHour(start), matched: m[0] };
    }
  }
  if ((m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/))) {
    const start = `${pad2(Number(m[1]))}:${pad2(Number(m[2]))}`;
    return { start, end: addOneHour(start), matched: m[0] };
  }
  if ((m = text.match(/\b([01]?\d|2[0-3])시(?:\s*(\d{1,2})분)?/))) {
    const hour = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (min >= 0 && min <= 59) {
      const start = `${pad2(hour)}:${pad2(min)}`;
      return { start, end: addOneHour(start), matched: m[0] };
    }
  }
  return null;
}

function extractDateHint(text, nowMs) {
  if (/모레/.test(text)) return { dateKst: toKstDate(nowMs, 2), label: "모레" };
  if (/내일/.test(text)) return { dateKst: toKstDate(nowMs, 1), label: "내일" };
  if (/오늘/.test(text)) return { dateKst: toKstDate(nowMs, 0), label: "오늘" };
  const md = text.match(/(\d{1,2})월\s*(\d{1,2})일/);
  if (md) {
    const year = Number(toKstDate(nowMs).slice(0, 4));
    return { dateKst: `${year}-${pad2(Number(md[1]))}-${pad2(Number(md[2]))}`, label: md[0] };
  }
  return { dateKst: toKstDate(nowMs, 0), label: "오늘" };
}

function extractLastUserUtterance(recentMessages = []) {
  for (let i = recentMessages.length - 1; i >= 0; i -= 1) {
    const msg = recentMessages[i];
    if (msg && msg.role === "user" && typeof msg.content === "string" && msg.content.trim()) {
      return msg.content.trim();
    }
  }
  return null;
}

function extractHashtags(text) {
  const tags = [];
  for (const m of text.matchAll(/#([\p{L}\p{N}_-]{1,30})/gu)) {
    tags.push(m[1]);
  }
  return tags;
}

export function classifyDeterministicIntent(rawText) {
  const text = String(rawText ?? "").trim();
  if (!text) {
    return { intent: "empty", payload: "" };
  }

  let match;
  if ((match = text.match(/^(?:\/메모|메모\s*[:：]|메모\s+저장)\s*(.+)$/is))) {
    return { intent: "memo_save", payload: match[1].trim(), tags: extractHashtags(match[1]) };
  }
  if ((match = text.match(/^(?:\/아이디어|아이디어\s*[:：])\s*(.+)$/is))) {
    return { intent: "idea_save", payload: match[1].trim(), tags: extractHashtags(match[1]) };
  }
  if ((match = text.match(/^(?:\/검색|메모\s*검색)\s+(.+)$/is))) {
    return { intent: "memo_search", payload: match[1].trim() };
  }
  if ((match = text.match(/^\/브리핑\s+(\d{4}-\d{2}-\d{2})$/i))) {
    return { intent: "briefing", payload: "", dateKst: match[1] };
  }
  if (/^(?:\/브리핑|오늘\s*브리핑|아침\s*브리핑)$/i.test(text)) {
    return { intent: "briefing", payload: "" };
  }
  if ((match = text.match(/^(?:\/목표등록|목표\s*등록\s*[:：])\s*(.+)$/is))) {
    return { intent: "goal_create", payload: match[1].trim() };
  }
  if (/^(?:\/목표|\/목표목록|목표\s*목록)$/i.test(text)) {
    return { intent: "goal_list", payload: "" };
  }
  if ((match = text.match(/^(?:\/분해|업무\s*분해\s*[:：])\s*(.+)$/is))) {
    return { intent: "task_decompose", payload: match[1].trim() };
  }
  if ((match = text.match(/^(?:\/중단|중단\s*저장\s*[:：])\s*(.+)$/is))) {
    return { intent: "recovery_pause", payload: match[1].trim() };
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

/**
 * M2-01 Natural Language Intent Classifier with Multi-Turn Context Resolution.
 */
export function classifyNaturalIntent(
  rawText,
  { recentMessages = [], pendingApprovals = [], nowMs = Date.now() } = {}
) {
  const text = String(rawText ?? "").trim();
  if (!text) return { intent: "empty", payload: "" };

  // 1. Explicit slash / structured commands first (100% backward compatible with M1)
  const explicit = classifyDeterministicIntent(text);
  if (explicit.intent !== "general") {
    return explicit;
  }

  // 2. Explicit approval / rejection callback or natural reply ("approve:appr_xxx", "승인", "취소")
  let m;
  if ((m = text.match(/^approve\s*[:\s]\s*(appr_[A-Za-z0-9_-]+)$/i))) {
    return { intent: "approval_confirm", payload: m[1], approvalId: m[1] };
  }
  if ((m = text.match(/^(?:reject|cancel)\s*[:\s]\s*(appr_[A-Za-z0-9_-]+)$/i))) {
    return { intent: "approval_reject", payload: m[1], approvalId: m[1] };
  }
  if (pendingApprovals.length > 0) {
    if (/^(?:응|네|예|좋아|오케이|ok)?\s*(?:승인|등록해줘|반영해줘|진행해줘|확정해줘|승인해줘|승인해|등록해)$/i.test(text)) {
      return {
        intent: "approval_confirm",
        payload: pendingApprovals[0].id,
        approvalId: pendingApprovals[0].id,
        resolvedFromContext: true
      };
    }
    if (/^(?:아니|아니오|취소|거절|취소해줘|취소해|안\s*할래|등록\s*취소)$/i.test(text)) {
      return {
        intent: "approval_reject",
        payload: pendingApprovals[0].id,
        approvalId: pendingApprovals[0].id,
        resolvedFromContext: true
      };
    }
  }

  // 3. Multi-turn pronoun/anaphora resolution ("방금 거 메모해줘", "그거 할 일로 등록해줘", "그거 아이디어로 저장")
  if (/(?:방금\s*(?:말한\s*)?거|그거|이거|아까\s*거)/.test(text)) {
    const prevUser = extractLastUserUtterance(recentMessages);
    if (prevUser) {
      if (/(?:아이디어)/.test(text) && /(?:저장|기록|남겨|메모)/.test(text)) {
        return {
          intent: "idea_save",
          payload: prevUser,
          tags: extractHashtags(prevUser),
          resolvedFromContext: true
        };
      }
      if (/(?:메모)/.test(text) && /(?:저장|기록|남겨|해줘|해둬)/.test(text)) {
        return {
          intent: "memo_save",
          payload: prevUser,
          tags: extractHashtags(prevUser),
          resolvedFromContext: true
        };
      }
      if (/(?:할\s*일|투두|todo)/i.test(text) && /(?:등록|추가|넣어|만들어)/.test(text)) {
        return {
          intent: "task_create_candidate",
          payload: prevUser,
          extracted: { title: prevUser.slice(0, 120), dueDate: toKstDate(nowMs), priority: "normal" },
          resolvedFromContext: true
        };
      }
    }
  }

  // 4. Notification commands & natural reminders (M2-04)
  if (/^(?:\/알림목록|알림\s*목록|예약된\s*알림(?:\s*보여줘)?)$/i.test(text)) {
    return { intent: "notification_list", payload: "" };
  }
  if ((m = text.match(/^(?:\/알림취소|알림\s*취소)\s*(ntf_[A-Za-z0-9_-]+)?$/i))) {
    return { intent: "notification_cancel", payload: m[1] || "", notificationId: m[1] || null };
  }
  if ((m = text.match(/^(?:\/알림연기|알림\s*연기)\s*(ntf_[A-Za-z0-9_-]+)?\s*(\d{1,3})?분?$/i))) {
    return {
      intent: "notification_snooze",
      payload: m[1] || "",
      notificationId: m[1] || null,
      minutes: Number(m[2] || 10)
    };
  }
  if ((m = text.match(/(?:\/알림\s+)?(\d{1,3})\s*분\s*(?:뒤|후)(?:에)?\s*(.+?)(?:\s*(?:알림|리마인드|알려줘|맞춰줘|예약해줘|예약))+$/i))) {
    const minutes = Math.min(Math.max(1, Number(m[1])), 1440);
    const body = m[2].trim();
    return {
      intent: "notification_create",
      payload: body,
      extracted: {
        title: body.slice(0, 60),
        body,
        delayMinutes: minutes,
        scheduledAtIso: new Date(nowMs + minutes * 60 * 1000).toISOString()
      }
    };
  }
  if ((m = text.match(/^\/알림\s+(\d{1,3})분?\s+(.+)$/i))) {
    const minutes = Math.min(Math.max(1, Number(m[1])), 1440);
    const body = m[2].trim();
    return {
      intent: "notification_create",
      payload: body,
      extracted: {
        title: body.slice(0, 60),
        body,
        delayMinutes: minutes,
        scheduledAtIso: new Date(nowMs + minutes * 60 * 1000).toISOString()
      }
    };
  }

  // 5. Natural Schedule Registration Candidate (M2-02 — NEVER auto-registers, creates approval card!)
  const timeInfo = extractTimeRange(text);
  if (
    timeInfo &&
    /(?:일정|예약|약속|미팅|회의|잡아|등록|추가|넣어)/.test(text) &&
    !/(?:알려줘|뭐\s*있|조회|보여줘|목록)/.test(text)
  ) {
    const dateInfo = extractDateHint(text, nowMs);
    const cleanedSummary = text
      .replace(timeInfo.matched, "")
      .replace(/(?:오늘|내일|모레|\d{1,2}월\s*\d{1,2}일)/g, "")
      .replace(/(?:에|일정|추가해줘|등록해줘|잡아줘|넣어줘|추가|등록|잡아|해줘)\s*$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return {
      intent: "schedule_create_candidate",
      payload: cleanedSummary || text,
      extracted: {
        summary: cleanedSummary || text,
        dateKst: dateInfo.dateKst,
        start: timeInfo.start,
        end: timeInfo.end
      }
    };
  }

  // 6. Natural Task Registration Candidate (M2-02 — creates approval card!)
  if (
    /(?:할\s*일|할일|투두|todo)/i.test(text) &&
    /(?:추가|등록|넣어|만들어|올려)/.test(text) &&
    !/(?:알려줘|뭐\s*있|조회|보여줘|목록)/.test(text)
  ) {
    const dateInfo = extractDateHint(text, nowMs);
    const priority = /(?:급해|중요|긴급|우선|꼭)/.test(text) ? "high" : "normal";
    const cleanedTitle = text
      .replace(/(?:오늘까지|내일까지|오늘|내일|모레)/g, "")
      .replace(/(?:할\s*일로?|할일로?|투두로?|todo로?)\s*(?:추가해줘|등록해줘|넣어줘|만들어줘|추가|등록|넣어|올려줘)?/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    return {
      intent: "task_create_candidate",
      payload: cleanedTitle || text,
      extracted: {
        title: cleanedTitle || text,
        dueDate: dateInfo.dateKst,
        priority
      }
    };
  }

  // 7. Natural Memo / Idea Quick Capture & Search (M2-03)
  if ((m = text.match(/^(.+?)\s*(?:메모해줘|메모해둬|메모\s*저장해줘)$/i))) {
    return { intent: "memo_save", payload: m[1].trim(), tags: extractHashtags(m[1]) };
  }
  if ((m = text.match(/^아이디어(?:\s*떠올랐어|\s*메모)?\s*[:：]?\s*(.+)$/i))) {
    return { intent: "idea_save", payload: m[1].trim(), tags: extractHashtags(m[1]) };
  }
  if ((m = text.match(/^(.+?)\s*(?:메모\s*찾아줘|메모\s*검색해줘|메모\s*보여줘)$/i))) {
    return { intent: "memo_search", payload: m[1].trim() };
  }

  // 8. Natural Briefing / Schedule / Task / Goal / Decompose / Recovery / Memory Lookup
  if (/(?:내일)\s*브리핑/.test(text)) {
    return { intent: "briefing", payload: "", dateKst: toKstDate(nowMs, 1) };
  }
  if (/(?:아침|오늘|일일)\s*브리핑/.test(text)) {
    return { intent: "briefing", payload: "" };
  }
  if (/(?:목표|시작\s*이유)/.test(text) && /(?:알려|보여|뭐|목록|조회|확인|회상)/.test(text)) {
    return { intent: "goal_list", payload: "" };
  }
  if ((m = text.match(/^(.+?)\s*(?:쪼개줘|분해해줘|작은\s*행동으로\s*나눠줘)$/i))) {
    return { intent: "task_decompose", payload: m[1].trim() };
  }
  if (/우선순위/.test(text) && /(?:알려|정리|보여|추천)/.test(text)) {
    return { intent: "task_prioritize", payload: "" };
  }
  if (/(?:오늘|내)\s*일정/.test(text) && /(?:알려|뭐|보여|조회|확인|있어)/.test(text)) {
    return { intent: "schedule_list", payload: "" };
  }
  if (/(?:할\s*일|할일|투두)/.test(text) && /(?:알려|뭐|보여|조회|확인|목록|있어)/.test(text)) {
    return { intent: "task_list", payload: "" };
  }
  if (/(?:다시\s*시작|중단된|어디까지\s*했|재시작)/.test(text)) {
    return { intent: "recovery_hint", payload: "" };
  }
  if ((m = text.match(/기억(?:에서)?\s+(.+?)\s*(?:찾아줘|검색해줘|알려줘|보여줘)$/i))) {
    return { intent: "memory_search", payload: m[1].trim() };
  }
  if (/(?:기억해\?|기억나\?|내\s+목표|내\s+취향|내가\s+좋아하는|내가\s+선호하는)/.test(text)) {
    const query = text
      .replace(/(?:기억해\?|기억나\?|알려줘|뭐였지\??|뭐야\??|내가|내)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return { intent: "memory_search", payload: query || text };
  }

  return { intent: "general", payload: text };
}

/**
 * Deterministic 6-category classifier for owner life/work memories (₩0).
 */
export function inferMemoryCategory(rawText) {
  const text = String(rawText ?? "").trim();
  if (!text) return "profile_preference";

  if (
    /(?:복용약|처방약|약\s*(?:먹|복용|바꿨|줄였|늘렸|끊|시작)|영양제|병원|진료|진단|증상|정신건강|우울|불안|공황|adhd|불면|수면\s*(?:패턴|시간|부족)|상담|치료|알레르기|부작용|두통|컨디션)/i.test(
      text
    )
  ) {
    return "health_medication";
  }

  if (
    /(?:생활비|예산|저축|비상금|월세|고정비|식비|카드값|적금|청약|지출|수입|월급|재정|소비\s*습관|대출\s*상환|투자\s*목표)/i.test(
      text
    )
  ) {
    return "finance";
  }

  if (
    /(?:엄마|어머니|아빠|아버지|부모님|동생|형|오빠|누나|언니|가족|친구|연인|남자친구|여자친구|배우자|동료|반려동물|강아지|고양이)/.test(
      text
    )
  ) {
    return "family_relationship";
  }

  if (
    /(?:프로젝트|개발|코딩|cloudflare|worker|github|피그마|figma|sonseo|서버|배포|api|데이터베이스|시트\s*연동)/i.test(
      text
    )
  ) {
    return "project_dev";
  }

  if (/(?:목표|공부|자격증|시험|취업|이직|업무|포트폴리오|학습|마감|루틴)/.test(text)) {
    return "work_study_goal";
  }

  return "profile_preference";
}

function buildAutoCandidate({ category, attribute, value, referenceLabel }) {
  return {
    category,
    subject: "self",
    attribute,
    value: String(value || "").trim().slice(0, 300),
    fact_type: "user_stated_fact",
    confirmation_status: "unconfirmed",
    source: {
      provider: "user_manual",
      surface: "sonseo_chat",
      origin_type: "user_direct_statement",
      reference_label: referenceLabel
    }
  };
}

/**
 * M2-06 Automatic Memory Candidate Extractor from Natural Conversation.
 * Always produces `confirmation_status: "unconfirmed"` candidates (pending review only).
 * Covers all 6 life/work categories at ₩0 without external AI calls.
 */
export function extractMemoryCandidatesFromText(rawText) {
  const text = String(rawText ?? "").trim();
  if (!text || text.startsWith("/") || text.length < 6) {
    return [];
  }
  // Skip pure questions so casual queries don't spam candidates
  const isPureQuestion = /[?？]\s*$/.test(text) && !/^(?:이건\s*)?기억해\s*(?:둬|줘)/i.test(text);
  if (isPureQuestion) {
    return [];
  }

  const candidates = [];
  const seenKey = new Set();
  const pushUnique = (cand) => {
    const sig = `${cand.category}::${cand.value}`;
    if (!cand.value || seenKey.has(sig)) return;
    seenKey.add(sig);
    candidates.push(cand);
  };

  let m;

  // 1. Explicit "기억해둬/기억해줘: ..." -> auto-classify into best of 6 categories
  if ((m = text.match(/^(?:이건\s*)?기억해\s*(?:둬|줘)\s*[:：]?\s*(.+)$/i))) {
    const val = m[1].trim();
    pushUnique(
      buildAutoCandidate({
        category: inferMemoryCategory(val),
        attribute: "chat_remembered_note",
        value: val,
        referenceLabel: "Chat Auto-Extracted Candidate"
      })
    );
    return candidates;
  }

  // 2. Goal statements: "내 목표는 ... 야/입니다", "올해/이번달 목표는 ..."
  if ((m = text.match(/(?:내|나의|제|올해|이번\s*달|장기)\s*목표는\s+(.{3,200}?)(?:이야|야|입니다|이에요|예요|\.)?$/i))) {
    pushUnique(
      buildAutoCandidate({
        category: "work_study_goal",
        attribute: "stated_goal",
        value: m[1].trim(),
        referenceLabel: "Chat Auto-Extracted Goal"
      })
    );
  }

  // 3. Health / mental health / medication statements
  if (
    /(?:복용약|처방약|약\s*(?:먹|복용|바꿨|줄였|늘렸|끊|시작)|영양제|병원|진료|진단|정신건강|우울|불안|공황|adhd|불면|수면|상담|알레르기|부작용)/i.test(
      text
    ) &&
    /(?:먹고|먹기|복용|다니고|다녀|받았|바꿨|줄였|늘렸|시작|있어|있습니다|심해|편이야|겪고|주의|피해야|챙겨)/.test(text)
  ) {
    pushUnique(
      buildAutoCandidate({
        category: "health_medication",
        attribute: "stated_health_note",
        value: text,
        referenceLabel: "Chat Auto-Extracted Health"
      })
    );
  }

  // 4. General finance statements (bank accounts/cards/passwords still hard-blocked downstream!)
  if (
    /(?:생활비|예산|저축|비상금|월세|고정비|식비|적금|지출|수입|월급|재정)/.test(text) &&
    /(?:\d+\s*(?:만\s*원|원|%)|모으|줄이|유지|목표|나가|쓰고|잡았|계획|정했)/.test(text)
  ) {
    pushUnique(
      buildAutoCandidate({
        category: "finance",
        attribute: "stated_finance_note",
        value: text,
        referenceLabel: "Chat Auto-Extracted Finance"
      })
    );
  }

  // 5. Family / relationship statements
  if (
    /(?:엄마|어머니|아빠|아버지|부모님|동생|형|오빠|누나|언니|가족|친구|연인|남자친구|여자친구|배우자|반려동물|강아지|고양이)/.test(
      text
    ) &&
    /(?:생일|좋아해|싫어해|살아|같이|중요해|조심|연락|약속|키워|키우고|챙겨|선물|편이야)/.test(text)
  ) {
    pushUnique(
      buildAutoCandidate({
        category: "family_relationship",
        attribute: "stated_relationship_note",
        value: text,
        referenceLabel: "Chat Auto-Extracted Relationship"
      })
    );
  }

  // 6. Project / dev statements
  if (
    /(?:프로젝트|개발|sonseo|cloudflare|worker|피그마|figma|앱|웹)/i.test(text) &&
    /(?:사용해|쓰고\s*있어|진행\s*중|스택은|구조는|기준이야|방식으로|운영\s*중)/.test(text)
  ) {
    pushUnique(
      buildAutoCandidate({
        category: "project_dev",
        attribute: "stated_project_note",
        value: text,
        referenceLabel: "Chat Auto-Extracted Project"
      })
    );
  }

  // 7. Preference / habit statements: "나는 ... 선호해 / 좋아해 / 싫어해 / 안 마셔"
  if (
    candidates.length === 0 &&
    /(?:나는|저는|내가|제가)/.test(text) &&
    /(?:선호해|선호합니다|좋아해|좋아합니다|싫어해|싫어합니다|안\s*마셔|안\s*먹어|못\s*먹어|자주\s*마셔|주로\s*써)/.test(text)
  ) {
    pushUnique(
      buildAutoCandidate({
        category: "profile_preference",
        attribute: "stated_preference",
        value: text,
        referenceLabel: "Chat Auto-Extracted Preference"
      })
    );
  }

  return candidates;
}
