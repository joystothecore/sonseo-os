import {
  ALLOWED_RETRIEVAL_TIERS,
  hasFormulaInjection,
  hasSecretContent,
  SHAREABLE_LIFE_CATEGORIES
} from "@sonseo/google-bridge";

export const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DATE_KST_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const ALLOWED_SURFACES = new Set(["local_owner", "external_ai"]);

export const SHAREABLE_LIFE_CATEGORY_SET = new Set(SHAREABLE_LIFE_CATEGORIES);

export function validateIncludeCategories(rawCategories) {
  if (rawCategories === undefined || rawCategories === null) {
    return { ok: true, explicit: false, categories: null };
  }
  if (!Array.isArray(rawCategories)) {
    return { ok: false, status: 400, code: "INVALID_CATEGORIES" };
  }
  const unique = [];
  const seen = new Set();
  for (const raw of rawCategories) {
    const cat = String(raw ?? "").trim().toLowerCase();
    if (!cat) continue;
    if (cat === "credentials") {
      return { ok: false, status: 403, code: "CREDENTIALS_HARD_BLOCKED" };
    }
    if (!SHAREABLE_LIFE_CATEGORY_SET.has(cat)) {
      return { ok: false, status: 400, code: "INVALID_CATEGORY" };
    }
    if (!seen.has(cat)) {
      seen.add(cat);
      unique.push(cat);
    }
  }
  return { ok: true, explicit: true, categories: unique };
}

const CONFIRMED_MEMORY_STATUS_ALLOWLIST = new Set(["", "confirmed", "verified", "user_confirmed", "approved"]);

export function safeFilterShareableMemories(items, allowedCategorySet = null) {
  if (!Array.isArray(items)) return [];
  return items.filter((m) => {
    if (!m || typeof m !== "object") return false;
    const cat = String(m.category || "").trim().toLowerCase();
    if (cat === "credentials" || !SHAREABLE_LIFE_CATEGORY_SET.has(cat)) return false;
    if (allowedCategorySet && !allowedCategorySet.has(cat)) return false;
    if (m.is_revoked === true || String(m.is_revoked || "").trim().toLowerCase() === "true") return false;
    if (String(m.sensitivity_level || "").toLowerCase() === "prohibited") return false;
    const confStatus = String(m.confirmation_status ?? "").trim().toLowerCase();
    if (!CONFIRMED_MEMORY_STATUS_ALLOWLIST.has(confStatus)) return false;
    if (hasFormulaInjection(m.value) || hasFormulaInjection(m.key)) return false;
    if (hasSecretContent(m.value) || hasSecretContent(m.key)) return false;
    return true;
  });
}

export function groupMemoriesByCategory(items) {
  const grouped = {};
  for (const cat of SHAREABLE_LIFE_CATEGORIES) {
    grouped[cat] = [];
  }
  for (const item of items) {
    const cat = SHAREABLE_LIFE_CATEGORY_SET.has(item.category) ? item.category : "profile_preference";
    grouped[cat].push(item);
  }
  return grouped;
}

export function validateSensitivityAndSurface(maxSensitivityRaw, surfaceRaw = "local_owner") {
  const maxSensitivity = String(maxSensitivityRaw ?? "personal").trim();
  const surface = String(surfaceRaw ?? "local_owner").trim();

  if (!ALLOWED_SURFACES.has(surface)) {
    return { ok: false, status: 400, code: "INVALID_TARGET_SURFACE" };
  }
  if (maxSensitivity === "prohibited") {
    return { ok: false, status: 403, code: "ACCESS_LEVEL_DENIED" };
  }
  if (!ALLOWED_RETRIEVAL_TIERS.has(maxSensitivity)) {
    return { ok: false, status: 400, code: "INVALID_SENSITIVITY_TIER" };
  }
  if (surface === "external_ai" && maxSensitivity !== "non_sensitive") {
    return { ok: false, status: 403, code: "EXTERNAL_SENSITIVE_ACCESS_DENIED" };
  }
  return { ok: true, maxSensitivity, surface };
}
