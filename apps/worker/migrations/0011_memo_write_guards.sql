-- Additive only. Old rows use created_at as their initial version.
-- SQLite permits multiple NULL keys, retaining legacy unkeyed inserts.
ALTER TABLE memos ADD COLUMN updated_at TEXT;
ALTER TABLE memos ADD COLUMN idempotency_key TEXT;
ALTER TABLE memos ADD COLUMN request_hash TEXT;
CREATE UNIQUE INDEX idx_memos_owner_request ON memos(owner_id, idempotency_key);
