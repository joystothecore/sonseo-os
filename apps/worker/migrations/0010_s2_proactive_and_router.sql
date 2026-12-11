-- Stage 2 S2-M4 & S2-M5: Proactive Event Control, Isolated Call/Email Candidate Queue & Minimal AI Router Log
-- P0 invariants:
-- 1. proactive_events enforces per-owner deduplication via UNIQUE(owner_id, dedup_key)
-- 2. proactive_candidates isolates call/email extracted items as review_status='pending' (zero raw transcript/email storage)
-- 3. ai_router_logs stores ONLY minimal metadata & 12-char input_hash (zero raw text, tokens, or secrets)

CREATE TABLE IF NOT EXISTS proactive_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kst_date TEXT NOT NULL,
  event_type TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'web',
  dedup_key TEXT NOT NULL,
  is_essential INTEGER NOT NULL DEFAULT 0,
  decision TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  snoozed_until TEXT,
  feedback TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_id, dedup_key)
);

CREATE INDEX IF NOT EXISTS idx_proactive_events_owner_date
  ON proactive_events(owner_id, kst_date, decision);

CREATE TABLE IF NOT EXISTS proactive_candidates (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  source_ref_id TEXT,
  candidate_type TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date_kst TEXT,
  due_time_kst TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending',
  approved_approval_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_proactive_candidates_owner_status
  ON proactive_candidates(owner_id, review_status, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_router_logs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kst_month TEXT NOT NULL,
  route TEXT NOT NULL,
  provider TEXT NOT NULL,
  task_type TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0,
  input_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_router_logs_owner_month
  ON ai_router_logs(owner_id, kst_month, created_at DESC);
