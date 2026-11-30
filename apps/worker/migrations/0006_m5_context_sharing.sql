-- SONSEO OS Stage 1 M5 Migration (0006): Shared Profile & Context Package Audit/History Persistence
-- Stores versioned non_sensitive Shared Profiles and owner-approved Context Package handoff logs.

CREATE TABLE IF NOT EXISTS shared_profiles (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  version TEXT NOT NULL,
  access_tier TEXT NOT NULL DEFAULT 'non_sensitive',
  included_count INTEGER NOT NULL DEFAULT 0,
  profile_json TEXT NOT NULL,
  approved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shared_profiles_owner_created
  ON shared_profiles (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS context_packages (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  target_app TEXT NOT NULL,
  task_title TEXT NOT NULL,
  access_tier TEXT NOT NULL DEFAULT 'non_sensitive',
  included_fields_json TEXT NOT NULL,
  excluded_fields_json TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  approved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_packages_owner_created
  ON context_packages (owner_id, created_at DESC);
