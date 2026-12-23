import test from "node:test";
import assert from "node:assert/strict";
import {
  createGoogleOAuthClient,
  createLiveGoogleCalendarTasks,
  createLiveGoogleMemoryCore,
  hasSecretContent
} from "../src/index.js";

test("M4-08 P0: Google OAuth client caches token, deduplicates refresh, and fails closed on invalid_grant", async () => {
  let tokenCalls = 0;
  let nowMs = Date.UTC(2026, 3, 10, 1, 0, 0);

  const oauth = createGoogleOAuthClient({
    clientId: "syn-client-id",
    clientSecret: "syn-client-value",
    refreshToken: "syn-refresh-value",
    now: () => nowMs,
    fetchFn: async (url) => {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      tokenCalls += 1;
      return new Response(JSON.stringify({ access_token: `tok_${tokenCalls}`, expires_in: 3600 }), { status: 200 });
    }
  });

  const [t1, t2] = await Promise.all([oauth.getAccessToken(), oauth.getAccessToken()]);
  assert.equal(t1, "tok_1");
  assert.equal(t2, "tok_1");
  assert.equal(tokenCalls, 1);

  const revokedOauth = createGoogleOAuthClient({
    clientId: "syn-client-id",
    clientSecret: "syn-client-value",
    refreshToken: "syn-revoked",
    fetchFn: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })
  });

  await assert.rejects(() => revokedOauth.getAccessToken(), (err) => err.code === "GOOGLE_OAUTH_REAUTH_REQUIRED");
  assert.equal(revokedOauth.isReauthRequired(), true);
});

test("M4-01 & M4-08 P0: Live Google Memory Core filters revoked/prohibited/formula/secret rows and writes RAW", async () => {
  const appendedUrls = [];
  const oauth = { getAccessToken: async () => "syn_access_tok", invalidate() {} };

  const memory = createLiveGoogleMemoryCore({
    oauthClient: oauth,
    spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    fetchFn: async (url, init = {}) => {
      if (init.method === "POST") {
        appendedUrls.push(url);
        return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
      }
      if (url.includes("MEMORIES")) {
        return new Response(
          JSON.stringify({
            values: [
              ["memory_id", "category", "subject", "attribute", "key", "value", "confirmation_status", "sensitivity_level", "is_revoked", "version", "entity_id", "last_verified_at", "source_label"],
              ["mem_ok_1", "project_dev", "sonseo", "stack", "sonseo.stack", "Cloudflare Workers + D1", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"],
              ["mem_revoked", "project_dev", "sonseo", "old", "sonseo.old", "revoked note", "confirmed", "non_sensitive", "TRUE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"],
              ["mem_prohib", "credentials", "sonseo", "pw", "sonseo.pw", "should never appear", "confirmed", "prohibited", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"],
              ["mem_formula", "project_dev", "sonseo", "bad", "sonseo.bad", "=IMPORTXML('http://evil','//a')", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"]
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
    }
  });

  const res = await memory.retrieveContext({ query: "Cloudflare", maxSensitivity: "non_sensitive", targetSurface: "external_ai" });
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].memory_id, "mem_ok_1");

  const candRes = await memory.createCandidate({
    category: "project_dev",
    subject: "sonseo",
    attribute: "m4_note",
    value: "Live Sheets candidate test",
    sensitivity_level: "non_sensitive"
  });
  assert.equal(candRes.ok, true);
  assert.equal(appendedUrls.length, 1);
  assert.match(appendedUrls[0], /valueInputOption=RAW/);
});

test("M4-08 P0 regression: H-1 revoke updates MEMORIES row, H-2 blocks CREDENTIALS/downgrade, H-3 enforces cap, M-2 blocks formula metadata", async () => {
  const sheetRows = [
    ["memory_id", "category", "subject", "attribute", "key", "value", "confirmation_status", "sensitivity_level", "is_revoked", "version", "entity_id", "last_verified_at", "source_label"],
    ["mem_rev_1", "project_dev", "sonseo", "item1", "sonseo.item1", "Alpha Cloudflare note", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"],
    ["mem_upper_cred", "CREDENTIALS", "sonseo", "pw", "sonseo.pw", "Alpha uppercase cred", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"],
    ["mem_fin_down", "finance", "sonseo", "bank", "sonseo.bank", "Alpha downgraded finance", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"],
    ["mem_cap_2", "project_dev", "sonseo", "item2", "sonseo.item2", "Alpha second note", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"]
  ];
  const oauth = { getAccessToken: async () => "syn_access_tok", invalidate() {} };

  const memory = createLiveGoogleMemoryCore({
    oauthClient: oauth,
    spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    fetchFn: async (url, init = {}) => {
      if (init.method === "PUT" && decodeURIComponent(url).includes("MEMORIES!A2:M2")) {
        const body = JSON.parse(init.body);
        sheetRows[1] = body.values[0];
        return new Response(JSON.stringify({ updatedRows: 1 }), { status: 200 });
      }
      if (init.method === "POST") {
        return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
      }
      if (url.includes("MEMORIES")) {
        return new Response(JSON.stringify({ values: sheetRows }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
    }
  });

  // H-2 + H-3: external_ai only gets non_sensitive (finance downgraded row blocked, CREDENTIALS blocked), topK=1 enforced
  const r1 = await memory.retrieveContext({ query: "Alpha", maxSensitivity: "non_sensitive", targetSurface: "external_ai", topK: 1 });
  assert.equal(r1.ok, true);
  assert.equal(r1.items.length, 1);
  assert.equal(r1.items[0].memory_id, "mem_rev_1");

  // M-2: formula injection in reason rejected
  const badMeta = await memory.revokeMemory({ memoryId: "mem_rev_1", reason: "=CMD()", approved: true });
  assert.equal(badMeta.ok, false);
  assert.equal(badMeta.code, "INVALID_AUDIT_METADATA");

  // H-1: revoke updates MEMORIES row and excludes from subsequent retrieval
  const rev = await memory.revokeMemory({ memoryId: "mem_rev_1", reason: "owner_revoke", approved: true });
  assert.equal(rev.ok, true);
  const r2 = await memory.retrieveContext({ query: "Alpha", maxSensitivity: "non_sensitive", targetSurface: "external_ai" });
  assert.equal(r2.items.some((i) => i.memory_id === "mem_rev_1"), false);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0].memory_id, "mem_cap_2");
});

test("M4-03 & M4-08 P0: Live Calendar/Tasks enforces approvalId + single-shot no-retry on 5xx", async () => {
  let postCalls = 0;
  const oauth = { getAccessToken: async () => "syn_access_tok", invalidate() {} };

  const ws = createLiveGoogleCalendarTasks({
    oauthClient: oauth,
    fetchFn: async (url, init = {}) => {
      if (init.method === "POST") {
        postCalls += 1;
        return new Response(JSON.stringify({ error: "backend_error" }), { status: 503 });
      }
      if (url.includes("/calendar/v3/")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "gcal_1", summary: "오전 집중", start: { dateTime: "2026-04-10T10:00:00+09:00" }, end: { dateTime: "2026-04-10T11:00:00+09:00" } }]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [{ id: "gtask_1", title: "테스트 할 일", status: "needsAction" }] }), { status: 200 });
    }
  });

  const events = await ws.listEventsByDate("2026-04-10");
  assert.equal(events.length, 1);
  assert.equal(events[0].start, "10:00");

  const unapproved = await ws.addApprovedEvent({ summary: "무승인 일정", idempotencyKey: "idem_1" });
  assert.equal(unapproved.ok, false);
  assert.equal(unapproved.code, "APPROVAL_REQUIRED");
  assert.equal(postCalls, 0);

  const uncertain = await ws.addApprovedEvent({
    summary: "승인 일정",
    approvalId: "appr_test_1",
    idempotencyKey: "idem_2"
  });
  assert.equal(uncertain.ok, false);
  assert.equal(uncertain.code, "PROVIDER_WRITE_UNCERTAIN_NO_RETRY");
  assert.equal(postCalls, 1, "Must NEVER auto-retry uncertain 5xx external writes");
});


test("M4-01 v4 schema: CANDIDATES reads review_status & proposed_value, hides already-approved rows, and writes header-aligned 21-col rows", async () => {
  const v4CandHeaders = [
    "candidate_id", "idempotency_key", "target_memory_id", "expected_base_version", "action_type",
    "category", "sub_category", "key", "proposed_value", "entity_id",
    "source_id", "recorded_at", "valid_from", "valid_until", "sensitivity_level",
    "proposed_policy_id", "review_status", "conflict_id", "created_at", "reviewed_at", "reviewer_note"
  ];
  const v4MemHeaders = [
    "memory_id", "category", "sub_category", "key", "value", "entity_id", "source_id",
    "recorded_at", "valid_from", "valid_until", "confirmation_status", "version",
    "storage_allowed", "sensitivity_level", "access_policy_id", "is_revoked",
    "updated_at", "updated_by", "notes"
  ];
  const candRows = [
    v4CandHeaders,
    [
      "cand_old_approved", "idem_1", "mem_1", "1", "create",
      "project_dev", "arch", "self.arch", "이미 승인된 과거 기억", "",
      "src_v4", "2026-11-26T00:00:00Z", "", "", "non_sensitive",
      "POL_DEV", "approved", "", "2026-11-26T00:00:00Z", "2026-11-26T01:00:00Z", "ok"
    ],
    [
      "cand_new_pending", "idem_2", "", "", "create",
      "profile_preference", "coffee", "self.coffee", "아침엔 따뜻한 아메리카노 선호", "",
      "src_web", "2026-12-01T00:00:00Z", "", "", "personal",
      "POL_PERSONAL", "pending", "", "2026-12-01T00:00:00Z", "", ""
    ]
  ];
  const updatedPayloads = [];
  const appendedMemRows = [];

  const oauthClient = { async getAccessToken() { return "tok_test"; }, invalidate() {} };
  const fetchFn = async (url, init = {}) => {
    const u = String(url);
    if (init.method === "GET" && u.includes("CANDIDATES")) {
      return new Response(JSON.stringify({ values: candRows }), { status: 200 });
    }
    if (init.method === "GET" && u.includes("MEMORIES")) {
      return new Response(JSON.stringify({ values: [v4MemHeaders] }), { status: 200 });
    }
    if (init.method === "PUT" && u.includes("CANDIDATES")) {
      updatedPayloads.push({ url: u, row: JSON.parse(init.body).values[0] });
      return new Response(JSON.stringify({ updatedRows: 1 }), { status: 200 });
    }
    if (init.method === "POST" && u.includes("MEMORIES")) {
      appendedMemRows.push(JSON.parse(init.body).values[0]);
      return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const core = createLiveGoogleMemoryCore({
    oauthClient,
    spreadsheetId: "1234567890abcdef_test",
    fetchFn,
    now: () => Date.parse("2026-12-01T15:00:00Z")
  });

  const pending = await core.listCandidates({ status: "pending" });
  assert.equal(pending.length, 1, "Already-approved v4 rows must not appear as pending");
  assert.equal(pending[0].candidate_id, "cand_new_pending");
  assert.equal(pending[0].value, "아침엔 따뜻한 아메리카노 선호");

  const res = await core.reviewCandidate({ candidateId: "cand_new_pending", decision: "approve" });
  assert.equal(res.ok, true);
  assert.equal(updatedPayloads.length, 1);
  assert.equal(updatedPayloads[0].row.length, 21, "Must preserve all 21 v4 columns");
  assert.equal(updatedPayloads[0].row[8], "아침엔 따뜻한 아메리카노 선호");
  assert.equal(updatedPayloads[0].row[16], "approved");
  assert.match(updatedPayloads[0].url, /A3%3AU3|A3:U3/);

  assert.equal(appendedMemRows.length, 1);
  assert.equal(appendedMemRows[0].length, 19, "Must align to 19 v4 MEMORIES columns");
  assert.equal(appendedMemRows[0][4], "아침엔 따뜻한 아메리카노 선호");
  assert.equal(appendedMemRows[0][10], "confirmed");
  assert.equal(appendedMemRows[0][15], "FALSE");
});


test("M4-01 live retrieveContext returns verified_items/needs_confirmation_items contract required by CoreEngine.searchMemory", async () => {
  const memRows = [
    ["memory_id", "category", "sub_category", "key", "value", "entity_id", "source_id", "recorded_at", "valid_from", "valid_until", "confirmation_status", "version", "storage_allowed", "sensitivity_level", "access_policy_id", "is_revoked", "updated_at", "updated_by", "notes"],
    ["mem_fresh", "profile_preference", "coffee", "self.coffee", "아침엔 따뜻한 아메리카노", "", "src_1", "2026-11-26T00:00:00Z", "", "", "confirmed", "1", "TRUE", "personal", "POL_1", "FALSE", "2026-11-26T00:00:00Z", "owner", ""],
    ["mem_stale", "project_dev", "os", "self.os", "SONSEO OS 초기 설계", "", "src_1", "2024-01-01T00:00:00Z", "", "", "confirmed", "1", "TRUE", "non_sensitive", "POL_2", "FALSE", "2024-01-01T00:00:00Z", "owner", ""]
  ];
  const oauthClient = { async getAccessToken() { return "tok_test"; }, invalidate() {} };
  const fetchFn = async (url) => {
    if (String(url).includes("MEMORIES")) return new Response(JSON.stringify({ values: memRows }), { status: 200 });
    return new Response(JSON.stringify({ values: [] }), { status: 200 });
  };
  const core = createLiveGoogleMemoryCore({
    oauthClient,
    spreadsheetId: "1234567890abcdef_test",
    fetchFn,
    now: () => Date.parse("2026-12-01T15:00:00Z")
  });
  const res = await core.retrieveContext({ query: "", maxItems: 10, maxSensitivity: "personal", targetSurface: "local_owner" });
  assert.equal(res.ok, true);
  assert.equal(Array.isArray(res.verified_items), true);
  assert.equal(Array.isArray(res.needs_confirmation_items), true);
  assert.equal(res.verified_items.length, 1);
  assert.equal(res.verified_items[0].memory_id, "mem_fresh");
  assert.equal(res.needs_confirmation_items.length, 1);
  assert.equal(res.needs_confirmation_items[0].memory_id, "mem_stale");
});

test("P0 secret filter blocks Korean bank accounts & 16-digit cards while allowing general life finance/health/phone", () => {
  assert.equal(hasSecretContent("신한 계좌번호 110-123-456789 입금"), true);
  assert.equal(hasSecretContent("카카오뱅크 3333-01-1234567"), true);
  assert.equal(hasSecretContent("국민은행 123456-01-123456"), true);
  assert.equal(hasSecretContent("농협 301-1234-5678-11"), true);
  assert.equal(hasSecretContent("기업은행 123-123456-01-012"), true);
  assert.equal(hasSecretContent("토스뱅크 1000-1234-5678"), true);
  assert.equal(hasSecretContent("계좌 110123456789"), true);
  assert.equal(hasSecretContent("법인카드 1234-5678-9012-3456"), true);
  assert.equal(hasSecretContent("신한카드 4111111111111111"), true);
  assert.equal(hasSecretContent("비밀번호: P@ssw0rd!"), true);
  assert.equal(hasSecretContent("집 현관 비번 5678"), true);
  assert.equal(hasSecretContent("api_key=abc1234567890"), true);
  assert.equal(hasSecretContent("Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123"), true);

  assert.equal(hasSecretContent("월 생활비 예산 80만원, 비상금 200만원 목표"), false);
  assert.equal(hasSecretContent("비상금 계좌 따로 만들어서 매달 저축하기"), false);
  assert.equal(hasSecretContent("아침 식후 처방약 1정 복용, 수면 패턴 기록 중"), false);
  assert.equal(hasSecretContent("가족과 주말 저녁 식사 예정"), false);
  assert.equal(hasSecretContent("연락처 예시 010-1234-5678, 날짜 2026-12-02"), false);
});

test("Candidate edit-before-approve, category browse listMemories, and category correction work on live v4 sheet", async () => {
  const candHeaders = [
    "candidate_id", "idempotency_key", "target_memory_id", "expected_base_version", "action_type",
    "category", "sub_category", "key", "proposed_value", "entity_id", "source_id", "recorded_at",
    "valid_from", "valid_until", "sensitivity_level", "proposed_policy_id", "review_status",
    "conflict_id", "created_at", "reviewed_at", "reviewer_note"
  ];
  const memHeaders = [
    "memory_id", "category", "sub_category", "key", "value", "entity_id", "source_id",
    "recorded_at", "valid_from", "valid_until", "confirmation_status", "version",
    "storage_allowed", "sensitivity_level", "access_policy_id", "is_revoked",
    "updated_at", "updated_by", "notes"
  ];
  const candRows = [
    candHeaders,
    ["cand_edit_1", "idk_e1", "", "", "create", "profile_preference", "", "self.med", "저녁 약 2정", "", "src_1", "2026-12-02T00:00:00Z", "", "", "personal", "", "pending", "", "2026-12-02T00:00:00Z", "", ""]
  ];
  const memRows = [
    memHeaders,
    ["mem_fin_1", "finance", "", "self.budget", "월 생활비 80만원 유지", "", "src_1", "2026-12-01T00:00:00Z", "", "", "confirmed", "1", "TRUE", "sensitive_personal", "POL_1", "FALSE", "2026-12-01T00:00:00Z", "owner", ""]
  ];

  const oauthClient = { async getAccessToken() { return "tok_test"; }, invalidate() {} };
  const fetchFn = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || "GET").toUpperCase();
    if (method === "GET" && u.includes("CANDIDATES")) {
      return new Response(JSON.stringify({ values: candRows }), { status: 200 });
    }
    if (method === "GET" && u.includes("MEMORIES")) {
      return new Response(JSON.stringify({ values: memRows }), { status: 200 });
    }
    if (method === "PUT" && u.includes("CANDIDATES")) {
      const body = JSON.parse(init.body);
      candRows[1] = body.values[0];
      return new Response(JSON.stringify({ updatedRows: 1 }), { status: 200 });
    }
    if (method === "PUT" && u.includes("MEMORIES")) {
      const body = JSON.parse(init.body);
      memRows[1] = body.values[0];
      return new Response(JSON.stringify({ updatedRows: 1 }), { status: 200 });
    }
    if (method === "POST" && u.includes("MEMORIES") && u.includes("append")) {
      const body = JSON.parse(init.body);
      memRows.push(body.values[0]);
      return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ values: [] }), { status: 200 });
  };

  const core = createLiveGoogleMemoryCore({
    oauthClient,
    spreadsheetId: "1234567890abcdef_test",
    fetchFn,
    now: () => Date.parse("2026-12-02T01:00:00Z")
  });

  // 1. Secret editedValue & credentials editedCategory are strictly blocked
  const blockedSecret = await core.reviewCandidate({
    candidateId: "cand_edit_1",
    decision: "approve",
    editedValue: "신한 110-123-456789"
  });
  assert.equal(blockedSecret.ok, false);
  assert.equal(blockedSecret.code, "SECRET_CONTENT_BLOCKED");

  const blockedCred = await core.reviewCandidate({
    candidateId: "cand_edit_1",
    decision: "approve",
    editedCategory: "credentials"
  });
  assert.equal(blockedCred.ok, false);
  assert.equal(blockedCred.code, "CREDENTIALS_HARD_BLOCKED");

  // 2. Valid edit-before-approve updates both CANDIDATES and MEMORIES with new value + category
  const approved = await core.reviewCandidate({
    candidateId: "cand_edit_1",
    decision: "approve",
    editedValue: "아침 식후 처방약 1정 복용",
    editedCategory: "health_medication"
  });
  assert.equal(approved.ok, true);
  assert.equal(candRows[1][5], "health_medication");
  assert.equal(candRows[1][8], "아침 식후 처방약 1정 복용");
  assert.equal(candRows[1][16], "approved");
  assert.equal(memRows.length, 3);
  assert.equal(memRows[2][1], "health_medication");
  assert.equal(memRows[2][4], "아침 식후 처방약 1정 복용");

  // 3. listMemories returns category counts and category filter
  const allListed = await core.listMemories();
  assert.equal(allListed.ok, true);
  assert.equal(allListed.total_count, 2);
  assert.equal(allListed.categories.health_medication, 1);
  assert.equal(allListed.categories.finance, 1);

  const healthOnly = await core.listMemories({ category: "health_medication" });
  assert.equal(healthOnly.count, 1);
  assert.equal(healthOnly.items[0].value, "아침 식후 처방약 1정 복용");

  // 4. correctMemory updates both value and category WITHOUT silently downgrading sensitivity_level (HIGH-3)
  const corrected = await core.correctMemory({
    memoryId: "mem_fin_1",
    newValue: "월 생활비 90만원, 비상금 저축 중",
    newCategory: "work_study_goal",
    expectedVersion: 1,
    approved: true
  });
  assert.equal(corrected.ok, true);
  assert.equal(memRows[1][1], "work_study_goal");
  assert.equal(memRows[1][4], "월 생활비 90만원, 비상금 저축 중");
  assert.equal(memRows[1][13], "sensitive_personal", "Must never silently downgrade existing sensitivity_level");

  // 5. reviewCandidate writes updated sensitivity_level when category changes (HIGH-2)
  assert.equal(candRows[1][14], "sensitive_personal");
  assert.equal(memRows[2][13], "sensitive_personal");

  // 6. Existing credentials/prohibited row in CANDIDATES cannot be approved even without editedCategory (HIGH-2)
  candRows.push([
    "cand_cred_raw", "idk_c", "", "", "create", "credentials", "", "self.login", "내부 메모", "", "src_1",
    "2026-12-02T00:00:00Z", "", "", "prohibited", "", "pending", "", "2026-12-02T00:00:00Z", "", ""
  ]);
  const credApprove = await core.reviewCandidate({ candidateId: "cand_cred_raw", decision: "approve" });
  assert.equal(credApprove.ok, false);
  assert.equal(credApprove.code, "CREDENTIALS_HARD_BLOCKED");

  // 7. Revoked memory cannot be overwritten via correctMemory (MEDIUM-5)
  memRows[1][15] = "TRUE";
  const editRevoked = await core.correctMemory({
    memoryId: "mem_fin_1",
    newValue: "수정 시도",
    approved: true
  });
  assert.equal(editRevoked.ok, false);
  assert.equal(editRevoked.code, "MEMORY_ALREADY_REVOKED");
});

test("Live Google Tasks extracts scheduled dueTime (notes/due/title), supports timed addApprovedTask, and completes task", async () => {
  const oauthClient = { async getAccessToken() { return "tok_tasks"; }, invalidate() {} };
  const requests = [];
  const fetchFn = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || "GET").toUpperCase();
    requests.push({ url: u, method, body: init.body ? JSON.parse(init.body) : null });
    if (u.includes("/users/@me/lists")) return Response.json({ items: [] });
    if (method === "GET" && u.endsWith("/tasks/t1")) {
      return Response.json({ id: "t1", notes: "SONSEO_TIME_KST=14:30" });
    }
    if (method === "GET" && u.includes("/tasks/v1/lists/")) {
      return new Response(
        JSON.stringify({
          items: [
            { id: "t1", etag: "v1", title: "치과 예약 확인", due: "2026-12-02T00:00:00.000Z", notes: "SONSEO_TIME_KST=14:30", status: "needsAction" },
            { id: "t2", title: "오후 3시 30분 약 먹기", due: "2026-12-02T00:00:00.000Z", status: "needsAction" },
            { id: "t3", title: "기한 없는 메모 태스크", status: "needsAction" }
          ]
        }),
        { status: 200 }
      );
    }
    if (method === "POST" && u.includes("/tasks/v1/lists/")) {
      return new Response(JSON.stringify({ id: "t_created", status: "needsAction" }), { status: 200 });
    }
    if (method === "PATCH" && u.includes("/tasks/t1")) {
      return new Response(JSON.stringify({ id: "t1", status: "completed" }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  const ws = createLiveGoogleCalendarTasks({
    oauthClient,
    fetchFn,
    now: () => Date.parse("2026-12-02T01:00:00Z")
  });

  const tasks = await ws.listOpenTasks();
  assert.equal(tasks.length, 3);
  assert.equal(tasks[0].dueDate, "2026-12-02");
  assert.equal(tasks[0].dueTime, "14:30");
  assert.equal(tasks[1].dueTime, "15:30");
  assert.equal(tasks[2].dueDate, "unscheduled");
  assert.equal(tasks[2].dueTime, null);

  const created = await ws.addApprovedTask({
    title: "물 마시기",
    dueDate: "2026-12-02",
    dueTime: "16:00",
    approvalId: "appr_1",
    idempotencyKey: "idk_t1"
  });
  assert.equal(created.ok, true);
  assert.equal(created.task.dueTime, "16:00");
  assert.match(requests.find(r => r.method === "POST").body.notes, /SONSEO_TIME_KST=16:00/);

  const updated = await ws.updateTask({
    taskId: "t1",
    title: "치과 예약 변경 완료",
    dueDate: "2026-12-03",
    dueTime: "15:00",
    approvalId: "appr_upd"
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.task.dueDate, "2026-12-03");
  assert.equal(updated.task.dueTime, "15:00");
  assert.equal(requests.at(-2).method, "GET");
  assert.equal(requests.at(-1).method, "PATCH");
  assert.match(requests.at(-1).body.notes, /SONSEO_TIME_KST=15:00/);

  const done = await ws.completeTask({ taskId: "t1", approvalId: "appr_2" });
  assert.equal(done.ok, true);
  assert.equal(requests.at(-1).method, "PATCH");
  assert.equal(requests.at(-1).body.status, "completed");
});

function taskFixture(notes, failRead = false) {
  const task = { id: "t1", title: "original", notes, etag: '"v1"' };
  const patches = [];
  const ws = createLiveGoogleCalendarTasks({
    oauthClient: { async getAccessToken() { return "fake"; } },
    fetchFn: async (url, init) => {
      if (url.includes("/users/@me/lists")) return Response.json({ items: [] });
      if (init.method === "PATCH") {
        patches.push(JSON.parse(init.body));
        Object.assign(task, patches.at(-1));
      } else if (failRead) return new Response(null, { status: 503 });
      return Response.json(url.endsWith("/t1") ? task : { items: [task] });
    }
  });
  const edit = fields => ws.updateTask({ taskId: task.id, approvalId: "test", ...fields });
  return { task, patches, edit, ws };
}

const longText = "  first\r\n\r\n" + "line  \n".repeat(70) + "inline SONSEO_TIME_KST=11:00 text  ";

test("five title edits and a date edit never write preview notes", async () => {
  const { task, patches, edit } = taskFixture(longText);
  for (let i = 0; i < 5; i++) {
    const title = "edit " + i;
    assert.equal((await edit({ title })).ok, true);
    assert.equal(task.notes, longText);
    assert.deepEqual(patches[i], { title });
  }
  assert.equal((await edit({ dueDate: null })).ok, true);
  assert.deepEqual(patches.at(-1), { due: null });
});

test("time edits preserve fresh multiline notes including whitespace beyond preview", async () => {
  const prefix = longText + "\r\n";
  const { ws, task, patches, edit } = taskFixture(prefix + "SONSEO_TIME_KST=10:00\r\nend");
  assert.equal((await ws.listOpenTasks())[0].dueTime, "10:00");
  task.notes += "  fresh\n";
  await edit({ dueTime: "12:34" });
  assert.deepEqual(patches[0], { notes: prefix + "SONSEO_TIME_KST=12:34\r\nend  fresh\n" });
  await edit({ dueTime: null });
  assert.equal(task.notes, prefix + "end  fresh\n");
  await edit({ dueTime: "13:00" });
  await edit({ dueTime: null });
  assert.equal(task.notes, prefix + "end  fresh\n");
});

test("failed original read prevents even a combined patch", async () => {
  const { edit, patches } = taskFixture(longText, true);
  assert.equal((await edit({ title: "change", dueTime: null })).ok, false);
  assert.equal(patches.length, 0);
});

test("PATCH response with null notes returns TASK_UPDATED and keeps time fallbacks", async () => {
  const { task, patches, edit } = taskFixture(null);
  const updated = await edit({ title: "Renamed" });
  assert.equal(updated.ok, true);
  assert.equal(updated.code, "TASK_UPDATED");
  assert.equal(updated.task.dueTime, null);
  assert.equal(task.notes, null);
  assert.deepEqual(patches, [{ title: "Renamed" }]);

  const timed = await edit({ title: "[09:30] Renamed" });
  assert.equal(timed.code, "TASK_UPDATED");
  assert.equal(timed.task.dueTime, "09:30");
  assert.equal(task.notes, null);
});

test("lost POST response replays a hidden completed task on page two in a fresh instance", async () => {
  const tasks = [];
  const queries = [];
  let broken = false;
  const fresh = () => createLiveGoogleCalendarTasks({
    now: () => Date.parse("2026-12-23T00:00:00Z"),
    oauthClient: { getAccessToken: async () => "fake" },
    fetchFn: async (url, init) => {
      if (url.includes("/users/@me/lists")) return Response.json({ items: [] });
      if (init.method === "POST") {
        const task = { ...JSON.parse(init.body), id: String(tasks.length + 1), status: "completed", hidden: true };
        tasks.push(task);
        if (tasks.length === 1) throw Error("response lost");
        return Response.json(task);
      }
      const params = new URL(url).searchParams;
      queries.push(params);
      if (broken) return new Response(null, { status: 503 });
      if (params.get("pageToken") === "next") return Response.json({ items: tasks });
      const notes = tasks[0]?.notes.split("\n").map(line => "prefix" + line).join("\n");
      return Response.json({ items: [{ id: "decoy", notes }], nextPageToken: "next" });
    }
  });
  const create = key => fresh().addApprovedTask({ title: "same", approvalId: "ok", idempotencyKey: key });
  assert.equal((await create("one")).ok, false);
  assert.equal(tasks.length, 1);
  const retry = await create("one");
  assert.equal(retry.deduplicated, true);
  assert.equal(retry.task.id, "1");
  assert.equal(tasks.length, 1);
  assert.equal((await create("two")).deduplicated, false);
  assert.equal(tasks.length, 2);
  assert.equal(queries.length, 6);
  for (const q of queries) {
    assert.equal(q.get("updatedMin"), "2026-12-22T00:00:00.000Z");
    assert.equal(q.get("showCompleted"), "true");
    assert.equal(q.get("showHidden"), "true");
  }
  broken = true;
  assert.equal((await create("three")).ok, false);
  assert.equal(tasks.length, 2);
});