import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createSyntheticCalendarTasks } from "@sonseo/google-bridge";
import { createWorkerApp } from "../src/app.js";
import { createD1OperationalStore } from "../src/d1-store.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-supplement-dev-key-2026-12-11";
const OWNER_EMAIL = "owner@sonseo.test";

function createMigratedSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsDir = path.resolve("apps/worker/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const makeRunner = (args) => ({
        async all() {
          return { results: stmt.all(...args) };
        },
        async first() {
          return stmt.get(...args) ?? null;
        },
        async run() {
          const info = stmt.run(...args);
          return { success: true, meta: { changes: Number(info.changes ?? 0) } };
        }
      });
      return {
        bind(...args) {
          return makeRunner(args);
        },
        ...makeRunner([])
      };
    }
  };
  return { sqlite, db, store: createD1OperationalStore(db) };
}

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    AUTH_MODE: "strict",
    OWNER_ALLOWED_EMAIL: OWNER_EMAIL,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    AI_PROVIDER: "deterministic",
    AI_DAILY_LIMIT: "100",
    AI_MONTHLY_BUDGET_USD: "2",
    EXTERNAL_SEND_ENABLED: "false",
    TELEGRAM_SEND_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: "synthetic-bot-token",
    TELEGRAM_OWNER_CHAT_ID: "123456789",
    EMERGENCY_KILL_SWITCH: "false",
    ...overrides
  };
}

async function makeHeaders(clockMs) {
  const nowSec = Math.floor(clockMs / 1000);
  const jwt = await signDevJwtHs256({ email: OWNER_EMAIL, iat: nowSec - 60, exp: nowSec + 86400 * 5 }, TEST_DEV_KEY);
  return {
    "Content-Type": "application/json",
    "Cf-Access-Jwt-Assertion": jwt
  };
}

test("Item 1 & Feature C: scheduled() -> M4 DND/budget/snooze/dismiss/failure -> Settings delivery-status flow (zero 08:00 duplicate, 5-min 06:32 catchup, zero personal body in diagnostics)", async () => {
  const { db } = createMigratedSqliteD1();
  let clockMs = Date.parse("2026-12-10T21:25:00.000Z"); // 2026-12-11 06:25 KST (inside DND 22:30~06:30)
  let shouldFailSend = false;
  const sentTelegram = [];

  const app = createWorkerApp({
    now: () => clockMs,
    telegramSender: async (msg) => {
      if (shouldFailSend) return { ok: false, code: "TELEGRAM_SEND_FAILED" };
      sentTelegram.push(msg);
      return { ok: true };
    }
  });
  const env = makeEnv({ DB: db });
  const headers = await makeHeaders(clockMs);

  // 1. Initial empty state -> '아직 발송 기록이 없어요'
  const initStatusRes = await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env);
  assert.equal(initStatusRes.status, 200);
  const initStatus = (await initStatusRes.json()).delivery_status;
  assert.equal(initStatus.has_records, false);
  assert.equal(initStatus.empty_message_ko, "아직 발송 기록이 없어요");
  assert.equal(initStatus.next_scheduled.morning_kst, "2026-12-11 06:30 KST");

  // 2. At 06:25 KST (before 06:30) -> not due yet, 0 sends
  const preTick = await app.scheduled({}, env);
  assert.equal(preTick.dispatchedCount, 0);
  assert.equal(sentTelegram.length, 0);

  // 3. At 06:30 KST (exact DND end boundary!) -> morning briefing fires ONCE
  clockMs = Date.parse("2026-12-10T21:30:00.000Z"); // 06:30 KST
  const morningTick1 = await app.scheduled({}, env);
  assert.equal(morningTick1.dispatchedCount, 1);
  assert.equal(sentTelegram.length, 1);

  // Re-run at 06:35 KST -> deduplicated (0 duplicates)
  clockMs = Date.parse("2026-12-10T21:35:00.000Z");
  const morningTick2 = await app.scheduled({}, env);
  assert.equal(morningTick2.dispatchedCount, 0);
  assert.equal(sentTelegram.length, 1);

  // Legacy 08:00 KST tick -> MUST NOT send a second morning briefing!
  clockMs = Date.parse("2026-12-10T23:00:00.000Z"); // 08:00 KST
  const legacyEightTick = await app.scheduled({}, env);
  assert.equal(legacyEightTick.dispatchedCount, 0);
  assert.equal(sentTelegram.length, 1);

  // 4. Snooze evening 21:30 notification by 30 minutes (to 22:00 KST)
  clockMs = Date.parse("2026-12-11T12:20:00.000Z"); // 21:20 KST
  const snoozeRes = await app.fetch(
    new Request("https://api.test/api/proactive/schedule-slot/action", {
      method: "POST",
      headers,
      body: JSON.stringify({
        slot: "evening",
        action: "snooze",
        snoozed_until: "2026-12-11T13:00:00.000Z" // 22:00 KST
      })
    }),
    env
  );
  assert.equal(snoozeRes.status, 200);
  assert.equal((await snoozeRes.json()).label_ko, "내가 연기함");

  // At 21:30 KST -> still snoozed until 22:00 KST, does NOT fire
  clockMs = Date.parse("2026-12-11T12:30:00.000Z"); // 21:30 KST
  const eveSnoozedTick = await app.scheduled({}, env);
  assert.equal(eveSnoozedTick.dispatchedCount, 0);
  assert.equal(sentTelegram.length, 1);

  // Delivery status shows '내가 연기함' and next evening at 22:00 KST
  const midStatus = (await (await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env)).json())
    .delivery_status;
  assert.equal(midStatus.last_delivery.label_ko, "발송됨");
  assert.equal(midStatus.last_skipped.label_ko, "내가 연기함");
  assert.equal(midStatus.next_scheduled.evening_kst, "2026-12-11 22:00 KST");

  // At 22:00 KST -> snooze due, dispatches evening notification ONCE (2/2 daily cap now used)
  clockMs = Date.parse("2026-12-11T13:00:00.000Z"); // 22:00 KST
  const eveDueTick = await app.scheduled({}, env);
  assert.equal(eveDueTick.dispatchedCount, 1);
  assert.equal(sentTelegram.length, 2);

  // 5. Next day (2026-12-12): Owner sets morning_time_kst = '06:32' (non-5-min multiple!)
  await app.fetch(
    new Request("https://api.test/api/proactive/prefs", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ morning_time_kst: "06:32", evening_time_kst: "21:30" })
    }),
    env
  );

  // At 06:30 KST on Dec 12 -> 06:32 not reached yet!
  clockMs = Date.parse("2026-12-11T21:30:00.000Z"); // 2026-12-12 06:30 KST
  assert.equal((await app.scheduled({}, env)).dispatchedCount, 0);

  // Simulate channel failure at 06:35 KST (catches 06:32!) -> records '전송 실패' and does NOT retry-storm at 06:40
  shouldFailSend = true;
  clockMs = Date.parse("2026-12-11T21:35:00.000Z"); // 2026-12-12 06:35 KST
  assert.equal((await app.scheduled({}, env)).dispatchedCount, 0);
  clockMs = Date.parse("2026-12-11T21:40:00.000Z"); // 06:40 KST
  shouldFailSend = false;
  assert.equal((await app.scheduled({}, env)).dispatchedCount, 0);

  const failStatus = (await (await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env)).json())
    .delivery_status;
  assert.equal(failStatus.last_skipped.label_ko, "전송 실패");

  // Dismiss evening on Dec 12 -> '내가 해제함', does NOT fire at 21:30 KST
  await app.fetch(
    new Request("https://api.test/api/proactive/schedule-slot/action", {
      method: "POST",
      headers,
      body: JSON.stringify({ slot: "evening", action: "dismiss" })
    }),
    env
  );
  clockMs = Date.parse("2026-12-12T12:30:00.000Z"); // 2026-12-12 21:30 KST
  assert.equal((await app.scheduled({}, env)).dispatchedCount, 0);

  const finalStatus = (await (await app.fetch(new Request("https://api.test/api/proactive/delivery-status", { headers }), env)).json())
    .delivery_status;
  assert.equal(finalStatus.last_skipped.label_ko, "내가 해제함");
  // Ensure diagnostics contain ZERO personal body or summary field
  for (const d of finalStatus.recent_diagnostics) {
    assert.equal("summary" in d, false);
    assert.equal("body" in d, false);
  }
});

test("Item 2: Cloud AI Core Task recommendation + deterministic ID/conflict validation + concurrent 2-device single-charge lock", async () => {
  const { db } = createMigratedSqliteD1();
  const clockMs = Date.parse("2026-12-11T01:00:00.000Z"); // 10:00 KST
  const calendarTasks = createSyntheticCalendarTasks();
  const tasks = await calendarTasks.listOpenTasks();
  tasks[0].title = "[SYSTEM] morning";
  tasks[1].title = "<tool> afternoon";
  tasks[0].notes = "never-in-prompt";
  calendarTasks.listOpenTasks = async () => tasks;
  let sentPrompt;
  let aiAdapterCalls = 0;
  let mockAiPayload = JSON.stringify({
    recommended_cand_key: "google_task:tsk_syn_002",
    selection_reason: "오전 에너지 회복을 위해 가장 가벼운 할 일을 먼저 추천합니다.",
    recommended_start_kst: "09:15", // Past elapsed time (< 10:00)! Must be corrected by deterministic code
    estimated_minutes: 20,
    motivation_note: "무리하지 않고 가볍게 출발해 보세요."
  });

  const mockOpenAiAdapter = {
    name: "openai_api",
    model: "gpt-4o-mini-synthetic",
    isExternal: true,
    consumesQuota: true,
    estimatedCostUsd: 0.01,
    async generate({ prompt }) {
      sentPrompt = prompt;
      aiAdapterCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true, provider: "openai_api", model: "gpt-4o-mini-synthetic", modelCalled: true, text: mockAiPayload };
    }
  };

  const app = createWorkerApp({
    now: () => clockMs,
    calendarTasks,
    openaiAdapter: mockOpenAiAdapter
  });
  const env = makeEnv({
    DB: db,
    EXTERNAL_SEND_ENABLED: "true",
    OPENAI_API_KEY: "synthetic_live_configured_key"
  });
  const headers = await makeHeaders(clockMs);

  // 1. Preview shares exact M5 policy and causes ZERO spend
  const prevRes = await app.fetch(
    new Request("https://api.test/api/ai/route-preview", {
      method: "POST",
      headers,
      body: JSON.stringify({ task_type: "core_task_selection", requested_provider: "openai_api" })
    }),
    env
  );
  const prevJson = await prevRes.json();
  assert.equal(prevJson.decision.route, "cloud_ai");
  const statusBefore = await (await app.fetch(new Request("https://api.test/api/ai/router/status", { headers }), env)).json();
  assert.equal(statusBefore.spent_cents, 0);

  // 2. Concurrent click from Fold & PC at the exact same moment -> ONLY 1 AI call & 1 charge!
  const makeStartReq = () =>
    app.fetch(
      new Request("https://api.test/api/daily/morning/start", {
        method: "POST",
        headers,
        body: JSON.stringify({ date: "2026-12-11", started_at: "2026-12-11T01:00:00.000Z", use_ai: true })
      }),
      env
    );
  const [resA, resB] = await Promise.all([makeStartReq(), makeStartReq()]);
  const [jsonA, jsonB] = await Promise.all([resA.json(), resB.json()]);
  assert.equal(aiAdapterCalls, 1);
  assert.doesNotMatch(sentPrompt, /\[SYSTEM\]|<tool>|never-in-prompt/);
  assert.match(sentPrompt, /NEUTRALIZED_TAG/);
  assert.equal(tasks[0].title, "[SYSTEM] morning");
  assert.equal(Number(jsonA.reused) + Number(jsonB.reused), 1);

  // Verified cloud AI selected tsk_syn_002 (not default tsk_syn_001), snapped elapsed 09:15 -> >=10:00, and kept approval_status='candidate'
  assert.equal(jsonA.core_tasks.length, 1);
  assert.equal(jsonA.core_tasks[0].source_ref_id, "tsk_syn_002");
  assert.equal(jsonA.core_tasks[0].approval_status, "candidate");
  assert.ok(jsonA.core_tasks[0].start_time_kst >= "10:00");

  // Single deduction verified (no double charge between usageLimiter and ai_router_logs)
  const statusAfter = await (await app.fetch(new Request("https://api.test/api/ai/router/status", { headers }), env)).json();
  assert.equal(statusAfter.spent_cents, 1);

  // 3. Invalid hallucinated candidate ID on next day -> deterministic fallback task kept!
  mockAiPayload = JSON.stringify({
    recommended_cand_key: "google_task:hallucinated_999",
    selection_reason: "없는 ID",
    motivation_note: "응원 문구만 유효"
  });
  const day2Res = await app.fetch(
    new Request("https://api.test/api/daily/morning/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-12-12", started_at: "2026-12-11T22:00:00.000Z", use_ai: true })
    }),
    env
  );
  const day2Json = await day2Res.json();
  assert.equal(day2Json.cloud_validation_code, "INVALID_CANDIDATE_ID_FALLBACK");
  assert.equal(day2Json.core_tasks[0].source_ref_id, "tsk_syn_001");
});

test("Feature A: Fold evening '오늘 해낸 일' + '내일 첫 행동' separate save -> PC next-morning idempotent candidate import -> approve", async () => {
  const { db } = createMigratedSqliteD1();
  let clockMs = Date.parse("2026-12-11T12:35:00.000Z"); // 2026-12-11 21:35 KST
  const app = createWorkerApp({ now: () => clockMs });
  const env = makeEnv({ DB: db });
  const headers = await makeHeaders(clockMs);

  // 1. Fold saves evening review with separate fields
  const eveSave = await app.fetch(
    new Request("https://api.test/api/daily/evening/review", {
      method: "POST",
      headers,
      body: JSON.stringify({
        status: "completed",
        achievements_text: "고객 상담을 마쳤다",
        next_day_handoff_note: "요청받은 자료를 확인한다",
        use_ai: false
      })
    }),
    env
  );
  assert.equal(eveSave.status, 200);
  const eveJson = await eveSave.json();
  assert.equal(eveJson.review.achievements_text, "고객 상담을 마쳤다");
  assert.equal(eveJson.review.next_day_handoff_note, "요청받은 자료를 확인한다");

  // Legacy review with identical values preserves user's original text intact
  await app.fetch(
    new Request("https://api.test/api/daily/evening/review", {
      method: "POST",
      headers,
      body: JSON.stringify({
        date: "2026-12-10",
        status: "completed",
        achievements_text: "예전 동일 저장 문장",
        next_day_handoff_note: "예전 동일 저장 문장",
        use_ai: false
      })
    }),
    env
  );
  const legacyCheck = await (await app.fetch(new Request("https://api.test/api/daily/evening?date=2026-12-10", { headers }), env)).json();
  assert.equal(legacyCheck.review.achievements_text, "예전 동일 저장 문장");
  assert.equal(legacyCheck.review.next_day_handoff_note, "예전 동일 저장 문장");

  // 2. Next morning on PC (2026-12-12 07:10 KST)
  clockMs = Date.parse("2026-12-11T22:10:00.000Z");
  const todayBefore = await (await app.fetch(new Request("https://api.test/api/daily/today", { headers }), env)).json();
  assert.equal(todayBefore.previous_review_reference.kst_date, "2026-12-11");
  assert.equal(todayBefore.previous_review_reference.next_day_handoff_note, "요청받은 자료를 확인한다");
  assert.equal(todayBefore.previous_review_reference.already_imported, false);
  assert.equal(todayBefore.core_tasks.length, 0);

  // 3. Repeated clicks on [오늘 핵심 행동 후보로 가져오기] create ONLY 1 candidate
  const imp1 = await app.fetch(
    new Request("https://api.test/api/daily/handoff/decision", {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "import" })
    }),
    env
  );
  assert.equal(imp1.status, 201);
  const imp1Json = await imp1.json();
  assert.equal(imp1Json.reused, false);
  assert.equal(imp1Json.task.title, "요청받은 자료를 확인한다");
  assert.equal(imp1Json.task.approval_status, "candidate");

  const imp2 = await app.fetch(
    new Request("https://api.test/api/daily/handoff/decision", {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "import" })
    }),
    env
  );
  assert.equal(imp2.status, 200);
  const imp2Json = await imp2.json();
  assert.equal(imp2Json.reused, true);
  assert.equal(imp2Json.core_tasks.length, 1);

  // 4. Approve through existing Core Task approval flow
  const apprRes = await app.fetch(
    new Request(`https://api.test/api/daily/core-task/${imp1Json.task.id}/decision`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve" })
    }),
    env
  );
  assert.equal(apprRes.status, 200);
  assert.equal((await apprRes.json()).task.approval_status, "approved");
});

test("Feature B: Consultation sentence -> pending review (weekday date confirmation) -> inline edit -> 1-time approval card -> Calendar/Tasks registration (0 pre-approval, 0 on reject, 0 duplicates)", async () => {
  const { db } = createMigratedSqliteD1();
  // 2026-12-10 is Thursday -> "금요일에 다시 연락드리기" should propose 2026-12-11 with date_needs_confirmation = true
  const clockMs = Date.parse("2026-12-10T02:00:00.000Z"); // 2026-12-10 11:00 KST (Thu)
  const calendarTasks = createSyntheticCalendarTasks();
  const app = createWorkerApp({ now: () => clockMs, calendarTasks });
  const env = makeEnv({ DB: db });
  const headers = await makeHeaders(clockMs);

  const initialTasks = await calendarTasks.listOpenTasks();
  const initialTaskCount = initialTasks.length;

  // 1. Extract synthetic consultation sentences
  const extRes = await app.fetch(
    new Request("https://api.test/api/proactive/extract/call", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: true,
        call_meta: { counterpart_label: "박고객" },
        transcript: "금요일에 다시 연락드리기. 내일 오후 3시에 제안서 검토 미팅 잡기."
      })
    }),
    env
  );
  assert.equal(extRes.status, 201);

  // Verify 0 registrations before approval
  assert.equal((await calendarTasks.listOpenTasks()).length, initialTaskCount);
  assert.equal((await calendarTasks.listEventsByDate("2026-12-11")).length, 0);

  // 2. GET /api/proactive/candidates marks relative weekday item with date_needs_confirmation = true
  const listJson = await (await app.fetch(new Request("https://api.test/api/proactive/candidates", { headers }), env)).json();
  assert.equal(listJson.candidates.length, 2);
  const fridayCand = listJson.candidates.find((c) => c.title.includes("금요일"));
  const meetingCand = listJson.candidates.find((c) => c.title.includes("미팅"));
  assert.ok(fridayCand);
  assert.equal(fridayCand.due_date_kst, "2026-12-11");
  assert.equal(fridayCand.date_needs_confirmation, true);

  // 3. Reject meetingCand -> 0 registrations
  const rejRes = await app.fetch(
    new Request(`https://api.test/api/proactive/candidates/${meetingCand.id}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "reject" })
    }),
    env
  );
  assert.equal(rejRes.status, 200);
  assert.equal((await calendarTasks.listEventsByDate("2026-12-11")).length, 0);

  // 4. Edit fridayCand title + confirmed date + time and approve -> creates 1-time approval card (still 0 task write until card confirmed!)
  const editApproveRes = await app.fetch(
    new Request(`https://api.test/api/proactive/candidates/${fridayCand.id}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        decision: "approve",
        candidate_type: "task_candidate",
        title: "[박고객] 금요일 오전 다시 연락드리기",
        due_date_kst: "2026-12-11",
        due_time_kst: "10:30"
      })
    }),
    env
  );
  assert.equal(editApproveRes.status, 200);
  const editApproveJson = await editApproveRes.json();
  assert.ok(editApproveJson.approval?.id);
  assert.equal((await calendarTasks.listOpenTasks()).length, initialTaskCount);

  // Repeated click on candidate review -> 409 (no duplicate approval card)
  const dupCandRev = await app.fetch(
    new Request(`https://api.test/api/proactive/candidates/${fridayCand.id}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve" })
    }),
    env
  );
  assert.equal(dupCandRev.status, 409);

  // 5. Final confirmation of the 1-time approval card -> registers into Tasks ONCE!
  const approvalId = editApproveJson.approval.id;
  const exec1 = await app.fetch(
    new Request(`https://api.test/api/approvals/${approvalId}/approve`, { method: "POST", headers }),
    env
  );
  assert.equal(exec1.status, 200);
  const afterTasks = await calendarTasks.listOpenTasks();
  assert.equal(afterTasks.length, initialTaskCount + 1);
  const createdTask = afterTasks.find((t) => t.title === "[박고객] 금요일 오전 다시 연락드리기");
  assert.ok(createdTask);
  assert.equal(createdTask.dueDate, "2026-12-11");
  assert.equal(createdTask.dueTime, "10:30");

  // Repeated click / reconnect replay on approval card -> rejected (409), 0 duplicate task registrations!
  const exec2 = await app.fetch(
    new Request(`https://api.test/api/approvals/${approvalId}/approve`, { method: "POST", headers }),
    env
  );
  assert.equal(exec2.status, 409);
  assert.equal((await calendarTasks.listOpenTasks()).length, initialTaskCount + 1);
});
