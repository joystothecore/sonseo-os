CREATE TABLE IF NOT EXISTS now_state (
  owner_id TEXT PRIMARY KEY,
  data_json TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS now_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  day_kst TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('done', 'spend', 'postpone', 'reason')),
  task_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  minutes INTEGER NOT NULL DEFAULT 0,
  counts_today INTEGER NOT NULL DEFAULT 0,
  left_count INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  undone_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_now_events_owner_day
  ON now_events (owner_id, day_kst);
