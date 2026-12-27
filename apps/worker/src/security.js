/**
 * SONSEO OS — P0 Security Guardrail Layer (M1-05 / BL-105)
 *
 * Fail-closed security boundaries:
 * 1. Cryptographic JWT verification (RS256 via Web Crypto / JWKS; HS256 strictly development-only)
 *    with mandatory aud/iss in production/RS256 and owner email allowlist.
 *    Never trusts raw unverified Cf-Access-Authenticated-User-Email header.
 * 2. Fixed-length SHA-256 constant-time Telegram webhook secret verification (pre-body) & owner chat_id check.
 * 3. External send default-OFF switch (EXTERNAL_SEND_ENABLED === "true" required) and
 *    permanent hardcoded block on Free Gemini PII transmission.
 * 4. Streaming request body size limit (aborts immediately > 32KB) & safe fail-closed error responses.
 */

import { PERMANENTLY_BLOCKED_PROVIDERS } from "@sonseo/ai-adapters";
import { noteBody } from "./services/outcome.js";

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const PLACEHOLDER_PREFIX = "REPLACE_WITH_";
const DEFAULT_MAX_BODY_BYTES = 32 * 1024;
const CLOCK_SKEW_SEC = 60;

export const SECURITY_HEADERS = Object.freeze({
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store"
});

export function isConfiguredValue(val) {
  const s = String(val ?? "").trim();
  return s.length > 0 && !s.startsWith(PLACEHOLDER_PREFIX);
}

function base64UrlToUint8Array(str) {
  if (!BASE64URL_REGEX.test(str)) {
    throw new Error("Invalid base64url segment");
  }
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJsonBase64Url(obj) {
  return uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function decodeJsonBase64Url(segment) {
  const bytes = base64UrlToUint8Array(segment);
  const parsed = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JWT segment must decode to JSON object");
  }
  return parsed;
}

/**
 * Constant-time fixed-length SHA-256 digest comparison (eliminates length-oracle timing leaks).
 */
export async function timingSafeEqualStrings(a, b) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    globalThis.crypto.subtle.digest("SHA-256", enc.encode(String(a ?? ""))),
    globalThis.crypto.subtle.digest("SHA-256", enc.encode(String(b ?? "")))
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

/**
 * Development & test helper for signing HS256 JWTs with Web Crypto.
 */
export async function signDevJwtHs256(payload, secret) {
  const headerB64 = encodeJsonBase64Url({ alg: "HS256", typ: "JWT" });
  const payloadB64 = encodeJsonBase64Url(payload);
  const signingInput = `${headerB64}.${payloadB64}`;
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(sig))}`;
}

async function verifyHs256Signature(signingInput, signatureBytes, secret) {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return globalThis.crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    new TextEncoder().encode(signingInput)
  );
}

async function verifyRs256Signature(signingInput, signatureBytes, jwk) {
  const cleanJwk = {
    kty: jwk.kty || "RSA",
    n: jwk.n,
    e: jwk.e,
    alg: "RS256",
    ext: true
  };
  const key = await globalThis.crypto.subtle.importKey(
    "jwk",
    cleanJwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return globalThis.crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    signatureBytes,
    new TextEncoder().encode(signingInput)
  );
}

function normalizeTeamDomain(raw) {
  let domain = String(raw ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .trim()
    .toLowerCase();
  if (domain && !domain.includes(".")) {
    domain = `${domain}.cloudflareaccess.com`;
  }
  return domain;
}

async function resolveRs256Keys(env, headerKid, fetchFn) {
  if (isConfiguredValue(env.CF_ACCESS_JWKS_JSON)) {
    const parsed = JSON.parse(env.CF_ACCESS_JWKS_JSON);
    const keys = Array.isArray(parsed?.keys) ? parsed.keys : [];
    return headerKid ? keys.filter((k) => k.kid === headerKid) : keys;
  }

  if (isConfiguredValue(env.CF_ACCESS_TEAM_DOMAIN) && typeof fetchFn === "function") {
    const domain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN);
    const res = await fetchFn(`https://${domain}/cdn-cgi/access/certs`, {
      redirect: "error"
    });
    if (!res.ok) return [];
    const data = await res.json();
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    return headerKid ? keys.filter((k) => k.kid === headerKid) : keys;
  }

  return [];
}

function extractJwtFromRequest(request) {
  const cfJwt = request.headers.get("cf-access-jwt-assertion");
  if (cfJwt && cfJwt.trim()) {
    return { jwt: cfJwt.trim(), source: "cf-access-jwt-assertion" };
  }
  const auth = request.headers.get("authorization");
  if (auth) {
    const match = auth.match(/^Bearer\s+(\S+)$/i);
    if (match) {
      return { jwt: match[1].trim(), source: "authorization-bearer" };
    }
  }
  return null;
}

export async function verifyOwnerRequest(request, env = {}, opts = {}) {
  const nowSec = Math.floor((typeof opts.now === "function" ? opts.now() : Date.now()) / 1000);
  const fetchFn = opts.fetchFn ?? ((...args) => globalThis.fetch(...args));

  if (!isConfiguredValue(env.OWNER_ALLOWED_EMAIL)) {
    return { ok: false, status: 401, code: "AUTH_OWNER_NOT_CONFIGURED" };
  }
  const allowedEmail = String(env.OWNER_ALLOWED_EMAIL).trim().toLowerCase();

  // Never trust raw Cf-Access-Authenticated-User-Email without a verified cryptographic JWT.
  const extracted = extractJwtFromRequest(request);
  if (!extracted) {
    return { ok: false, status: 401, code: "AUTH_TOKEN_MISSING" };
  }

  const parts = extracted.jwt.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, code: "AUTH_TOKEN_MALFORMED" };
  }

  let header;
  let payload;
  let signatureBytes;
  try {
    header = decodeJsonBase64Url(parts[0]);
    payload = decodeJsonBase64Url(parts[1]);
    signatureBytes = base64UrlToUint8Array(parts[2]);
  } catch {
    return { ok: false, status: 401, code: "AUTH_TOKEN_MALFORMED" };
  }

  const alg = String(header.alg ?? "");
  const signingInput = `${parts[0]}.${parts[1]}`;
  const isDevelopment = String(env.APP_ENV ?? "").trim().toLowerCase() === "development";

  // Fail-closed (H-1): In non-development or RS256 mode, CF_ACCESS_AUD and CF_ACCESS_TEAM_DOMAIN
  // MUST be explicitly configured (never skipped silently when missing or placeholder).
  const requireAccessClaims = !isDevelopment || alg === "RS256";
  if (requireAccessClaims) {
    if (!isConfiguredValue(env.CF_ACCESS_AUD)) {
      return { ok: false, status: 401, code: "AUTH_AUD_NOT_CONFIGURED" };
    }
    if (!isConfiguredValue(env.CF_ACCESS_TEAM_DOMAIN)) {
      return { ok: false, status: 401, code: "AUTH_ISS_NOT_CONFIGURED" };
    }
  }

  let signatureValid = false;

  if (alg === "RS256") {
    let candidateKeys = [];
    try {
      candidateKeys = await resolveRs256Keys(env, header.kid || null, fetchFn);
    } catch (err) {
      // Operator-only diagnostic (never returned to clients): error class + message, no secrets.
      console.error("AUTH_JWKS_FETCH_FAILED", String(err?.name || "Error"), String(err?.message || "").slice(0, 200));
      return { ok: false, status: 401, code: "AUTH_JWKS_FETCH_FAILED" };
    }
    if (candidateKeys.length === 0) {
      return { ok: false, status: 401, code: "AUTH_JWKS_KEY_NOT_FOUND" };
    }
    try {
      for (const jwk of candidateKeys) {
        if (await verifyRs256Signature(signingInput, signatureBytes, jwk)) {
          signatureValid = true;
          break;
        }
      }
    } catch {
      return { ok: false, status: 401, code: "AUTH_KEY_VERIFICATION_FAILED" };
    }
  } else if (alg === "HS256") {
    // HS256 is strictly restricted to local development/testing to prevent alg-confusion in production.
    const devSecret = String(env.DEV_JWT_HS256_SECRET ?? "");
    if (!isDevelopment || !isConfiguredValue(devSecret) || devSecret.length < 16) {
      return { ok: false, status: 401, code: "AUTH_ALG_NOT_ALLOWED" };
    }
    try {
      signatureValid = await verifyHs256Signature(signingInput, signatureBytes, devSecret);
    } catch {
      signatureValid = false;
    }
  } else {
    // Explicitly rejects alg: "none" and any unsupported algorithm.
    return { ok: false, status: 401, code: "AUTH_ALG_NOT_ALLOWED" };
  }

  if (!signatureValid) {
    return { ok: false, status: 401, code: "AUTH_SIGNATURE_INVALID" };
  }

  // Validate temporal claims (exp is mandatory)
  if (!Number.isFinite(payload.exp) || nowSec >= Number(payload.exp)) {
    return { ok: false, status: 401, code: "AUTH_TOKEN_EXPIRED" };
  }
  if (payload.nbf !== undefined && (!Number.isFinite(payload.nbf) || nowSec + CLOCK_SKEW_SEC < Number(payload.nbf))) {
    return { ok: false, status: 401, code: "AUTH_TOKEN_NOT_ACTIVE" };
  }
  if (payload.iat !== undefined && (!Number.isFinite(payload.iat) || Number(payload.iat) > nowSec + CLOCK_SKEW_SEC)) {
    return { ok: false, status: 401, code: "AUTH_TOKEN_FUTURE_IAT" };
  }

  // Validate audience (mandatory in production / RS256, or whenever configured in dev)
  if (requireAccessClaims || isConfiguredValue(env.CF_ACCESS_AUD)) {
    const allowedAuds = String(env.CF_ACCESS_AUD)
      .split(",")
      .map((s) => s.trim())
      .filter((s) => isConfiguredValue(s));
    const aud = payload.aud;
    const audMatch =
      allowedAuds.length > 0 &&
      (Array.isArray(aud) ? aud.some((a) => allowedAuds.includes(a)) : allowedAuds.includes(aud));
    if (!audMatch) {
      return { ok: false, status: 403, code: "AUTH_AUD_MISMATCH" };
    }
  }

  // Validate issuer (mandatory in production / RS256, or whenever configured in dev)
  if (requireAccessClaims || isConfiguredValue(env.CF_ACCESS_TEAM_DOMAIN)) {
    const domain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN);
    const expectedIss = `https://${domain}`;
    if (String(payload.iss ?? "").replace(/\/+$/, "").toLowerCase() !== expectedIss) {
      return { ok: false, status: 403, code: "AUTH_ISS_MISMATCH" };
    }
  }

  // Validate owner email identity
  const email = String(payload.email ?? "").trim().toLowerCase();
  if (!email) {
    return { ok: false, status: 403, code: "AUTH_EMAIL_MISSING" };
  }
  if (email !== allowedEmail) {
    return { ok: false, status: 403, code: "OWNER_EMAIL_MISMATCH" };
  }

  // Defense in depth: reject conflicting raw header if present
  const rawCfEmail = request.headers.get("cf-access-authenticated-user-email");
  if (rawCfEmail && rawCfEmail.trim().toLowerCase() !== email) {
    return { ok: false, status: 403, code: "AUTH_HEADER_CLAIM_MISMATCH" };
  }

  return {
    ok: true,
    status: 200,
    code: "AUTH_OK",
    ownerId: email,
    authSource: extracted.source,
    alg
  };
}

/**
 * Step 1 (Pre-body): Verify Telegram webhook secret header before reading/parsing any request body.
 */
export async function verifyTelegramSecretHeader(request, env = {}) {
  const configuredSecret = String(env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
  if (!isConfiguredValue(configuredSecret) || configuredSecret.length < 16) {
    return { ok: false, status: 401, code: "TELEGRAM_SECRET_NOT_CONFIGURED" };
  }

  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!providedSecret || !(await timingSafeEqualStrings(providedSecret, configuredSecret))) {
    return { ok: false, status: 401, code: "TELEGRAM_SECRET_INVALID" };
  }

  return { ok: true, status: 200, code: "TELEGRAM_SECRET_OK" };
}

/**
 * Step 2 (Post-body): Verify Telegram chat_id belongs to configured owner and extract text
 * strictly from the exact same verified event object (prevents mixed message/callback_query confusion).
 */
export function verifyTelegramOwnerChat(env = {}, body = null) {
  const allowedChatId = String(env.TELEGRAM_OWNER_CHAT_ID ?? "").trim();
  if (!isConfiguredValue(allowedChatId)) {
    return { ok: false, status: 403, code: "TELEGRAM_OWNER_NOT_CONFIGURED" };
  }

  let chatId = null;
  let text = "";
  if (body?.message && typeof body.message === "object") {
    chatId = body.message?.chat?.id ?? null;
    text = String(body.message?.text ?? "").trim();
  } else if (body?.callback_query && typeof body.callback_query === "object") {
    chatId = body.callback_query?.message?.chat?.id ?? null;
    text = String(body.callback_query?.data ?? "").trim();
  }

  if (chatId === null || chatId === undefined || String(chatId) !== allowedChatId) {
    return { ok: false, status: 403, code: "TELEGRAM_CHAT_UNAUTHORIZED" };
  }

  return {
    ok: true,
    status: 200,
    code: "TELEGRAM_AUTH_OK",
    ownerChatId: String(chatId),
    text
  };
}

export async function verifyTelegramWebhook(request, env = {}, body = null) {
  const secretCheck = await verifyTelegramSecretHeader(request, env);
  if (!secretCheck.ok) return secretCheck;
  return verifyTelegramOwnerChat(env, body);
}

export function evaluateExternalSendPolicy(env = {}, { provider = "unknown" } = {}) {
  const target = String(provider ?? "").trim().toLowerCase();

  // Hardcoded permanent block — cannot be disabled by environment variables
  if (PERMANENTLY_BLOCKED_PROVIDERS.has(target)) {
    return {
      allowed: false,
      status: 403,
      code: "FREE_GEMINI_PII_BLOCKED",
      message: "Free Gemini API is permanently blocked for personal data."
    };
  }

  if (String(env.EMERGENCY_KILL_SWITCH ?? "").trim().toLowerCase() === "true") {
    return {
      allowed: false,
      status: 503,
      code: "KILL_SWITCH_ACTIVE",
      message: "Emergency kill switch is active."
    };
  }

  const externalEnabled = String(env.EXTERNAL_SEND_ENABLED ?? "false").trim() === "true";
  if (!externalEnabled) {
    return {
      allowed: false,
      status: 403,
      code: "EXTERNAL_SEND_BLOCKED",
      message: "External transmission is disabled by default (EXTERNAL_SEND_ENABLED=false)."
    };
  }

  return {
    allowed: true,
    status: 200,
    code: "EXTERNAL_SEND_ALLOWED"
  };
}

/**
 * Streams request body with strict byte cap (aborts immediately when chunked body exceeds maxBytes).
 */
export async function readSafeJsonBody(request, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLen = Number(contentLengthHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE" };
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, code: "EMPTY_BODY" };
  }

  const chunks = [];
  let totalBytes = 0;
  const reader = request.body.getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore stream cancel errors
          }
          return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE" };
        }
        chunks.push(value);
      }
    }
  } catch {
    return { ok: false, status: 400, code: "BODY_READ_FAILED" };
  }

  if (totalBytes === 0) {
    return { ok: false, status: 400, code: "EMPTY_BODY" };
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(combined);
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, status: 400, code: "INVALID_JSON_OBJECT" };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON" };
  }
}

export function buildCorsHeaders(request, env = {}) {
  const origin = request?.headers?.get?.("origin");
  if (!origin) return {};
  const allowedRaw = String(env.APP_ORIGIN ?? "http://127.0.0.1:8788,http://localhost:8788")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // Strict exact-origin allowlist only (never wildcard `*` on authenticated APIs)
  if (!allowedRaw.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, cf-access-jwt-assertion, authorization, idempotency-key",
    vary: "Origin"
  };
}

export function jsonResponse(body, { status = 200, requestId = null, corsHeaders = null } = {}) {
  const headers = { ...SECURITY_HEADERS, ...(corsHeaders || {}) };
  if (requestId) {
    headers["x-request-id"] = requestId;
  }
  return noteBody(new Response(JSON.stringify(body), { status, headers }), body);
}
