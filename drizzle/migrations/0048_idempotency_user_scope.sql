-- Risky fix #10 (2026-12-02, bug-hunt pass1-r1 R15): idempotency keys
-- were global per (key, endpoint) — a second admin reusing the same
-- key got the first admin's stored response as a replay (or a 409
-- when the body differed). Keys are now scoped per user:
-- PRIMARY KEY (key, endpoint, user_id).
--
-- SQLite cannot alter a primary key, so this rebuilds the table.
-- Every existing row is copied; all rows already carry user_id
-- (verified 2026-12-02 before applying: prod 64 rows, preview 252,
-- work clone 4664, zero NULLs), so the new NOT NULL constraint holds
-- without a backfill. If a NULL ever appears, the INSERT fails loudly
-- and nothing is dropped — fix the row, then re-run.
CREATE TABLE idempotency_keys_new (
  key TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  request_hash TEXT,
  user_id INTEGER NOT NULL,
  response_json TEXT,
  status INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (key, endpoint, user_id)
);
INSERT INTO idempotency_keys_new (key, endpoint, request_hash, user_id, response_json, status, created_at)
  SELECT key, endpoint, request_hash, user_id, response_json, status, created_at FROM idempotency_keys;
DROP TABLE idempotency_keys;
ALTER TABLE idempotency_keys_new RENAME TO idempotency_keys;
CREATE INDEX idx_idempotency_keys_created_at ON idempotency_keys(created_at);
