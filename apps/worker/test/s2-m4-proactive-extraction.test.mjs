import assert from "node:assert/strict";
import test from "node:test";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-s2-m4-dev-hs256-key-2026-12-11";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    AUTH_MODE: "strict",
    OWNER_ALLOWED_EMAIL: "owner@sonseo.test",
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    AI_PROVIDER: "deterministic",
    AI_DAILY_LIMIT: "100",
    AI_MONTHLY_BUDGET_USD: "2",
    EXTERNAL_SEND_ENABLED: "false",
    TELEGRAM_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    ...overrides
  };
}

async function ownerHeaders(email = "owner@sonseo.test", nowSecOverride = null) {
  const now = nowSecOverride ?? Math.floor(Date.now() / 1000);
  const token = await signDevJwtHs256({ email, iat: now - 3600, exp: now + 86400 * 3 }, TEST_DEV_KEY);
  return {
    "Content-Type": "application/json",
    "Cf-Access-Jwt-Assertion": token
  };
}

test("S2-M4-01 & S2-M4-02: proactive event pipeline enforces DND overnight wrap, 2/day non-essential budget, dedup, snooze/dismiss/feedback, server-clock [M-02], and secret block", async () => {
  let mockNowMs = Date.parse("2026-12-11T14:15:00Z"); // 23:15 KST
  const app = createWorkerApp({ now: () => mockNowMs });
  const env = makeEnv();
  const headers = await ownerHeaders("owner@sonseo.test", Math.floor(Date.parse("2026-12-10T20:00:00Z") / 1000));

  // 1. DND overnight wrap-around: 23:15 KST is inside 22:30 ~ 06:30 KST
  // Even if client tries to spoof now_iso to daytime, server ignores it [M-02]
  const dndNightRes = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "evening_nudge",
        channel: "web",
        dedup_key: "2026-12-11:dnd-night",
        title: "저녁 가벼운 점검",
        now_iso: "2026-12-11T03:00:00Z"
      })
    }),
    env
  );
  assert.equal(dndNightRes.status, 200);
  const dndNightData = await dndNightRes.json();
  assert.equal(dndNightData.evaluation.decision, "suppressed_dnd");
  assert.equal(dndNightData.evaluation.defer_until_kst, "06:30");

  // 2. DND early morning: 05:50 KST (20:50 UTC previous day) is also inside 22:30 ~ 06:30 KST
  mockNowMs = Date.parse("2026-12-10T20:50:00Z");
  const dndEarlyRes = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "morning_nudge",
        channel: "web",
        dedup_key: "2026-12-11:dnd-early",
        title: "이른 아침 안내"
      })
    }),
    env
  );
  const dndEarlyData = await dndEarlyRes.json();
  assert.equal(dndEarlyData.evaluation.decision, "suppressed_dnd");

  // 3. Normal daytime dispatch #1 (10:00 KST = 01:00 UTC) -> allow (1/2)
  mockNowMs = Date.parse("2026-12-11T01:00:00Z");
  const allow1Res = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "morning_start",
        channel: "web",
        dedup_key: "2026-12-11:morning",
        title: "오늘 하루 시작 안내"
      })
    }),
    env
  );
  assert.equal(allow1Res.status, 201);
  const allow1 = await allow1Res.json();
  assert.equal(allow1.evaluation.decision, "allow");
  assert.equal(allow1.evaluation.budget_used_after, 1);

  // 4. Duplicate dedup_key -> suppressed_duplicate
  mockNowMs = Date.parse("2026-12-11T01:05:00Z");
  const dupRes = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "morning_start",
        channel: "web",
        dedup_key: "2026-12-11:morning",
        title: "오늘 하루 시작 안내"
      })
    }),
    env
  );
  const dup = await dupRes.json();
  assert.equal(dup.evaluation.decision, "suppressed_duplicate");

  // 5. Normal daytime dispatch #2 -> allow (2/2)
  mockNowMs = Date.parse("2026-12-11T12:30:00Z");
  const allow2Res = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "evening_review",
        channel: "web",
        dedup_key: "2026-12-11:evening",
        title: "수고했어, 오늘도"
      })
    }),
    env
  );
  assert.equal(allow2Res.status, 201);
  const allow2 = await allow2Res.json();
  assert.equal(allow2.evaluation.budget_used_after, 2);

  // 6. 3rd non-essential event same day -> suppressed_budget
  mockNowMs = Date.parse("2026-12-11T05:00:00Z");
  const overBudgetRes = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "midday_check",
        channel: "web",
        dedup_key: "2026-12-11:third",
        title: "추가 안내 3번째"
      })
    }),
    env
  );
  const overBudget = await overBudgetRes.json();
  assert.equal(overBudget.evaluation.decision, "suppressed_budget");
  assert.equal(overBudget.evaluation.reason_code, "DAILY_NON_ESSENTIAL_BUDGET_EXHAUSTED");

  // 7. Essential event bypasses non-essential budget cap
  mockNowMs = Date.parse("2026-12-11T05:10:00Z");
  const essentialRes = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "deadline_alert",
        channel: "web",
        is_essential: true,
        dedup_key: "2026-12-11:deadline-1",
        title: "필수 마감 10분 전"
      })
    }),
    env
  );
  assert.equal(essentialRes.status, 201);

  // 8. Secret & formula injection blocked fail-closed (400)
  const secretRes = await app.fetch(
    new Request("https://api.test/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event_type: "general",
        channel: "web",
        dedup_key: "2026-12-11:sec",
        title: "비밀번호: mySecret9999 확인"
      })
    }),
    env
  );
  assert.equal(secretRes.status, 400);

  // 9. Snooze, feedback, and dismiss actions
  const evId = allow1.event.id;
  const snoozeRes = await app.fetch(
    new Request(`https://api.test/api/proactive/events/${evId}/action`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "snooze", snoozed_until: "2026-12-11T02:00:00Z" })
    }),
    env
  );
  assert.equal(snoozeRes.status, 200);
  assert.equal((await snoozeRes.json()).event.status, "snoozed");

  const fbRes = await app.fetch(
    new Request(`https://api.test/api/proactive/events/${evId}/action`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "feedback", feedback: "useful" })
    }),
    env
  );
  assert.equal(fbRes.status, 200);
  assert.equal((await fbRes.json()).event.feedback, "useful");

  const dismissRes = await app.fetch(
    new Request(`https://api.test/api/proactive/events/${evId}/action`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "dismiss" })
    }),
    env
  );
  assert.equal(dismissRes.status, 200);
  assert.equal((await dismissRes.json()).event.status, "dismissed");
});

test("S2-M4-03 & S2-M4-05: call transcript extraction enforces P0 source approval, secret block, pending isolation, and 1-time approval card creation", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await ownerHeaders();

  // 1. Unapproved source -> 403 fail-closed
  const unapproved = await app.fetch(
    new Request("https://api.test/api/proactive/extract/call", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: false,
        transcript: "내일 오후 3시에 디자인 미팅 약속 잡아요."
      })
    }),
    env
  );
  assert.equal(unapproved.status, 403);
  const unapprovedData = await unapproved.json();
  assert.equal(unapprovedData.code, "SOURCE_ACCESS_NOT_APPROVED");
  assert.equal(unapprovedData.external_ai_sent, false);

  // 2. Secret-bearing transcript -> 400 hard block
  const secretCall = await app.fetch(
    new Request("https://api.test/api/proactive/extract/call", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: true,
        transcript: "내일 계좌번호 110-123-456789로 입금하고 확인 전화 주세요."
      })
    }),
    env
  );
  assert.equal(secretCall.status, 400);
  assert.equal((await secretCall.json()).code, "SECRET_CONTENT_BLOCKED");

  // 3. Approved clean Korean transcript -> extracts to pending queue (zero external AI, zero auto-mutation)
  const okCall = await app.fetch(
    new Request("https://api.test/api/proactive/extract/call", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: true,
        call_meta: { call_id: "call_001", counterpart_label: "김팀장" },
        transcript: "내일 오후 3시에 프로젝트 미팅 약속 잡아요. 그리고 금요일까지 견적서 수정해서 보내기 확인 부탁해요."
      })
    }),
    env
  );
  assert.equal(okCall.status, 201);
  const okData = await okCall.json();
  assert.equal(okData.external_ai_sent, false);
  assert.equal(okData.auto_mutated, false);
  assert.equal(okData.raw_transcript_stored, false);
  assert.ok(okData.candidates.length >= 2);
  assert.equal(okData.candidates[0].review_status, "pending");
  assert.equal(okData.candidates[0].candidate_type, "schedule_candidate");
  assert.equal(okData.candidates[0].due_time_kst, "15:00");

  // 4. Owner approves candidate -> creates 1-time Stage 1 approval card (never directly mutates external calendar)
  const candId = okData.candidates[0].id;
  const revRes = await app.fetch(
    new Request(`https://api.test/api/proactive/candidates/${candId}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve" })
    }),
    env
  );
  assert.equal(revRes.status, 200);
  const revData = await revRes.json();
  assert.equal(revData.candidate.review_status, "approved");
  assert.equal(revData.auto_mutated, false);
  assert.ok(revData.approval?.id);

  // 5. Double-review rejected (409)
  const dupRev = await app.fetch(
    new Request(`https://api.test/api/proactive/candidates/${candId}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve" })
    }),
    env
  );
  assert.equal(dupRev.status, 409);
});

test("S2-M4-04 & S2-M4-05: email extraction is fail-closed by default, blocks OTP/verification emails, and isolates approved candidates in pending", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await ownerHeaders();

  // 1. Disabled by default -> 403 EMAIL_SCOPE_DISABLED
  const disabledRes = await app.fetch(
    new Request("https://api.test/api/proactive/extract/email", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: true,
        email: { message_id: "msg_1", subject: "내일 14:00 미팅 안내", snippet: "회의실 예약 확인 부탁드립니다." }
      })
    }),
    env
  );
  assert.equal(disabledRes.status, 403);
  assert.equal((await disabledRes.json()).code, "EMAIL_SCOPE_DISABLED");

  // 2. Owner explicitly enables read-only email extraction scope in proactive_prefs
  const prefRes = await app.fetch(
    new Request("https://api.test/api/proactive/prefs", {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        channel_prefs: { email_extraction_enabled: true }
      })
    }),
    env
  );
  assert.equal(prefRes.status, 200);

  // 3. OTP / verification email -> 400 permanently blocked
  const otpRes = await app.fetch(
    new Request("https://api.test/api/proactive/extract/email", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: true,
        email: {
          message_id: "msg_otp",
          subject: "[보안] 로그인 인증번호 안내",
          snippet: "인증번호 482910을 입력해 주세요."
        }
      })
    }),
    env
  );
  assert.equal(otpRes.status, 400);
  assert.equal((await otpRes.json()).code, "SECRET_OR_SENSITIVE_EMAIL_BLOCKED");

  // 4. Clean approved email -> extracted to pending queue (zero external AI, zero raw email stored)
  const okEmailRes = await app.fetch(
    new Request("https://api.test/api/proactive/extract/email", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_access_approved: true,
        email: {
          message_id: "msg_clean_1",
          sender_domain: "partner.example",
          subject: "2026-12-14 14:00 파트너 미팅 확정",
          snippet: "회의 자료 검토 후 회신 부탁드립니다."
        }
      })
    }),
    env
  );
  assert.equal(okEmailRes.status, 201);
  const okEmail = await okEmailRes.json();
  assert.equal(okEmail.external_ai_sent, false);
  assert.equal(okEmail.auto_mutated, false);
  assert.equal(okEmail.raw_email_stored, false);
  assert.ok(okEmail.candidates.length >= 1);
  assert.equal(okEmail.candidates[0].source_kind, "email_readonly");
  assert.equal(okEmail.candidates[0].review_status, "pending");
});
