-- SONSEO OS Stage 1 M4 Migration (0004): Atomic Multi-Isolate AI Quota Counters
-- Enforces KST daily call cap (default 30) and monthly USD hard cap (default $2.00)
-- across concurrent Cloudflare Worker isolates using integer micro-USD arithmetic.

CREATE TABLE IF NOT EXISTS ai_daily_quota (
  kst_day TEXT PRIMARY KEY,
  reserved_calls INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_monthly_quota (
  kst_month TEXT PRIMARY KEY,
  reserved_calls INTEGER NOT NULL DEFAULT 0,
  spent_micro_usd INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
