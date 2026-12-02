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

test("AI chat with owner-selected 6 life categories forwards category context to OpenAI and hard-blocks secrets/credentials", async () => {
  let capturedBody = null;
  const app = createWorkerApp({
    fetchFn: async (url, init) => {
      if (String(url).startsWith("https://api.openai.com/v1/chat/completions")) {
        capturedBody = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            model: "gpt-4o-mini",
            choices: [{ message: { content: "카테고리별 기억을 참고해 답변드렸습니다." } }],
            usage: { prompt_tokens: 120, completion_tokens: 30 }
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }
  });
  const headers = await makeHeaders();
  const aiEnv = {
    ...ENV,
    EXTERNAL_SEND_ENABLED: "true",
    OPENAI_API_KEY: "syn-openai-test-value-not-real-0000"
  };

  // 1. Secret content in user chat message is blocked BEFORE calling OpenAI
  const secRes = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "내 신한 계좌번호 110-123-456789 알려줘",
        allow_ai: true,
        ai_provider: "openai_api",
        include_categories: ["finance"]
      })
    }),
    aiEnv
  );
  assert.equal(secRes.status, 200);
  const secData = await secRes.json();
  assert.equal(secData.ai_called, false);
  assert.equal(secData.fallback_code, "SECRET_CONTENT_BLOCKED");
  assert.equal(capturedBody, null, "OpenAI must NOT be called when message contains secret/account number");

  // 2. Requesting credentials category in chat is hard-blocked with 403
  const credRes = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "안녕",
        allow_ai: true,
        ai_provider: "openai_api",
        include_categories: ["credentials"]
      })
    }),
    aiEnv
  );
  assert.equal(credRes.status, 403);
  assert.equal((await credRes.json()).code, "CREDENTIALS_HARD_BLOCKED");

  // 3. Valid AI chat with 6 life categories calls OpenAI with store:false and category-grouped memories
  const okRes = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "오늘 건강 루틴 조언해줘",
        allow_ai: true,
        ai_provider: "openai_api",
        include_categories: ["project_dev", "profile_preference", "work_study_goal", "health_medication", "family_relationship", "finance"]
      })
    }),
    aiEnv
  );
  assert.equal(okRes.status, 200);
  const okData = await okRes.json();
  assert.equal(okData.ai_called, true);
  assert.equal(okData.ai_provider, "openai_api");
  assert.equal(okData.reply, "카테고리별 기억을 참고해 답변드렸습니다.");
  assert.equal(capturedBody.store, false);
  assert.match(capturedBody.messages[0].content, /<<<OWNER_MEMORY_DATA_BEGIN>>>/);
  assert.match(capturedBody.messages[0].content, /<<<OWNER_MEMORY_DATA_END>>>/);
  assert.match(capturedBody.messages[0].content, /\[건강 · 정신건강 · 복용약\]/);
  assert.match(capturedBody.messages[0].content, /건강검진/);

  // 4. Cross-turn isolation (Medium #2): local /기억 dump does NOT leak into subsequent non_sensitive OpenAI turn
  const sessId = okData.session_id;
  const localMemSearch = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        session_id: sessId,
        message: "/기억 건강검진",
        allow_ai: false
      })
    }),
    aiEnv
  );
  assert.equal(localMemSearch.status, 200);
  assert.match((await localMemSearch.json()).reply, /건강검진/);

  capturedBody = null;
  const followUp = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        session_id: sessId,
        message: "프로젝트 현황만 간단히 정리해줘",
        allow_ai: true,
        ai_provider: "openai_api"
      })
    }),
    aiEnv
  );
  assert.equal(followUp.status, 200);
  const historyPayload = JSON.stringify(capturedBody.messages);
  assert.equal(historyPayload.includes("건강검진"), false, "Prior local /기억 sensitive reply must not leak to external AI");

  // 5. POST /api/ai/external also blocks secret content before calling OpenAI (Medium #3)
  capturedBody = null;
  const extSec = await app.fetch(
    new Request("https://worker.test/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "openai_api",
        prompt: "내 국민은행 계좌 123456-01-123456 확인해줘"
      })
    }),
    aiEnv
  );
  assert.equal(extSec.status, 400);
  assert.equal((await extSec.json()).code, "SECRET_CONTENT_BLOCKED");
  assert.equal(capturedBody, null);
});

test("Wake-word routing ('지피티야' / '제미나이야'), paid Gemini billing gate, free Gemini permanent block, and 100 daily limit", async () => {
  const calls = [];
  const app = createWorkerApp({
    fetchFn: async (url, init) => {
      const u = String(url);
      calls.push({ url: u, headers: init.headers, body: JSON.parse(init.body) });
      if (u.startsWith("https://api.openai.com/v1/chat/completions")) {
        return new Response(
          JSON.stringify({
            model: "gpt-4o-mini",
            choices: [{ message: { content: "GPT 답변입니다." } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 }
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (u.startsWith("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent")) {
        return new Response(
          JSON.stringify({
            modelVersion: "gemini-2.5-flash",
            candidates: [{ content: { parts: [{ text: "Gemini 유료 답변입니다." }] } }],
            usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 25 }
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }
  });
  const headers = await makeHeaders();
  const baseAiEnv = {
    ...ENV,
    EXTERNAL_SEND_ENABLED: "true",
    OPENAI_API_KEY: "syn-openai-test-value-not-real-0000"
  };

  // 1. Default AI daily limit is 100 in readiness
  const ready = await (await app.fetch(new Request("https://worker.test/api/m4/readiness", { headers }), baseAiEnv)).json();
  assert.equal(ready.checks.ai_daily_limit, 100);
  assert.equal(ready.checks.gemini_paid_configured, false);

  // 2. Wake word "지피티야 ..." routes to OpenAI with stripped prompt
  const gptRes = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "지피티야 오늘 저녁 메뉴 추천해줘",
        allow_ai: true,
        ai_provider: "gemini_paid_api"
      })
    }),
    baseAiEnv
  );
  assert.equal(gptRes.status, 200);
  const gptData = await gptRes.json();
  assert.equal(gptData.ai_provider, "openai_api");
  assert.equal(gptData.reply, "GPT 답변입니다.");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.messages.at(-1).content, "오늘 저녁 메뉴 추천해줘");

  // 3. Wake word "제미나이야 ..." WITHOUT paid billing confirmation is blocked fail-closed with 0 network calls
  const gemUnconf = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "제미나이야 오늘 계획 도와줘",
        allow_ai: true
      })
    }),
    { ...baseAiEnv, GEMINI_PAID_API_KEY: "syn-gemini-key-only-no-billing-confirm" }
  );
  assert.equal(gemUnconf.status, 200);
  const gemUnconfData = await gemUnconf.json();
  assert.equal(gemUnconfData.ai_called, false);
  assert.equal(gemUnconfData.fallback_code, "GEMINI_PAID_NOT_CONFIGURED");
  assert.equal(calls.length, 1, "Must not call Gemini without GEMINI_PAID_BILLING_CONFIRMED=true");

  // 4. Wake word "제미나이야 ..." WITH paid key + billing confirmed calls Gemini API via x-goog-api-key header (not URL)
  const paidGemEnv = {
    ...baseAiEnv,
    GEMINI_PAID_API_KEY: "syn-gemini-paid-test-value-not-real-0000",
    GEMINI_PAID_BILLING_CONFIRMED: "true"
  };
  const gemOk = await app.fetch(
    new Request("https://worker.test/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "제미나이야 오늘 건강 루틴 짜줘",
        allow_ai: true,
        include_categories: ["health_medication"]
      })
    }),
    paidGemEnv
  );
  assert.equal(gemOk.status, 200);
  const gemOkData = await gemOk.json();
  assert.equal(gemOkData.ai_called, true);
  assert.equal(gemOkData.ai_provider, "gemini_paid_api");
  assert.equal(gemOkData.reply, "Gemini 유료 답변입니다.");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url.includes("syn-gemini"), false, "API key must NEVER be in URL query string");
  assert.equal(calls[1].headers["x-goog-api-key"], "syn-gemini-paid-test-value-not-real-0000");
  assert.match(calls[1].body.systemInstruction.parts[0].text, /<<<OWNER_MEMORY_DATA_BEGIN>>>/);
  assert.equal(calls[1].body.contents.at(-1).parts[0].text, "오늘 건강 루틴 짜줘");

  // 5. Free Gemini API remains PERMANENTLY BLOCKED even when paid Gemini is enabled
  const freeGem = await app.fetch(
    new Request("https://worker.test/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "gemini_free_api", prompt: "hello" })
    }),
    paidGemEnv
  );
  assert.equal(freeGem.status, 403);
  assert.equal((await freeGem.json()).code, "FREE_GEMINI_PII_BLOCKED");
  assert.equal(calls.length, 2);
});
