import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticMemoryCore } from "../src/index.js";

test("M3-04 & M3-05: selective V10.4.2-B import from ChatGPT/Gemini preserves source, timestamps, version, and sensitivity", async () => {
  const core = createSyntheticMemoryCore();

  const syntheticExportBatch = {
    schema_version: "10.4.2-B",
    import_job_id: "job_m3_chatgpt_gemini_01",
    exported_at: "2026-11-30T07:00:00Z",
    source_meta: {
      provider: "openai",
      surface: "chatgpt_memory",
      title: "Synthetic ChatGPT Memory Export",
      extraction_method: "official_export"
    },
    items: [
      {
        import_item_id: "item_001",
        category: "work_study_goal",
        subject: "self",
        attribute: "reading_habit",
        value: "[합성] 잠들기 전 10분 종이책 읽기 습관",
        source: {
          provider: "openai",
          surface: "chatgpt_memory",
          origin_type: "ai_saved_memory",
          reference_label: "ChatGPT Saved Memory #1"
        },
        recorded_at: "2026-10-15T12:00:00Z",
        effective_at: "2026-10-15",
        last_verified_at: "2026-11-20T09:00:00Z",
        fact_type: "user_stated_fact",
        confirmation_status: "user_reviewed_for_import",
        sensitivity_level: "personal"
      },
      {
        import_item_id: "item_002_unselected",
        category: "profile_preference",
        subject: "self",
        attribute: "unselected_item",
        value: "[합성] 선택하지 않아 건너뛰어야 할 항목",
        source: {
          provider: "google",
          surface: "gemini_saved_info",
          origin_type: "ai_saved_memory",
          reference_label: "Gemini Saved Info #2"
        },
        fact_type: "ai_inferred",
        confirmation_status: "unconfirmed"
      },
      {
        import_item_id: "item_003_cred_blocked",
        category: "credentials",
        subject: "self",
        attribute: "blocked_cred",
        value: "should_be_blocked",
        source: {
          provider: "openai",
          surface: "chatgpt_memory",
          origin_type: "ai_saved_memory",
          reference_label: "Blocked Credential"
        },
        fact_type: "user_stated_fact",
        confirmation_status: "unconfirmed"
      }
    ]
  };

  // Selective import: choose item_001 and item_003 (item_002 excluded by user selection)
  const imported = await core.importSelectedBatch(syntheticExportBatch, {
    selectedItemIds: ["item_001", "item_003_cred_blocked"]
  });
  assert.equal(imported.ok, true);
  assert.equal(imported.imported_count, 1);
  assert.equal(imported.blocked_count, 1);
  assert.equal(imported.blocked[0].code, "CREDENTIALS_HARD_BLOCKED");
  assert.deepEqual(imported.skipped_ids, ["item_002_unselected"]);

  const candId = imported.imported[0].candidate_id;
  assert.equal(imported.imported[0].status, "pending");

  // Before approval: NOT searchable
  const beforeApprove = await core.retrieveContext({ query: "종이책" });
  assert.equal(beforeApprove.verified_items.length, 0);

  // Approve candidate -> verify M3-05 full metadata preservation
  const approved = await core.reviewCandidate({ candidateId: candId, decision: "approve" });
  assert.equal(approved.ok, true);
  assert.equal(approved.code, "CANDIDATE_APPROVED");
  const mem = approved.memory;
  assert.equal(mem.version, 1);
  assert.equal(mem.sensitivity_level, "personal");
  assert.equal(mem.source.provider, "openai");
  assert.equal(mem.source.surface, "chatgpt_memory");
  assert.equal(mem.source.reference_label, "ChatGPT Saved Memory #1");
  assert.equal(mem.recorded_at, "2026-10-15T12:00:00Z");
  assert.equal(mem.effective_at, "2026-10-15");

  // After approval: immediately searchable
  const afterApprove = await core.retrieveContext({ query: "종이책" });
  assert.equal(afterApprove.verified_items.length, 1);
  assert.equal(afterApprove.verified_items[0].memory_id, mem.memory_id);
});

test("M3-06: candidate approve/reject, duplicate merge, and conflict resolution (keep_existing vs replace_with_candidate)", async () => {
  const core = createSyntheticMemoryCore();

  // 1. Exact duplicate of mem_syn_003 ("self.morning_drink") merges without duplicating
  const existingDrink = core.getMemoryById("mem_syn_003");
  const dupCand = await core.createCandidate({
    category: "profile_preference",
    subject: "self",
    attribute: "morning_drink",
    value: existingDrink.value
  });
  const dupReview = await core.reviewCandidate({ candidateId: dupCand.candidate.candidate_id, decision: "approve" });
  assert.equal(dupReview.ok, true);
  assert.equal(dupReview.code, "DUPLICATE_MERGED");

  // 2. Conflicting candidate on same key -> auto approval pauses with 409 CONFLICT_RESOLUTION_REQUIRED
  const conflictCand = await core.createCandidate({
    category: "profile_preference",
    subject: "self",
    attribute: "morning_drink",
    value: "[합성-신규] 아침에는 루이보스 차를 선호함"
  });
  const autoAttempt = await core.reviewCandidate({
    candidateId: conflictCand.candidate.candidate_id,
    decision: "approve"
  });
  assert.equal(autoAttempt.ok, false);
  assert.equal(autoAttempt.status, 409);
  assert.equal(autoAttempt.code, "CONFLICT_RESOLUTION_REQUIRED");
  assert.equal(autoAttempt.existing_memory.memory_id, "mem_syn_003");

  // 3. User chooses replace_with_candidate -> archives v1 in PRIVATE_VERSIONS and updates to v2
  const resolved = await core.reviewCandidate({
    candidateId: conflictCand.candidate.candidate_id,
    decision: "approve",
    conflictResolution: "replace_with_candidate"
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.code, "CONFLICT_REPLACED");
  assert.equal(resolved.memory.version, 2);
  assert.ok(resolved.memory.value.includes("루이보스"));
  assert.equal(core.getVersions("mem_syn_003").length, 1);

  // 4. Reject another candidate -> never enters MEMORIES
  const rejCand = await core.createCandidate({
    category: "profile_preference",
    subject: "self",
    attribute: "rejected_pref",
    value: "[합성] 거절될 후보 고유어_REJECT99"
  });
  const rejected = await core.reviewCandidate({
    candidateId: rejCand.candidate.candidate_id,
    decision: "reject",
    reason: "불필요한 항목"
  });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.code, "CANDIDATE_REJECTED");
  assert.equal((await core.retrieveContext({ query: "REJECT99" })).verified_items.length, 0);
});

test("M3-07: approval-based memory correction & revocation with version snapshot and immediate search update", async () => {
  const core = createSyntheticMemoryCore();

  // 1. Unapproved correction & revocation are denied fail-closed (403 APPROVAL_REQUIRED)
  const unapprovedCorr = await core.correctMemory({
    memoryId: "mem_syn_003",
    newValue: "무승인 수정 시도",
    approved: false
  });
  assert.equal(unapprovedCorr.ok, false);
  assert.equal(unapprovedCorr.code, "APPROVAL_REQUIRED");

  const unapprovedRev = await core.revokeMemory({ memoryId: "mem_syn_003", approved: false });
  assert.equal(unapprovedRev.ok, false);
  assert.equal(unapprovedRev.code, "APPROVAL_REQUIRED");

  // 2. Approved correction updates value, increments version, snapshots v1, and updates search immediately
  const corrected = await core.correctMemory({
    memoryId: "mem_syn_003",
    newValue: "[합성-정정] 아침에는 따뜻한 생강차_GINGER77 선호",
    expectedVersion: 1,
    reason: "사용자 최신 취향 정정",
    approved: true
  });
  assert.equal(corrected.ok, true);
  assert.equal(corrected.memory.version, 2);
  assert.equal(core.getVersions("mem_syn_003").length, 1);

  const afterCorrect = await core.retrieveContext({ query: "GINGER77" });
  assert.equal(afterCorrect.verified_items.length, 1);
  assert.equal(afterCorrect.verified_items[0].memory_id, "mem_syn_003");

  // 3. Stale expectedVersion fails with 409 VERSION_CONFLICT
  const staleCorr = await core.correctMemory({
    memoryId: "mem_syn_003",
    newValue: "충돌 수정",
    expectedVersion: 1,
    approved: true
  });
  assert.equal(staleCorr.ok, false);
  assert.equal(staleCorr.code, "VERSION_CONFLICT");

  // 4. Approved revocation immediately excludes memory from retrieval
  const revoked = await core.revokeMemory({
    memoryId: "mem_syn_003",
    reason: "더 이상 사용하지 않음",
    approved: true
  });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.memory.is_revoked, true);

  const afterRevoke = await core.retrieveContext({ query: "GINGER77" });
  assert.equal(afterRevoke.verified_items.length, 0);
});
