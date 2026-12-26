/**
 * SONSEO OS — Cloudflare Pages Functions Same-Origin API Proxy (M4-07 / M4-08 P0)
 *
 * Forwards authenticated same-origin `/api/*` requests from `sonseo-os-web.pages.dev`
 * directly to the `sonseo-os-worker` Cloudflare Service Binding (`env.SONSEO_API`).
 *
 * Security boundaries:
 * - Only forwards allowlisted methods (GET, POST, PATCH, DELETE, OPTIONS).
 * - Only forwards allowlisted headers (content-type, cf-access-jwt-assertion,
 *   cf-access-authenticated-user-email, idempotency-key, origin).
 * - Worker STILL independently verifies RS256 JWT (iss, aud, exp, owner email).
 */

const ALLOWED_METHODS = new Set(["GET", "POST", "PATCH", "DELETE", "OPTIONS"]);
const FORWARDED_HEADERS = [
  "content-type",
  "cf-access-jwt-assertion",
  "cf-access-authenticated-user-email",
  "idempotency-key",
  "origin"
];

export async function onRequest(context) {
  const { request, env } = context;
  const method = String(request.method || "GET").toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return new Response(JSON.stringify({ ok: false, code: "METHOD_NOT_ALLOWED" }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  }

  if (!env?.SONSEO_API || typeof env.SONSEO_API.fetch !== "function") {
    return new Response(JSON.stringify({ ok: false, code: "WORKER_BINDING_NOT_CONFIGURED" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, "https://sonseo-os-worker.internal");

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  const init = {
    method,
    headers,
    redirect: "manual"
  };
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    init.body = request.body;
  }

  return env.SONSEO_API.fetch(new Request(targetUrl.toString(), init));
}
