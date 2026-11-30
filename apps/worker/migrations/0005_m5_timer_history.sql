-- SONSEO OS: Micro-Start Timer Session History (for future lifestyle feedback)
CREATE TABLE IF NOT EXISTS timer_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  task_title TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  abort_reason TEXT,
  energy_mode TEXT NOT NULL DEFAULT 'normal',
  finished_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_timer_sessions_owner_time
  ON timer_sessions (owner_id, finished_at DESC);
