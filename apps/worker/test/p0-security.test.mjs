import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256, uint8ArrayToBase64Url } from "../src/security.js";

const TEST_DEV_KEY = "synthetic-p0-dev-hs256-signing-key-2026";
const TEST_OWNER = "owner@example.invalid";

function makeEnv(overrides = {}) {
  return {
    APP_ENV: "development",
    OWNER_ALLOWED_EMAIL: TEST_OWNER,
    DEV_JWT_HS256_SECRET: TEST_DEV_KEY,
    EXTERNAL_SEND_ENABLED: "false",
    EMERGENCY_KILL_SWITCH: "false",
    AI_PROVIDER: "deterministic",
    TELEGRAM_WEBHOOK_SECRET: "synthetic-p0-telegram-webhook-secret-2026",
    TELEGRAM_OWNER_CHAT_ID: "777888999",
    ...overrides
  };
}

async function signValidOwnerJwt(env, extraClaims = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  return signDevJwtHs256(
    {
      email: env.OWNER_ALLOWED_EMAIL,
      iat: nowSec,
      exp: nowSec + 300,
      ...extraClaims
    },
    env.DEV_JWT_HS256_SECRET
  );
}

test("M1-05 P0: unauthenticated requests and spoofed Cf-Access email headers are rejected fail-closed", async () => {
  const app = createWorkerApp();
  const env = makeEnv();

  // 1. No auth header at all
  const rNoAuth = await app.fetch(new Request("http://localhost:8787/briefing"), env);
  assert.equal(rNoAuth.status, 401);
  assert.equal((await rNoAuth.json()).code, "AUTH_TOKEN_MISSING");

  // 2. Spoofed Cf-Access-Authenticated-User-Email WITHOUT cryptographic JWT must be rejected
  const rSpoof = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-authenticated-user-email": TEST_OWNER }
    }),
    env
  );
  assert.equal(rSpoof.status, 401);
  assert.equal((await rSpoof.json()).code, "AUTH_TOKEN_MISSING");

  // 3. Unconfigured OWNER_ALLOWED_EMAIL fails closed
  const rUnconf = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-jwt-assertion": await signValidOwnerJwt(env) }
    }),
    makeEnv({ OWNER_ALLOWED_EMAIL: "REPLACE_WITH_OWNER_EMAIL" })
  );
  assert.equal(rUnconf.status, 401);
  assert.equal((await rUnconf.json()).code, "AUTH_OWNER_NOT_CONFIGURED");
});

test("M1-05 P0: rejects alg:none, forged signatures, expired/future tokens, wrong aud/iss/email, and prod HS256", async () => {
  const app = createWorkerApp();
  const env = makeEnv({
    CF_ACCESS_AUD: "aud-sonseo-test",
    CF_ACCESS_TEAM_DOMAIN: "sonseo-test.cloudflareaccess.com"
  });
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. alg: "none" attack
  const noneHeader = uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "none", typ: "JWT" })));
  const nonePayload = uint8ArrayToBase64Url(
    new TextEncoder().encode(JSON.stringify({ email: TEST_OWNER, exp: nowSec + 300 }))
  );
  const rNone = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-jwt-assertion": `${noneHeader}.${nonePayload}.sig` }
    }),
    env
  );
  assert.equal(rNone.status, 401);
  assert.equal((await rNone.json()).code, "AUTH_ALG_NOT_ALLOWED");

  // 2. Forged signature (signed with wrong key)
  const forgedJwt = await signDevJwtHs256(
    {
      email: TEST_OWNER,
      aud: "aud-sonseo-test",
      iss: "https://sonseo-test.cloudflareaccess.com",
      exp: nowSec + 300
    },
    "wrong-attacker-key-1234567890"
  );
  const rForged = await app.fetch(
    new Request("http://localhost:8787/briefing", { headers: { "cf-access-jwt-assertion": forgedJwt } }),
    env
  );
  assert.equal(rForged.status, 401);
  assert.equal((await rForged.json()).code, "AUTH_SIGNATURE_INVALID");

  // 3. Expired token
  const expiredJwt = await signDevJwtHs256(
    {
      email: TEST_OWNER,
      aud: "aud-sonseo-test",
      iss: "https://sonseo-test.cloudflareaccess.com",
      exp: nowSec - 10
    },
    TEST_DEV_KEY
  );
  const rExp = await app.fetch(
    new Request("http://localhost:8787/briefing", { headers: { "cf-access-jwt-assertion": expiredJwt } }),
    env
  );
  assert.equal(rExp.status, 401);
  assert.equal((await rExp.json()).code, "AUTH_TOKEN_EXPIRED");

  // 4. Wrong audience
  const wrongAudJwt = await signDevJwtHs256(
    {
      email: TEST_OWNER,
      aud: "other-app-aud",
      iss: "https://sonseo-test.cloudflareaccess.com",
      exp: nowSec + 300
    },
    TEST_DEV_KEY
  );
  const rAud = await app.fetch(
    new Request("http://localhost:8787/briefing", { headers: { "cf-access-jwt-assertion": wrongAudJwt } }),
    env
  );
  assert.equal(rAud.status, 403);
  assert.equal((await rAud.json()).code, "AUTH_AUD_MISMATCH");

  // 5. Wrong issuer
  const wrongIssJwt = await signDevJwtHs256(
    {
      email: TEST_OWNER,
      aud: "aud-sonseo-test",
      iss: "https://evil.example.invalid",
      exp: nowSec + 300
    },
    TEST_DEV_KEY
  );
  const rIss = await app.fetch(
    new Request("http://localhost:8787/briefing", { headers: { "cf-access-jwt-assertion": wrongIssJwt } }),
    env
  );
  assert.equal(rIss.status, 403);
  assert.equal((await rIss.json()).code, "AUTH_ISS_MISMATCH");

  // 6. Wrong owner email
  const otherUserJwt = await signDevJwtHs256(
    {
      email: "intruder@example.invalid",
      aud: "aud-sonseo-test",
      iss: "https://sonseo-test.cloudflareaccess.com",
      exp: nowSec + 300
    },
    TEST_DEV_KEY
  );
  const rEmail = await app.fetch(
    new Request("http://localhost:8787/briefing", { headers: { "cf-access-jwt-assertion": otherUserJwt } }),
    env
  );
  assert.equal(rEmail.status, 403);
  assert.equal((await rEmail.json()).code, "OWNER_EMAIL_MISMATCH");

  // 7. Production mode MUST reject HS256 even with DEV_JWT_HS256_SECRET set
  const validDevJwt = await signDevJwtHs256(
    {
      email: TEST_OWNER,
      aud: "aud-sonseo-test",
      iss: "https://sonseo-test.cloudflareaccess.com",
      exp: nowSec + 300
    },
    TEST_DEV_KEY
  );
  const rProdHs = await app.fetch(
    new Request("http://localhost:8787/briefing", { headers: { "cf-access-jwt-assertion": validDevJwt } }),
    { ...env, APP_ENV: "production" }
  );
  assert.equal(rProdHs.status, 401);
  assert.equal((await rProdHs.json()).code, "AUTH_ALG_NOT_ALLOWED");
});

test("M1-05 P0: RS256 Cloudflare Access JWKS verification passes valid token and blocks tampered payload", async () => {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256"
    },
    true,
    ["sign", "verify"]
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey("jwk", keyPair.publicKey);
  publicJwk.kid = "cf-test-kid-1";

  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = uint8ArrayToBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "cf-test-kid-1" }))
  );
  const payloadB64 = uint8ArrayToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        email: TEST_OWNER,
        aud: ["cf-prod-aud"],
        iss: "https://team.cloudflareaccess.com",
        exp: nowSec + 300
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigBuf = await globalThis.crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keyPair.privateKey,
    new TextEncoder().encode(signingInput)
  );
  const rs256Jwt = `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(sigBuf))}`;

  const prodEnv = makeEnv({
    APP_ENV: "production",
    CF_ACCESS_AUD: "cf-prod-aud",
    CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
    CF_ACCESS_JWKS_JSON: JSON.stringify({ keys: [publicJwk] })
  });

  const app = createWorkerApp();
  const okRes = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-jwt-assertion": rs256Jwt }
    }),
    prodEnv
  );
  assert.equal(okRes.status, 200);

  // Tamper payload (change email claim while keeping signature)
  const tamperedPayloadB64 = uint8ArrayToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        email: TEST_OWNER,
        aud: ["cf-prod-aud"],
        iss: "https://team.cloudflareaccess.com",
        exp: nowSec + 999999
      })
    )
  );
  const tamperedJwt = `${headerB64}.${tamperedPayloadB64}.${rs256Jwt.split(".")[2]}`;
  const badRes = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-jwt-assertion": tamperedJwt }
    }),
    prodEnv
  );
  assert.equal(badRes.status, 401);
  assert.equal((await badRes.json()).code, "AUTH_SIGNATURE_INVALID");

  // H-1 regression: production/RS256 MUST fail closed when CF_ACCESS_AUD or CF_ACCESS_TEAM_DOMAIN is missing/placeholder
  const rNoAud = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-jwt-assertion": rs256Jwt }
    }),
    { ...prodEnv, CF_ACCESS_AUD: "REPLACE_WITH_CF_ACCESS_AUD" }
  );
  assert.equal(rNoAud.status, 401);
  assert.equal((await rNoAud.json()).code, "AUTH_AUD_NOT_CONFIGURED");

  const rNoIss = await app.fetch(
    new Request("http://localhost:8787/briefing", {
      headers: { "cf-access-jwt-assertion": rs256Jwt }
    }),
    { ...prodEnv, CF_ACCESS_TEAM_DOMAIN: "" }
  );
  assert.equal(rNoIss.status, 401);
  assert.equal((await rNoIss.json()).code, "AUTH_ISS_NOT_CONFIGURED");
});

test("M1-05 P0: external send is blocked by default, free Gemini is permanently blocked, and kill switch keeps deterministic routes alive", async () => {
  let externalInvokeCount = 0;
  const app = createWorkerApp({
    siwcInvokeFn: async () => {
      externalInvokeCount += 1;
      return { text: "external reply" };
    }
  });

  const envDefaultOff = makeEnv({ EXTERNAL_SEND_ENABLED: "false" });
  const jwt = await signValidOwnerJwt(envDefaultOff);
  const headers = { "content-type": "application/json", "cf-access-jwt-assertion": jwt };

  // 1. Default OFF blocks /api/ai/external
  const extBlocked = await app.fetch(
    new Request("http://localhost:8787/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "siwc_bridge", prompt: "합성 외부 전송 테스트" })
    }),
    envDefaultOff
  );
  assert.equal(extBlocked.status, 403);
  const extBlockedBody = await extBlocked.json();
  assert.equal(extBlockedBody.code, "EXTERNAL_SEND_BLOCKED");
  assert.equal(extBlockedBody.model_called, false);
  assert.equal(externalInvokeCount, 0);

  // 2. Chat with allow_ai=true degrades cleanly when EXTERNAL_SEND_ENABLED=false
  const chatFallback = await app.fetch(
    new Request("http://localhost:8787/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "외부 전송 차단 상태에서 일반 질문",
        allow_ai: true,
        ai_provider: "siwc_bridge"
      })
    }),
    envDefaultOff
  );
  assert.equal(chatFallback.status, 200);
  const chatFallbackBody = await chatFallback.json();
  assert.equal(chatFallbackBody.degraded, true);
  assert.equal(chatFallbackBody.fallback_code, "EXTERNAL_SEND_BLOCKED");
  assert.equal(externalInvokeCount, 0);

  // 3. Free Gemini is permanently blocked EVEN WHEN EXTERNAL_SEND_ENABLED="true"
  const envExternalOn = makeEnv({ EXTERNAL_SEND_ENABLED: "true" });
  const geminiBlocked = await app.fetch(
    new Request("http://localhost:8787/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "gemini_free_api", prompt: "PII 차단 검증" })
    }),
    envExternalOn
  );
  assert.equal(geminiBlocked.status, 403);
  assert.equal((await geminiBlocked.json()).code, "FREE_GEMINI_PII_BLOCKED");

  // 4. Emergency kill switch blocks external AI but deterministic /briefing continues working
  const envKill = makeEnv({ EXTERNAL_SEND_ENABLED: "true", EMERGENCY_KILL_SWITCH: "true" });
  const killExt = await app.fetch(
    new Request("http://localhost:8787/api/ai/external", {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "siwc_bridge", prompt: "킬스위치 검증" })
    }),
    envKill
  );
  assert.equal(killExt.status, 503);
  assert.equal((await killExt.json()).code, "KILL_SWITCH_ACTIVE");

  const killBriefing = await app.fetch(new Request("http://localhost:8787/briefing", { headers }), envKill);
  assert.equal(killBriefing.status, 200);
});

test("M1-05 P0: Telegram webhook rejects missing/invalid secret and unauthorized chat_id", async () => {
  const app = createWorkerApp();
  const env = makeEnv();

  const rMissing = await app.fetch(
    new Request("http://localhost:8787/webhook/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: { chat: { id: 777888999 }, text: "hi" } })
    }),
    env
  );
  assert.equal(rMissing.status, 401);
  assert.equal((await rMissing.json()).code, "TELEGRAM_SECRET_INVALID");

  const rWrongChat = await app.fetch(
    new Request("http://localhost:8787/webhook/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET
      },
      body: JSON.stringify({ message: { chat: { id: 123456 }, text: "intruder" } })
    }),
    env
  );
  assert.equal(rWrongChat.status, 403);
  assert.equal((await rWrongChat.json()).code, "TELEGRAM_CHAT_UNAUTHORIZED");
});

test("M1-05 P0: rejects oversized payload, invalid JSON, and hides internal exceptions fail-closed", async () => {
  const env = makeEnv();
  const jwt = await signValidOwnerJwt(env);
  const headers = { "content-type": "application/json", "cf-access-jwt-assertion": jwt };

  const app = createWorkerApp();

  // Oversized payload (> 32KB)
  const huge = JSON.stringify({ message: "A".repeat(40 * 1024) });
  const rTooBig = await app.fetch(
    new Request("http://localhost:8787/chat", { method: "POST", headers, body: huge }),
    env
  );
  assert.equal(rTooBig.status, 413);
  assert.equal((await rTooBig.json()).code, "PAYLOAD_TOO_LARGE");

  // Malformed JSON
  const rBadJson = await app.fetch(
    new Request("http://localhost:8787/chat", { method: "POST", headers, body: "{broken_json" }),
    env
  );
  assert.equal(rBadJson.status, 400);
  assert.equal((await rBadJson.json()).code, "INVALID_JSON");

  // Unexpected DB error must NOT leak raw error string or stack trace
  const brokenStoreApp = createWorkerApp({
    store: {
      backend: "broken_test_store",
      async ensureSession() {
        throw new Error("SENSITIVE_SQL_DETAIL_SHOULD_NOT_LEAK");
      },
      async recordAudit() {}
    }
  });
  const rInternal = await brokenStoreApp.fetch(
    new Request("http://localhost:8787/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "정상 입력" })
    }),
    env
  );
  assert.equal(rInternal.status, 500);
  const text = await rInternal.text();
  assert.equal(text.includes("SENSITIVE_SQL_DETAIL_SHOULD_NOT_LEAK"), false);
  assert.equal(JSON.parse(text).code, "INTERNAL_FAIL_CLOSED");

  // M-3 regression: Telegram webhook checks secret BEFORE reading invalid/oversized body
  const rTgPreAuth = await app.fetch(
    new Request("http://localhost:8787/webhook/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not_even_valid_json"
    }),
    env
  );
  assert.equal(rTgPreAuth.status, 401);
  assert.equal((await rTgPreAuth.json()).code, "TELEGRAM_SECRET_INVALID");

  // L-4 regression: POST /chat rejects malformed session_id
  const rBadSess = await app.fetch(
    new Request("http://localhost:8787/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({ session_id: "../../bad/id", message: "hello" })
    }),
    env
  );
  assert.equal(rBadSess.status, 400);
  assert.equal((await rBadSess.json()).code, "INVALID_SESSION_ID");
});
