-- Phase 2a (2026-11-29): idempotency request hashing + user scoping.
-- request_hash lets the server detect a key reused with a different
-- body (409). status stores the HTTP status to replay. user_id
-- records who made the call. The table shipped empty with 0036, so
-- no backfill is needed.
ALTER TABLE idempotency_keys ADD COLUMN request_hash TEXT;
ALTER TABLE idempotency_keys ADD COLUMN user_id INTEGER;
ALTER TABLE idempotency_keys ADD COLUMN status INTEGER;
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created_at ON idempotency_keys(created_at);
