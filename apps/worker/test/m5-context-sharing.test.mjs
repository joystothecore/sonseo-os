import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const DEV_HS256 = "syn-m5-dev-signing-value-1234567890";
const OWNER = "owner@example.test";

async function makeHeaders() {
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = await signDevJwtHs256(
    {
      email: OWNER,
      aud: ["aud_pages_app"],
      iss: "https://sonseo.cloudflareaccess.com",
      iat: nowSec - 10,
      exp: nowSec + 300
    },
    DEV_HS256
  );
  return {
    "cf-access-jwt-assertion": jwt,
    "content-type": "application/json"
  };
}

const ENV = {
  APP_ENV: "development",
  OWNER_ALLOWED_EMAIL: OWNER,
  DEV_JWT_HS256_SECRET: DEV_HS256,
  CF_ACCESS_AUD: "aud_pages_app",
  CF_ACCESS_TEAM_DOMAIN: "sonseo.cloudflareaccess.com"
};

test("M5-01 P0: Shared Profile persists versioned snapshots and strictly excludes personal/revoked/pending memories", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();

  // First generation -> sp_v1
  const r1 = await app.fetch(new Request("https://worker.test/api/m5/shared-profile", { method: "POST", headers }), ENV);
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.match(d1.profile.version, /^sp_v1_/);
  assert.equal(d1.version_count, 1);
  assert.equal(d1.profile.access_tier, "non_sensitive");
  assert.equal(d1.profile.auto_sync_supported, false);

  // Verify non_sensitive memory IS included while personal/sensitive memories NEVER leak
  assert.ok(d1.profile.included_count >= 1, "At least 1 non_sensitive memory should be included");
  const serialized = JSON.stringify(d1.profile.memories);
  assert.equal(serialized.includes("보리차"), false, "Personal memory must NEVER leak into M5 Shared Profile");

  // Second generation -> sp_v2 and GET returns latest
  const r2 = await app.fetch(new Request("https://worker.test/api/m5/shared-profile", { method: "POST", headers }), ENV);
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.match(d2.profile.version, /^sp_v2_/);

  const g = await app.fetch(new Request("https://worker.test/api/m5/shared-profile", { headers }), ENV);
  assert.equal(g.status, 200);
  const gd = await g.json();
  assert.equal(gd.version_count, 2);
  assert.equal(gd.latest.version, d2.profile.version);
});

test("M5-02 ~ M5-05 P0: Preview does not persist handoff, approved persists history, feedback stays isolated in pending", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();

  // 1. Preview only -> must NOT record in context_packages history
  const prevRes = await app.fetch(
    new Request("https://worker.test/api/m5/context-package", {
      method: "POST",
      headers,
      body: JSON.stringify({ target_app: "chatgpt_app", task_title: "초안 미리보기", approved: false })
    }),
    ENV
  );
  assert.equal(prevRes.status, 200);
  const prevData = await prevRes.json();
  assert.equal(prevData.status, "preview_only");
  assert.equal(prevData.record_id, null);

  const h0 = await (await app.fetch(new Request("https://worker.test/api/m5/context-packages", { headers }), ENV)).json();
  assert.equal(h0.count, 0, "Preview-only must not create an approved handoff record");

  // 2. Approved for ChatGPT & Gemini -> persists 2 records
  for (const target_app of ["chatgpt_app", "gemini_app"]) {
    const okRes = await app.fetch(
      new Request("https://worker.test/api/m5/context-package", {
        method: "POST",
        headers,
        body: JSON.stringify({ target_app, task_title: `${target_app} 이어가기`, approved: true })
      }),
      ENV
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.status, "approved_ready");
    assert.ok(okData.record_id);
  }

  const h1 = await (await app.fetch(new Request("https://worker.test/api/m5/context-packages", { headers }), ENV)).json();
  assert.equal(h1.count, 2);

  // 3. Feedback from official app -> pending candidate only, NEVER leaks into Shared Profile before approval
  const uniqueToken = "M5_PENDING_ISOLATION_MARKER_991";
  const fbRes = await app.fetch(
    new Request("https://worker.test/api/m5/feedback", {
      method: "POST",
      headers,
      body: JSON.stringify({ source_app: "gemini_app", summary: uniqueToken })
    }),
    ENV
  );
  assert.equal(fbRes.status, 201);

  const spAfter = await (
    await app.fetch(new Request("https://worker.test/api/m5/shared-profile", { method: "POST", headers }), ENV)
  ).json();
  assert.equal(JSON.stringify(spAfter.profile).includes(uniqueToken), false, "Unapproved M5 feedback must stay isolated from Shared Profile");
});

test("Owner category browsing, edit-before-approve, category correction, and M5 owner-selected life categories", async () => {
  const app = createWorkerApp();
  const headers = await makeHeaders();

  // 1. Browse all confirmed memories grouped by category via GET /api/memory/list
  const listAll = await app.fetch(new Request("https://worker.test/api/memory/list", { headers }), ENV);
  assert.equal(listAll.status, 200);
  const listData = await listAll.json();
  assert.equal(listData.ok, true);
  assert.ok(listData.total_count >= 3);
  assert.ok(listData.categories.health_medication >= 1, "General health/medication memory must be visible to owner");

  // Credentials category is hard-blocked even on owner browse
  const listCred = await app.fetch(new Request("https://worker.test/api/memory/list?category=credentials", { headers }), ENV);
  assert.equal(listCred.status, 403);
  assert.equal((await listCred.json()).code, "CREDENTIALS_HARD_BLOCKED");

  // 2. Create candidate -> reject bank account edit -> approve with corrected text & category
  const candCreate = await app.fetch(
    new Request("https://worker.test/api/memory/candidates", {
      method: "POST",
      headers,
      body: JSON.stringify({
        category: "profile_preference",
        subject: "self",
        attribute: "med_schedule",
        value: "저녁 약 2정"
      })
    }),
    ENV
  );
  assert.equal(candCreate.status, 201);
  const candId = (await candCreate.json()).candidate.candidate_id;

  const badEdit = await app.fetch(
    new Request(`https://worker.test/api/memory/candidates/${candId}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        decision: "approve",
        edited_value: "국민은행 계좌 110-123-456789"
      })
    }),
    ENV
  );
  assert.equal(badEdit.status, 400);
  const badEditBody = await badEdit.json();
  assert.ok(
    badEditBody.code === "SECRET_CONTENT_BLOCKED" || badEditBody.code === "PROHIBITED_SECRET_CONTENT",
    `Unexpected secret block code: ${badEditBody.code}`
  );

  const goodEdit = await app.fetch(
    new Request(`https://worker.test/api/memory/candidates/${candId}/review`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        decision: "approve",
        edited_value: "아침 식후 처방약 1정 복용",
        edited_category: "health_medication"
      })
    }),
    ENV
  );
  assert.equal(goodEdit.status, 200);
  const goodEditData = await goodEdit.json();
  assert.equal(goodEditData.ok, true);
  const newMemId = goodEditData.memory.memory_id;

  // 3. Correct memory value + category directly
  const corrRes = await app.fetch(
    new Request(`https://worker.test/api/memory/${newMemId}/correct`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        new_value: "아침 식후 처방약 1정 + 물 한 잔",
        new_category: "health_medication",
        expected_version: 1,
        approval_confirmed: true
      })
    }),
    ENV
  );
  assert.equal(corrRes.status, 200);

  // 4. M5 Shared Profile & Context Package with owner-selected life categories include health_medication grouped by category
  const spSelected = await app.fetch(
    new Request("https://worker.test/api/m5/shared-profile", {
      method: "POST",
      headers,
      body: JSON.stringify({ include_categories: ["project_dev", "health_medication"] })
    }),
    ENV
  );
  assert.equal(spSelected.status, 200);
  const spSelectedData = await spSelected.json();
  assert.equal(spSelectedData.profile.access_tier, "owner_selected_categories");
  assert.equal(
    spSelectedData.profile.memories.some((m) => m.value.includes("아침 식후 처방약 1정 + 물 한 잔")),
    true
  );

  const pkgSelected = await app.fetch(
    new Request("https://worker.test/api/m5/context-package", {
      method: "POST",
      headers,
      body: JSON.stringify({
        target_app: "chatgpt_app",
        task_title: "오늘 컨디션과 약 복용 루틴 점검",
        include_categories: ["health_medication", "profile_preference"],
        approved: false
      })
    }),
    ENV
  );
  assert.equal(pkgSelected.status, 200);
  const pkgData = await pkgSelected.json();
  assert.match(pkgData.copy_text, /### 건강 · 정신건강 · 복용약/);
  assert.match(pkgData.copy_text, /아침 식후 처방약 1정 \+ 물 한 잔/);

  // 5. Requesting credentials in M5 include_categories is hard-blocked with 403
  const credPkg = await app.fetch(
    new Request("https://worker.test/api/m5/context-package", {
      method: "POST",
      headers,
      body: JSON.stringify({
        target_app: "chatgpt_app",
        task_title: "테스트",
        include_categories: ["credentials"],
        approved: false
      })
    }),
    ENV
  );
  assert.equal(credPkg.status, 403);
  assert.equal((await credPkg.json()).code, "CREDENTIALS_HARD_BLOCKED");
});
