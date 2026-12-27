// The sign-in to Google: a short-lived token, renewed when it runs out.
import { fetchWithTimeout } from "./request.js";

const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * 1. Google OAuth2 Access Token Provider (fail-closed, single-flight refresh)
 */
export function createGoogleOAuthClient({
  clientId,
  clientSecret,
  refreshToken,
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  timeoutMs = 10000
} = {}) {
  let cachedAccessToken = null;
  let expiresAtMs = 0;
  let reauthRequired = false;
  let inFlight = null;

  async function fetchFreshAccessToken() {
    if (reauthRequired) {
      const err = new Error("Google OAuth refresh token revoked or expired; manual re-consent required.");
      err.code = "GOOGLE_OAUTH_REAUTH_REQUIRED";
      throw err;
    }
    if (!clientId || !clientSecret || !refreshToken) {
      const err = new Error("Google OAuth configuration incomplete.");
      err.code = "GOOGLE_OAUTH_NOT_CONFIGURED";
      throw err;
    }
    if (typeof fetchFn !== "function") {
      const err = new Error("Fetch unavailable.");
      err.code = "GOOGLE_FETCH_UNAVAILABLE";
      throw err;
    }

    const body = new URLSearchParams({
      client_id: String(clientId),
      client_secret: String(clientSecret),
      refresh_token: String(refreshToken),
      grant_type: "refresh_token"
    });

    const response = await fetchWithTimeout(
      fetchFn,
      GOOGLE_OAUTH_TOKEN_URL,
      {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString()
      },
      timeoutMs
    );

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.access_token) {
      console.error("GOOGLE_OAUTH_REFRESH_ERROR", response.status, String(data?.error || "unknown").slice(0, 60));
      if (data?.error === "invalid_grant" || response.status === 400 || response.status === 401) {
        reauthRequired = true;
        cachedAccessToken = null;
        expiresAtMs = 0;
        const err = new Error("Google OAuth grant invalid or expired.");
        err.code = "GOOGLE_OAUTH_REAUTH_REQUIRED";
        throw err;
      }
      const err = new Error(`Google OAuth token refresh failed (${response.status}).`);
      err.code = "GOOGLE_OAUTH_REFRESH_FAILED";
      throw err;
    }

    const expiresInSec = Math.max(60, Number(data.expires_in) || 3600);
    cachedAccessToken = String(data.access_token);
    expiresAtMs = now() + expiresInSec * 1000;
    return cachedAccessToken;
  }

  async function getAccessToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && cachedAccessToken && now() < expiresAtMs - 60_000) {
      return cachedAccessToken;
    }
    if (!inFlight) {
      inFlight = fetchFreshAccessToken().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  function invalidate() {
    cachedAccessToken = null;
    expiresAtMs = 0;
  }

  return {
    getAccessToken,
    invalidate,
    isReauthRequired: () => reauthRequired
  };
}
