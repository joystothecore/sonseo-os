-- Preserve existing notification rows and status values.
ALTER TABLE notifications ADD COLUMN delivery_state TEXT
  NOT NULL DEFAULT 'pending'
  CHECK (delivery_state IN (
    'pending', 'dispatching', 'delivered',
    'failed', 'uncertain', 'legacy_unverified'
  ));

UPDATE notifications
SET delivery_state = 'legacy_unverified'
WHERE status = 'sent';

CREATE INDEX IF NOT EXISTS idx_notifications_delivery_due
ON notifications (
  owner_id, channel, delivery_state, status, scheduled_at
);
