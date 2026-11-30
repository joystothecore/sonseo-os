-- SONSEO OS Stage 1 M1 Local D1 Schema
-- Strictly operational state for synthetic development (M1-M3).

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'web',
  title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_owner_updated
  ON sessions (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT 'general',
  ai_provider TEXT NOT NULL DEFAULT 'deterministic',
  degraded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE INDEX IF NOT EXISTS idx_messages_session_created
  ON messages (session_id, created_at ASC);

CREATE TABLE IF NOT EXISTS memos (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'memo' CHECK (kind IN ('memo', 'idea', 'note')),
  content TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  source_channel TEXT NOT NULL DEFAULT 'web',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memos_owner_created
  ON memos (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_approvals_owner_status
  ON approvals (owner_id, status, expires_at);

CREATE TABLE IF NOT EXISTS ai_usage_events (
  id TEXT PRIMARY KEY,
  kst_day TEXT NOT NULL,
  kst_month TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'chat',
  outcome TEXT NOT NULL CHECK (outcome IN ('pending', 'success', 'failure', 'rejected')),
  error_code TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage_events (kst_day);
CREATE INDEX IF NOT EXISTS idx_ai_usage_month ON ai_usage_events (kst_month);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  layer TEXT NOT NULL,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('ALLOW', 'DENY', 'FALLBACK')),
  code TEXT NOT NULL,
  query_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON audit_logs (created_at DESC);
