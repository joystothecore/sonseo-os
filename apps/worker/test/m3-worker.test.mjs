import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-m3-dev-hs256-key-2026-11-30";
const TEST_OWNER = "owner@example.invalid";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: TEST_OWNER,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    AI_PROVIDER: "deterministic",
    ...overrides
  };
}

async function makeOwnerHeaders(env) {
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = await signDevJwtHs256(
    { email: env.OWNER_ALLOWED_EMAIL, iat: nowSec, exp: nowSec + 600 },
    env.DEV_JWT_HS256_SECRET
  );
  return {
    "content-type": "application/json",
    "cf-access-jwt-assertion": jwt
  };
}

test("M3-01..M3-03: Worker goals CRUD, date briefing, task decomposition, and recovery outcome API", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await makeOwnerHeaders(env);

  // Create & update goal
  const gCreate = await app.fetch(
    new Request("http://localhost:8787/api/goals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "M3 목표 API 검증",
        horizon: "short",
        reason: "목표와 시작 이유를 브리핑에 연결하기 위해",
        importance: "high",
        done_criteria: "생성·조회·갱신 모두 200/201 통과"
      })
    }),
    env
  );
  assert.equal(gCreate.status, 201);
  const goalId = (await gCreate.json()).goal.id;

  const gPatch = await app.fetch(
    new Request(`http://localhost:8787/api/goals/${goalId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ progress_note: "API 갱신 완료" })
    }),
    env
  );
  assert.equal(gPatch.status, 200);
  assert.equal((await gPatch.json()).goal.progress_note, "API 갱신 완료");

  // Date-specific briefing
  const briefRes = await app.fetch(
    new Request("http://localhost:8787/api/briefing?date=2026-12-02", { headers }),
    env
  );
  assert.equal(briefRes.status, 200);
  const briefData = await briefRes.json();
  assert.equal(briefData.date_kst, "2026-12-02");
  assert.ok(briefData.goals.some((g) => g.id === goalId));

  // Task decompose + recovery pause & incomplete outcome
  const decRes = await app.fetch(
    new Request("http://localhost:8787/api/tasks/decompose", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "분기 문서 정리", priority: "high" })
    }),
    env
  );
  assert.equal(decRes.status, 200);
  assert.equal((await decRes.json()).steps.length, 3);

  const recSave = await app.fetch(
    new Request("http://localhost:8787/api/recovery", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "분기 문서 정리",
        last_checkpoint: "목차 2개만 쓰고 중단",
        priority: "high"
      })
    }),
    env
  );
  assert.equal(recSave.status, 201);
  const recId = (await recSave.json()).task.id;

  const recOut = await app.fetch(
    new Request(`http://localhost:8787/api/recovery/${recId}/outcome`, {
      method: "POST",
      headers,
      body: JSON.stringify({ outcome: "incomplete", abort_reason: "졸려서 중단" })
    }),
    env
  );
  assert.equal(recOut.status, 200);
  const recOutData = await recOut.json();
  assert.equal(recOutData.task.abort_reasons.length, 1);
  assert.ok(recOutData.task.first_tiny_step.includes("2분 초경량 재시작"));
});

test("M3-04..M3-07: Worker selective import, candidate review, approval-gated correction, and revocation API", async () => {
  const app = createWorkerApp();
  const env = makeEnv();
  const headers = await makeOwnerHeaders(env);

  // 1. Selective import via /api/memory/import
  const impRes = await app.fetch(
    new Request("http://localhost:8787/api/memory/import", {
      method: "POST",
      headers,
      body: JSON.stringify({
        selected_item_ids: ["imp_m3_01"],
        batch: {
          schema_version: "10.4.2-B",
          import_job_id: "worker_m3_job_01",
          exported_at: "2026-11-30T07:10:00Z",
          source_meta: {
            provider: "google",
            surface: "gemini_saved_info",
            title: "Synthetic Gemini Saved Info",
            extraction_method: "official_export"
          },
          items: [
            {
              import_item_id: "imp_m3_01",
              category: "profile_preference",
              subject: "self",
              attribute: "study_bgm",
              value: "[합성] 집중할 때 빗소리_RAIN88 배경음 선호",
              source: {
                provider: "google",
                surface: "gemini_saved_info",
                origin_type: "user_direct_statement",
                reference_label: "Gemini Saved #1"
              },
              fact_type: "user_stated_fact",
              confirmation_status: "user_reviewed_for_import"
            }
          ]
        }
      })
    }),
    env
  );
  assert.equal(impRes.status, 200);
  const impData = await impRes.json();
  assert.equal(impData.imported_count, 1);
  const candId = impData.imported[0].candidate_id;

  // 2. Approve candidate -> becomes searchable
  const revRes = await app.fetch(
    new Request(`http://localhost:8787/api/memory/candidates/${candId}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "approve" })
    }),
    env
  );
  assert.equal(revRes.status, 200);
  const memId = (await revRes.json()).memory.memory_id;

  // 3. Unapproved correction rejected with 403
  const unauthCorr = await app.fetch(
    new Request(`http://localhost:8787/api/memory/${memId}/correct`, {
      method: "POST",
      headers,
      body: JSON.stringify({ new_value: "무승인 수정" })
    }),
    env
  );
  assert.equal(unauthCorr.status, 403);

  // 4. Approved correction via 1-time approval card (M3-07)
  const apprCard = await (await app.fetch(
    new Request("http://localhost:8787/api/approvals", {
      method: "POST",
      headers: { ...headers, "idempotency-key": "m3-mem-corr-01" },
      body: JSON.stringify({
        action_type: "memory_correct",
        payload: { memory_id: memId, new_value: "[합성-정정] 백색소음_WHITE99 선호", expected_version: 1 }
      })
    }),
    env
  )).json();
  const apprExec = await (await app.fetch(
    new Request(`http://localhost:8787/api/approvals/${apprCard.approval.id}/approve`, {
      method: "POST",
      headers
    }),
    env
  )).json();
  assert.equal(apprExec.ok, true);
  assert.equal(apprExec.executed, true);

  const searchUpdated = await (await app.fetch(
    new Request("http://localhost:8787/api/memory/search?q=WHITE99", { headers }),
    env
  )).json();
  assert.equal(searchUpdated.verified_items.length, 1);

  // 5. Approved revocation -> immediately excluded from search
  const revokeRes = await app.fetch(
    new Request(`http://localhost:8787/api/memory/${memId}/revoke`, {
      method: "POST",
      headers,
      body: JSON.stringify({ approval_confirmed: true, reason: "테스트 철회" })
    }),
    env
  );
  assert.equal(revokeRes.status, 200);

  const searchAfterRevoke = await (await app.fetch(
    new Request("http://localhost:8787/api/memory/search?q=WHITE99", { headers }),
    env
  )).json();
  assert.equal(searchAfterRevoke.verified_items.length, 0);
});
