import test from "node:test";
import assert from "node:assert/strict";
import { createCoreEngine, classifyNaturalIntent, extractMemoryCandidatesFromText } from "../src/index.js";
import { createSyntheticMemoryCore, createSyntheticCalendarTasks } from "../../google-bridge/src/index.js";

const OWNER = "owner@example.invalid";

test("M2-01: natural language intent classifier and multi-turn context resolution", async () => {
  const memoryCore = createSyntheticMemoryCore();
  const calendarTasks = createSyntheticCalendarTasks();
  const engine = createCoreEngine({ memoryCore, calendarTasks });

  // Natural Korean queries
  assert.equal(classifyNaturalIntent("오늘 일정 뭐 있어?").intent, "schedule_list");
  assert.equal(classifyNaturalIntent("할 일 목록 보여줘").intent, "task_list");
  assert.equal(classifyNaturalIntent("아침 브리핑 해줘").intent, "briefing");
  assert.equal(classifyNaturalIntent("어디까지 했더라 다시 시작하자").intent, "recovery_hint");
  assert.equal(classifyNaturalIntent("기억에서 보리차 찾아줘").intent, "memory_search");

  // Multi-turn pronoun reference: Turn 1 states idea -> Turn 2 says "방금 거 아이디어로 저장해줘"
  const recentMessages = [
    { role: "user", content: "모바일 앱에 집중 타이머 위젯 추가 #UX" },
    { role: "assistant", content: "기록했습니다." }
  ];
  const turn2 = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "방금 거 아이디어로 저장해줘",
    recentMessages
  });
  assert.equal(turn2.ok, true);
  assert.equal(turn2.intent, "idea_save");
  assert.equal(turn2.data.kind, "idea");
  assert.ok(turn2.data.content.includes("집중 타이머 위젯"));
  assert.deepEqual(turn2.data.tags, ["UX"]);
  assert.equal(turn2.aiCalled, false);
});

test("M2-02: schedule/task approval card creation, approve once, cancel, expiry, and duplicate protection", async () => {
  let clockMs = Date.parse("2026-11-30T06:00:00Z");
  const calendarTasks = createSyntheticCalendarTasks();
  const engine = createCoreEngine({ calendarTasks, now: () => clockMs });

  const initialEventCount = (await calendarTasks.listTodayEvents()).length;

  // 1. Natural schedule request creates PENDING approval card (0 writes to Calendar yet!)
  const req1 = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "내일 오후 3시 치과 예약 잡아줘"
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.intent, "schedule_create_candidate");
  const apprId = req1.data.approval.id;
  assert.equal(req1.data.approval.status, "pending");
  assert.equal((await calendarTasks.listTodayEvents()).length, initialEventCount);

  // 2. Duplicate identical request returns deduplicated approval card (no duplicate card)
  const reqDup = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "내일 오후 3시 치과 예약 잡아줘"
  });
  assert.equal(reqDup.data.deduplicated, true);
  assert.equal(reqDup.data.approval.id, apprId);

  // 3. Approve via natural follow-up ("응 승인해줘") -> executes once and adds event
  const approveTurn = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "응 승인해줘"
  });
  assert.equal(approveTurn.ok, true);
  assert.equal(approveTurn.intent, "approval_confirm");
  assert.equal(approveTurn.data.executed, true);
  assert.equal((await calendarTasks.listTodayEvents()).length, initialEventCount + 1);

  // 4. Replay approval on same ID is strictly rejected (409 APPROVAL_ALREADY_RESOLVED)
  const replay = await engine.approveCard({ ownerId: OWNER, approvalId: apprId });
  assert.equal(replay.ok, false);
  assert.equal(replay.code, "APPROVAL_ALREADY_RESOLVED");
  assert.equal((await calendarTasks.listTodayEvents()).length, initialEventCount + 1);

  // 5. Task registration candidate + explicit cancel -> 0 writes to Tasks
  const initialTaskCount = (await calendarTasks.listOpenTasks()).length;
  const taskReq = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "오늘까지 보고서 초안 작성 할 일 추가해줘"
  });
  assert.equal(taskReq.intent, "task_create_candidate");
  const cancelTurn = await engine.handleChatTurn({ ownerId: OWNER, message: "취소해줘" });
  assert.equal(cancelTurn.ok, true);
  assert.equal(cancelTurn.intent, "approval_reject");
  assert.equal((await calendarTasks.listOpenTasks()).length, initialTaskCount);

  // 6. Expired approval card (>10 minutes) is rejected with APPROVAL_EXPIRED (410)
  const expCard = await engine.createApprovalCard({
    ownerId: OWNER,
    actionType: "task_create",
    payload: { title: "만료 테스트 할 일", dueDate: "2026-11-30", priority: "normal" },
    idempotencyKey: "exp-card-01"
  });
  clockMs += 11 * 60 * 1000; // Advance 11 minutes
  const expAttempt = await engine.approveCard({ ownerId: OWNER, approvalId: expCard.approval.id });
  assert.equal(expAttempt.ok, false);
  assert.equal(expAttempt.status, 410);
  assert.equal(expAttempt.code, "APPROVAL_EXPIRED");
});

test("M2-03: quick capture memo/idea save with tags and keyword/tag search", async () => {
  const engine = createCoreEngine();

  const s1 = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "주말 서점 방문 계획 #생활 메모해줘"
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.intent, "memo_save");

  const s2 = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "아이디어: 아침 브리핑에 집중 타이머 버튼 넣기 #제품"
  });
  assert.equal(s2.ok, true);
  assert.equal(s2.intent, "idea_save");

  const searchByKeyword = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "서점 메모 찾아줘"
  });
  assert.equal(searchByKeyword.data.count, 1);

  const searchByTag = await engine.searchMemos({ ownerId: OWNER, query: "제품" });
  assert.equal(searchByTag.count, 1);
  assert.equal(searchByTag.items[0].kind, "idea");
});

test("M2-04: notification schedule, duplicate guard, snooze, cancel, and once-only dispatch", async () => {
  let clockMs = Date.parse("2026-11-30T06:00:00Z");
  const engine = createCoreEngine({ now: () => clockMs });

  // 1. Schedule notification via natural chat
  const n1 = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "10분 뒤 스트레칭 알림 맞춰줘"
  });
  assert.equal(n1.ok, true);
  assert.equal(n1.intent, "notification_create");
  const notifId = n1.data.notification.id;

  // 2. Duplicate schedule with same idempotencyKey returns deduplicated record
  const nDup = await engine.scheduleNotification({
    ownerId: OWNER,
    title: "물 마시기",
    body: "물 한 잔",
    delayMinutes: 5,
    idempotencyKey: "ntf-idem-water"
  });
  const nDup2 = await engine.scheduleNotification({
    ownerId: OWNER,
    title: "물 마시기",
    body: "물 한 잔",
    delayMinutes: 5,
    idempotencyKey: "ntf-idem-water"
  });
  assert.equal(nDup2.deduplicated, true);
  assert.equal(nDup2.notification.id, nDup.notification.id);

  // 3. Cancel second notification
  const cancelled = await engine.cancelNotification({ ownerId: OWNER, notificationId: nDup.notification.id });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.notification.status, "cancelled");

  // 4. Snooze first notification by +15 minutes (due at +15m from now)
  const snoozed = await engine.snoozeNotification({ ownerId: OWNER, notificationId: notifId, minutes: 15 });
  assert.equal(snoozed.ok, true);
  assert.equal(snoozed.notification.status, "snoozed");
  assert.equal(snoozed.notification.snooze_count, 1);

  // Before 15m -> 0 dispatched
  clockMs += 10 * 60 * 1000;
  const earlyDispatch = await engine.dispatchDueNotifications({ ownerId: OWNER });
  assert.equal(earlyDispatch.dispatched_count, 0);

  // At +16m -> dispatched exactly once (cancelled notification is NOT dispatched!)
  clockMs += 6 * 60 * 1000;
  const delivered = [];
  const dueDispatch = await engine.dispatchDueNotifications({
    ownerId: OWNER,
    senderFn: async (notif) => {
      delivered.push(notif.id);
      return { ok: true };
    }
  });
  assert.equal(dueDispatch.dispatched_count, 1);
  assert.deepEqual(delivered, [notifId]);

  // Repeat dispatch immediately -> 0 dispatched (no duplicate delivery!)
  const secondDispatch = await engine.dispatchDueNotifications({ ownerId: OWNER });
  assert.equal(secondDispatch.dispatched_count, 0);
});

test("M2-05 & M2-06: approved-only personalization and auto-extracted candidates stay isolated until approved", async () => {
  const memoryCore = createSyntheticMemoryCore();
  const engine = createCoreEngine({ memoryCore });

  // 1. Auto-extract candidate from natural preference statement (M2-06)
  const extracted = extractMemoryCandidatesFromText("나는 밤에 따뜻한 카모마일_M2TEST 차를 선호해");
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].confirmation_status, "unconfirmed");

  const chatPref = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "나는 밤에 따뜻한 카모마일_M2TEST 차를 선호해"
  });
  assert.equal(chatPref.ok, true);
  assert.equal(chatPref.data.extracted_candidates.length, 1);
  assert.equal(chatPref.data.extracted_candidates[0].status, "pending");

  // 2. Pending candidate MUST NOT be used in retrieval or personalization before approval (M2-05/06)
  const searchPending = await engine.searchMemory({ query: "카모마일_M2TEST" });
  assert.equal(searchPending.verified_items.length, 0);

  const chatUsingPending = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "카모마일_M2TEST 추천해줘"
  });
  assert.equal(chatUsingPending.data.approved_memory_used.length, 0);

  // 3. Confirmed memory IS used in personalization, while revoked memory is NEVER used (M2-05)
  const chatConfirmed = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "아침에 보리차 마실까?"
  });
  assert.equal(chatConfirmed.data.approved_memory_used.length, 1);
  assert.equal(chatConfirmed.data.approved_memory_used[0].memory_id, "mem_syn_003");

  const chatRevoked = await engine.handleChatTurn({
    ownerId: OWNER,
    message: "revoked_habit 알려줘"
  });
  assert.equal(chatRevoked.data.approved_memory_used.length, 0);
});

test("M2-07: access-level tier filtering and graceful search failure fallback", async () => {
  const memoryCore = createSyntheticMemoryCore();
  const engine = createCoreEngine({ memoryCore });

  // sensitive_personal fixture is hidden at personal & non_sensitive tiers
  const atPersonal = await engine.searchMemory({ query: "건강검진", maxSensitivity: "personal" });
  assert.equal(atPersonal.ok, true);
  assert.equal(atPersonal.verified_items.length, 0);
  assert.equal(atPersonal.access_control.denied_by_access_level_count, 1);

  const atNonSens = await engine.searchMemory({ query: "보리차", maxSensitivity: "non_sensitive" });
  assert.equal(atNonSens.ok, true);
  assert.equal(atNonSens.verified_items.length, 0);
  assert.equal(atNonSens.access_control.denied_by_access_level_count, 1);

  // Prohibited tier & external_ai personal tier are denied fail-closed
  const atProhibited = await engine.searchMemory({ query: "합성", maxSensitivity: "prohibited" });
  assert.equal(atProhibited.ok, false);
  assert.equal(atProhibited.code, "ACCESS_LEVEL_DENIED");

  const atExternalPersonal = await engine.searchMemory({
    query: "보리차",
    maxSensitivity: "personal",
    targetSurface: "external_ai"
  });
  assert.equal(atExternalPersonal.ok, false);
  assert.equal(atExternalPersonal.code, "EXTERNAL_SENSITIVE_ACCESS_DENIED");

  // Search failure fallback when memoryCore throws
  const failingEngine = createCoreEngine({
    memoryCore: {
      async retrieveContext() {
        throw new Error("SIMULATED_STORAGE_OUTAGE_INTERNAL_DETAIL");
      },
      async createCandidate() {
        return { ok: false, code: "STORAGE_DOWN", candidate: null };
      }
    }
  });
  const failSearch = await failingEngine.searchMemory({ query: "보리차" });
  assert.equal(failSearch.ok, false);
  assert.equal(failSearch.degraded, true);
  assert.equal(failSearch.code, "MEMORY_SEARCH_FAILED_FALLBACK");

  const failChat = await failingEngine.handleChatTurn({
    ownerId: OWNER,
    message: "오늘 기분이 어때"
  });
  assert.equal(failChat.ok, true);
  assert.equal(failChat.degraded, true);
  assert.equal(failChat.fallbackCode, "MEMORY_SEARCH_FAILED_FALLBACK");
  assert.equal(failChat.reply.includes("SIMULATED_STORAGE_OUTAGE_INTERNAL_DETAIL"), false);

  // H-2 regressions: malformed retrieveContext shape + throwing createCandidate during M2-06 auto-extraction
  const malformedEngine = createCoreEngine({
    memoryCore: {
      async retrieveContext() {
        return { ok: true, internalSecret: "SHOULD_NOT_LEAK" };
      },
      async createCandidate() {
        throw new Error("CANDIDATE_STORE_CRASH_SECRET");
      }
    }
  });
  const malformedSearch = await malformedEngine.searchMemory({ query: "보리차" });
  assert.equal(malformedSearch.ok, false);
  assert.equal(malformedSearch.code, "MEMORY_SEARCH_FAILED_FALLBACK");
  assert.equal(JSON.stringify(malformedSearch).includes("SHOULD_NOT_LEAK"), false);

  const malformedChat = await malformedEngine.handleChatTurn({
    ownerId: OWNER,
    message: "나는 아침에 보리차를 선호해"
  });
  assert.equal(malformedChat.ok, true);
  assert.equal(malformedChat.degraded, true);
  assert.equal(malformedChat.reply.includes("CANDIDATE_STORE_CRASH_SECRET"), false);

  // M-3 & L-3 regressions: offset scheduled_at canonicalizes to UTC & throwing senderFn doesn't abort batch
  const schedEngine = createCoreEngine({ now: () => Date.parse("2026-11-30T06:00:00Z") });
  const offsetNotif = await schedEngine.scheduleNotification({
    ownerId: OWNER,
    title: "KST 오프셋 알림",
    scheduledAtIso: "2026-11-30T15:00:00+09:00",
    idempotencyKey: "kst-offset-01"
  });
  assert.equal(offsetNotif.notification.scheduled_at, "2026-11-30T06:00:00.000Z");

  await schedEngine.scheduleNotification({
    ownerId: OWNER,
    title: "두 번째 알림",
    scheduledAtIso: "2026-11-30T06:00:00Z",
    idempotencyKey: "kst-offset-02"
  });

  let callIdx = 0;
  const batchRes = await schedEngine.dispatchDueNotifications({
    ownerId: OWNER,
    senderFn: async () => {
      callIdx += 1;
      if (callIdx === 1) throw new Error("transient push error");
      return { ok: true };
    }
  });
  assert.equal(batchRes.dispatched_count, 2);
  assert.equal(batchRes.deliveries[0].status, "delivery_exception");
  assert.equal(batchRes.deliveries[1].status, "delivered");
});

test("M2-06 expanded 6-category auto-extraction routes health, finance, relationship, project, goal, preference to pending candidates", () => {
  const health = extractMemoryCandidatesFromText("아침 식후 처방약 1정 복용 중이고 수면 부족이 심해");
  assert.equal(health.length, 1);
  assert.equal(health[0].category, "health_medication");
  assert.equal(health[0].confirmation_status, "unconfirmed");

  const finance = extractMemoryCandidatesFromText("월 생활비 예산 80만원 유지하고 비상금 200만원 모으기 목표");
  assert.equal(finance.some((c) => c.category === "finance"), true);

  const rel = extractMemoryCandidatesFromText("엄마 생일은 매운 음식을 싫어해 조심해서 챙겨야 해");
  assert.equal(rel.some((c) => c.category === "family_relationship"), true);

  const proj = extractMemoryCandidatesFromText("SONSEO 프로젝트는 Cloudflare Worker 구조로 운영 중");
  assert.equal(proj.some((c) => c.category === "project_dev"), true);

  const explicitHealth = extractMemoryCandidatesFromText("기억해둬: 저녁에 마그네슘 영양제 챙겨 먹기");
  assert.equal(explicitHealth.length, 1);
  assert.equal(explicitHealth[0].category, "health_medication");

  // Pure questions must not create pending candidates
  const question = extractMemoryCandidatesFromText("오늘 생활비 예산 얼마 남았어?");
  assert.equal(question.length, 0);
});
