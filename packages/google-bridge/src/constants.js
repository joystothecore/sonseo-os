/**
 * SONSEO OS — Memory Core v4 Contract Constants (M1-03 / BL-103)
 * Mirrors SONSEO_MEMORY_DB (12 sheets), V10.4.2-B import schema, and V10.4.2-E retrieval limits.
 */

export const MEMORY_CORE_SHEETS = Object.freeze([
  "MEMORIES",
  "CANDIDATES",
  "SOURCES",
  "CONFLICTS",
  "HISTORY",
  "PERMISSIONS",
  "SYNC_STATUS",
  "ENTITIES",
  "AUDIT_LOG",
  "SETTINGS",
  "PRIVATE_VERSIONS",
  "MEMORY_SYNC_STATE"
]);

export const MEMORY_CATEGORIES = Object.freeze([
  "project_dev",
  "profile_preference",
  "family_relationship",
  "health_medication",
  "finance",
  "work_study_goal",
  "credentials"
]);

export const SHAREABLE_LIFE_CATEGORIES = Object.freeze([
  "project_dev",
  "profile_preference",
  "work_study_goal",
  "health_medication",
  "family_relationship",
  "finance"
]);

export const MEMORY_CATEGORY_LABELS = Object.freeze({
  project_dev: "프로젝트 · 개발",
  profile_preference: "성향 · 취향",
  work_study_goal: "업무 · 학습 · 목표",
  health_medication: "건강 · 정신건강 · 복용약",
  family_relationship: "가족 · 인간관계",
  finance: "재정 (일반)",
  credentials: "자격증명 (저장 금지)"
});

export const PROHIBITED_CATEGORIES = new Set(["credentials"]);

export const SENSITIVITY_LEVELS = Object.freeze([
  "non_sensitive",
  "personal",
  "sensitive_personal",
  "prohibited"
]);

export const SENSITIVITY_RANK = Object.freeze(
  Object.assign(Object.create(null), {
    non_sensitive: 0,
    personal: 1,
    sensitive_personal: 2,
    prohibited: 99
  })
);

export const ALLOWED_RETRIEVAL_TIERS = new Set([
  "non_sensitive",
  "personal",
  "sensitive_personal"
]);

export const ALLOWED_TARGET_SURFACES = new Set([
  "local_owner",
  "external_ai"
]);

export const CATEGORY_DEFAULT_SENSITIVITY = Object.freeze({
  project_dev: "non_sensitive",
  profile_preference: "personal",
  work_study_goal: "personal",
  family_relationship: "sensitive_personal",
  health_medication: "sensitive_personal",
  finance: "sensitive_personal",
  credentials: "prohibited"
});

export const PROVIDERS = new Set(["openai", "google", "user_manual"]);

export const SURFACES = new Set([
  "chatgpt_memory",
  "chatgpt_export",
  "gemini_saved_info",
  "gemini_takeout",
  "user_document",
  "sonseo_chat"
]);

export const ORIGIN_TYPES = new Set([
  "user_direct_statement",
  "ai_saved_memory",
  "ai_inferred",
  "official_export",
  "user_approved_doc"
]);

export const FACT_TYPES = new Set([
  "user_stated_fact",
  "verified_record",
  "ai_inferred",
  "ai_speculation",
  "uncertain"
]);

export const IMPORT_CONFIRMATION_STATUSES = new Set([
  "unconfirmed",
  "user_reviewed_for_import",
  "needs_verification"
]);

export const RETRIEVAL_LIMITS = Object.freeze({
  DEFAULT_MAX_ITEMS: 5,
  MAX_ALLOWED_ITEMS: 20,
  DEFAULT_MAX_CHARS: 2000,
  MAX_ALLOWED_CHARS: 8000,
  MIN_ALLOWED_CHARS: 200,
  STALE_DAYS: 365
});

export const DEFAULT_SETTINGS = Object.freeze({
  owner_only_access: true,
  external_ai_sync_enabled: false,
  gemini_free_api_pii_send: false,
  auto_triggers_enabled: false,
  schema_version: "v4"
});
