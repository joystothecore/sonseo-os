/**
 * SONSEO OS — Memory Core Validation, Sanitization & Hash Utilities (M1-03)
 * Zero external dependencies; Web Crypto API compatible with Node 20+ and Cloudflare Workers.
 */

import {
  MEMORY_CATEGORIES,
  PROHIBITED_CATEGORIES,
  CATEGORY_DEFAULT_SENSITIVITY,
  SENSITIVITY_LEVELS,
  SENSITIVITY_RANK,
  PROVIDERS,
  SURFACES,
  ORIGIN_TYPES,
  FACT_TYPES,
  IMPORT_CONFIRMATION_STATUSES
} from "./constants.js";

const FORMULA_INJECTION_REGEX = /^[\s\u0000-\u001f]*[=+\-@]/;
const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d))?$/;
const SAFE_IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

const SECRET_VALUE_PATTERNS = [
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b1\/\/0[0-9A-Za-z_-]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /\b(?:password|passwd|pwd|pin|cvv|otp|secret_key|api[_-]?key|apikey|(?:access|refresh|auth|api)[_-]?token|client[_-]?secret|private[_-]?key)\s*(?:[:=]\s*|\s+)\S{4,}/i,
  /(?:비밀번호|비번|패스워드|카드번호|주민등록번호|인증번호|보안코드|핀번호)(?:\s*[:=는은이가]|\s)\s*\S{4,}/,
  /(?:계좌번호|계좌)(?:\s*[:=는은이가]|\s)\s*[\d*#](?:[\d*#-\s]{4,}[\d*#])/,
  /\b\d{6}-[1-4]\d{6}\b/,
  /\b(?:\d{4}[-\s]){3}\d{4}\b/,
  /\b\d{16}\b/,
  /\b\d{3}-\d{4,6}-\d{2,4}-\d{2,3}\b/,
  /\b\d{6}-\d{2}-\d{6}\b/,
  /\b(?!01[016789]-)\d{3,4}-\d{2,6}-\d{5,7}\b/,
  /\b(?!01[016789]-)(?!19\d\d-|20\d\d-)\d{4}-\d{4}-\d{4}\b/
];

const RESERVED_TAG_PATTERNS = [
  /<\s*\/?\s*(?:system|instruction|assistant|developer|memory|prompt|tool|context)\b[^>]*>/gi,
  /\[\s*\/?\s*(?:SYSTEM|INSTRUCTION|ASSISTANT|DEVELOPER|MEMORY_OVERRIDE|IGNORE_PREVIOUS|INST)\s*\]/gi,
  /<<\s*\/?\s*SYS\s*>>/gi,
  /<\|[^|>]{1,40}\|>/gi
];

export async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input ?? ""));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function queryHash12(query) {
  const hex = await sha256Hex(String(query ?? "").trim().toLowerCase());
  return hex.slice(0, 12);
}

export function neutralizeUntrustedText(text) {
  let result = String(text ?? "");
  let neutralizedCount = 0;

  for (const regex of RESERVED_TAG_PATTERNS) {
    regex.lastIndex = 0;
    result = result.replace(regex, () => {
      neutralizedCount += 1;
      return "[NEUTRALIZED_TAG]";
    });
  }

  return { text: result, neutralizedCount };
}

export function hasFormulaInjection(value) {
  return FORMULA_INJECTION_REGEX.test(String(value ?? ""));
}

export function hasSecretContent(value) {
  const raw = String(value ?? "");
  return SECRET_VALUE_PATTERNS.some((pat) => pat.test(raw));
}

export function isValidIdempotencyKey(value) {
  const s = String(value ?? "").trim();
  return SAFE_IDEMPOTENCY_KEY_REGEX.test(s) && !hasFormulaInjection(s) && !hasSecretContent(s);
}

export function validateCandidateInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, code: "INVALID_CANDIDATE_PAYLOAD", message: "Candidate payload must be an object." };
  }

  const category = String(input.category ?? "").trim();
  const subject = String(input.subject ?? "").trim();
  const attribute = String(input.attribute ?? "").trim();
  const value = String(input.value ?? "").trim();
  const confirmationStatus = String(input.confirmation_status ?? "unconfirmed").trim();
  const factType = String(input.fact_type ?? "user_stated_fact").trim();

  if (!MEMORY_CATEGORIES.includes(category)) {
    return { ok: false, code: "INVALID_CATEGORY", message: `Unsupported category: ${category}` };
  }
  if (PROHIBITED_CATEGORIES.has(category)) {
    return { ok: false, code: "CREDENTIALS_HARD_BLOCKED", message: "Credentials category is permanently prohibited." };
  }
  if (confirmationStatus === "confirmed") {
    return {
      ok: false,
      code: "AUTO_CONFIRM_FORBIDDEN",
      message: "Direct confirmed writes are forbidden; candidates must enter as pending review."
    };
  }
  if (!IMPORT_CONFIRMATION_STATUSES.has(confirmationStatus)) {
    return { ok: false, code: "INVALID_CONFIRMATION_STATUS", message: "Invalid confirmation_status." };
  }
  if (!FACT_TYPES.has(factType)) {
    return { ok: false, code: "INVALID_FACT_TYPE", message: "Invalid fact_type." };
  }

  if (!subject || subject.length > 100) {
    return { ok: false, code: "INVALID_SUBJECT", message: "Subject must be 1..100 characters." };
  }
  if (!attribute || attribute.length > 100) {
    return { ok: false, code: "INVALID_ATTRIBUTE", message: "Attribute must be 1..100 characters." };
  }
  if (!value || value.length > 4000) {
    return { ok: false, code: "INVALID_VALUE", message: "Value must be 1..4000 characters." };
  }

  const source = input.source || {
    provider: "user_manual",
    surface: "sonseo_chat",
    origin_type: "user_direct_statement",
    reference_label: "Synthetic Chat Input"
  };

  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return { ok: false, code: "INVALID_SOURCE_META", message: "Invalid source metadata." };
  }
  if (!PROVIDERS.has(source.provider) || !SURFACES.has(source.surface) || !ORIGIN_TYPES.has(source.origin_type)) {
    return { ok: false, code: "INVALID_SOURCE_META", message: "Invalid source metadata." };
  }

  const subCategory = String(input.sub_category ?? "").trim().slice(0, 120);
  const referenceLabel = String(source.reference_label ?? "Synthetic Input").trim().slice(0, 200);
  const entityId = input.entity_id ? String(input.entity_id).trim().slice(0, 120) : null;
  const notes = String(input.notes ?? "").trim().slice(0, 500);
  const key = (typeof input.key === "string" && input.key.trim() ? input.key.trim() : `${subject}.${attribute}`).slice(0, 200);

  // Validate ALL persisted string fields against spreadsheet formula injection & secrets (M-2)
  const fieldsToCheck = [
    subject,
    attribute,
    value,
    key,
    notes,
    subCategory,
    referenceLabel,
    entityId ?? ""
  ];
  for (const fieldVal of fieldsToCheck) {
    if (fieldVal && hasFormulaInjection(fieldVal)) {
      return { ok: false, code: "FORMULA_INJECTION_BLOCKED", message: "Spreadsheet formula prefix is blocked." };
    }
    if (fieldVal && hasSecretContent(fieldVal)) {
      return { ok: false, code: "SECRET_CONTENT_BLOCKED", message: "Credential or secret pattern detected and blocked." };
    }
  }

  // Validate temporal fields strictly as ISO-8601 or null (M-2)
  const dateFields = {};
  for (const dateKey of ["recorded_at", "effective_at", "valid_until", "last_verified_at"]) {
    const rawDate = input[dateKey];
    if (rawDate === undefined || rawDate === null || rawDate === "") {
      dateFields[dateKey] = null;
    } else if (typeof rawDate === "string" && ISO_8601_REGEX.test(rawDate.trim())) {
      dateFields[dateKey] = rawDate.trim();
    } else {
      return { ok: false, code: "INVALID_DATE_FORMAT", message: `${dateKey} must be ISO-8601 or null.` };
    }
  }

  const defaultSens = CATEGORY_DEFAULT_SENSITIVITY[category];
  const sensitivityLevel = input.sensitivity_level ? String(input.sensitivity_level).trim() : defaultSens;
  if (!SENSITIVITY_LEVELS.includes(sensitivityLevel)) {
    return { ok: false, code: "INVALID_SENSITIVITY_LEVEL", message: "Unsupported sensitivity level." };
  }
  if (sensitivityLevel === "prohibited") {
    return { ok: false, code: "PROHIBITED_SENSITIVITY_BLOCKED", message: "Prohibited sensitivity items cannot be stored." };
  }
  const requestedRank = Object.hasOwn(SENSITIVITY_RANK, sensitivityLevel) ? SENSITIVITY_RANK[sensitivityLevel] : 99;
  const defaultRank = Object.hasOwn(SENSITIVITY_RANK, defaultSens) ? SENSITIVITY_RANK[defaultSens] : 99;
  if (requestedRank < defaultRank) {
    return {
      ok: false,
      code: "SENSITIVITY_DOWNGRADE_FORBIDDEN",
      message: `Category ${category} cannot be downgraded below ${defaultSens}.`
    };
  }

  return {
    ok: true,
    normalized: {
      category,
      sub_category: subCategory,
      subject,
      attribute,
      key,
      value,
      fact_type: factType,
      confirmation_status: confirmationStatus,
      sensitivity_level: sensitivityLevel,
      source: {
        provider: source.provider,
        surface: source.surface,
        origin_type: source.origin_type,
        reference_label: referenceLabel
      },
      recorded_at: dateFields.recorded_at,
      effective_at: dateFields.effective_at,
      valid_until: dateFields.valid_until,
      last_verified_at: dateFields.last_verified_at,
      entity_id: entityId,
      notes
    }
  };
}
