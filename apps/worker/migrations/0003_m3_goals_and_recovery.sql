-- SONSEO OS Stage 1 M3 Local D1 Schema Extension
-- Adds goals management (M3-01) and interruption recovery tasks (M3-03).

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  horizon TEXT NOT NULL DEFAULT 'long' CHECK (horizon IN ('short', 'long')),
  reason TEXT NOT NULL,
  importance TEXT NOT NULL DEFAULT 'high' CHECK (importance IN ('low', 'medium', 'high')),
  done_criteria TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'archived')),
  progress_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_goals_owner_status
  ON goals (owner_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS recovery_tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  priority_score INTEGER NOT NULL DEFAULT 50,
  last_checkpoint TEXT NOT NULL,
  first_tiny_step TEXT NOT NULL,
  steps_json TEXT NOT NULL DEFAULT '[]',
  reward_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'paused' CHECK (status IN ('paused', 'in_progress', 'completed')),
  abort_reasons_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recovery_tasks_owner_status
  ON recovery_tasks (owner_id, status, priority_score DESC, updated_at DESC);
