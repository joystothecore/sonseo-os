-- SONSEO OS Stage 1 M2 Local D1 Schema Extension
-- Adds notification scheduling/control and Telegram update_id deduplication.

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'telegram' CHECK (channel IN ('telegram', 'web')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'snoozed', 'sent', 'cancelled')),
  idempotency_key TEXT NOT NULL UNIQUE,
  snooze_count INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_owner_status_sched
  ON notifications (owner_id, status, scheduled_at);

CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  received_at TEXT NOT NULL
);
