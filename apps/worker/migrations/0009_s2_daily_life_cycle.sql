-- SONSEO OS Stage 2 S2-M1~M3 Migration (0009): Daily Life Cycle & Proactive Preferences
-- Single-source design: references original event/task/goal/memory IDs without duplicating bodies.

CREATE TABLE IF NOT EXISTS proactive_prefs (
  owner_id TEXT PRIMARY KEY,
  morning_time_kst TEXT NOT NULL DEFAULT '06:30',
  evening_time_kst TEXT NOT NULL DEFAULT '21:30',
  dnd_start_kst TEXT NOT NULL DEFAULT '22:30',
  dnd_end_kst TEXT NOT NULL DEFAULT '06:30',
  max_non_essential_per_day INTEGER NOT NULL DEFAULT 2,
  default_core_task_count INTEGER NOT NULL DEFAULT 1,
  channel_prefs_json TEXT NOT NULL DEFAULT '{"web":true,"telegram":true}',
  paused_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_cycles (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kst_date TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Seoul',
  morning_started_at TEXT,
  is_late_start INTEGER NOT NULL DEFAULT 0,
  energy_mode TEXT NOT NULL DEFAULT 'normal' CHECK (energy_mode IN ('normal', 'low', 'recovery')),
  available_minutes INTEGER NOT NULL DEFAULT 0,
  conflicts_json TEXT NOT NULL DEFAULT '[]',
  data_freshness_json TEXT NOT NULL DEFAULT '{}',
  morning_analysis_mode TEXT NOT NULL DEFAULT 'deterministic_fallback' CHECK (morning_analysis_mode IN ('cloud_ai', 'deterministic_fallback')),
  morning_ai_calls INTEGER NOT NULL DEFAULT 0,
  morning_summary TEXT NOT NULL DEFAULT '',
  motivation_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'started', 'paused', 'skipped')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_id, kst_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_cycles_owner_date
  ON daily_cycles (owner_id, kst_date DESC);

CREATE TABLE IF NOT EXISTS daily_core_tasks (
  id TEXT PRIMARY KEY,
  cycle_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  kst_date TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('google_event', 'google_task', 'goal', 'recovery_task', 'new_candidate')),
  source_ref_id TEXT,
  title TEXT NOT NULL,
  selection_reason TEXT NOT NULL DEFAULT '',
  start_time_kst TEXT NOT NULL DEFAULT '',
  estimated_minutes INTEGER NOT NULL DEFAULT 30,
  steps_json TEXT NOT NULL DEFAULT '[]',
  reduced_fallback_json TEXT NOT NULL DEFAULT '{}',
  done_criteria TEXT NOT NULL DEFAULT '',
  is_lite_mode INTEGER NOT NULL DEFAULT 0,
  approval_status TEXT NOT NULL DEFAULT 'candidate' CHECK (approval_status IN ('candidate', 'approved', 'rejected', 'deferred')),
  execution_status TEXT NOT NULL DEFAULT 'pending' CHECK (execution_status IN ('pending', 'in_progress', 'completed', 'paused', 'deferred')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_core_tasks_owner_date
  ON daily_core_tasks (owner_id, kst_date DESC, created_at ASC);

CREATE TABLE IF NOT EXISTS daily_reviews (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kst_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'skipped', 'snoozed')),
  confirmed_outcomes_json TEXT NOT NULL DEFAULT '[]',
  achievements_text TEXT NOT NULL DEFAULT '',
  difficulties_text TEXT NOT NULL DEFAULT '',
  helpful_methods_text TEXT NOT NULL DEFAULT '',
  incomplete_reason TEXT NOT NULL DEFAULT '',
  next_day_handoff_note TEXT NOT NULL DEFAULT '',
  linked_memo_ids_json TEXT NOT NULL DEFAULT '[]',
  created_candidate_ids_json TEXT NOT NULL DEFAULT '[]',
  goodnight_mode TEXT NOT NULL DEFAULT 'deterministic_fallback' CHECK (goodnight_mode IN ('cloud_ai', 'deterministic_fallback')),
  goodnight_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_id, kst_date)
);
