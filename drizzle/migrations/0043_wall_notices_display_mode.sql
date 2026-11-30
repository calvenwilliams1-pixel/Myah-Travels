-- 0043_wall_notices_display_mode.sql
-- Wall notices/uploads/display-mode build (2026-11-30).
-- 1. portal_items.display_mode: per-item "card" (travellers tap to
--    open) vs "full" (visible on the wall). NULL = per-type default
--    (image/text full, pdf/office card) so existing walls render
--    exactly as before. No backfill.
-- 2. Notices composite index for the wall strip query
--    (portal + not-deleted, pinned first, newest first).
-- 3. email_queue.dedupe_key: unique when set, so a retried notice
--    post can never queue the same traveller email twice
--    (key shape: portal-notice:{noticeId}:member:{memberId}).
--    NULL keys (all existing rows and non-notice mail) never collide.

ALTER TABLE portal_items ADD COLUMN display_mode TEXT CHECK (display_mode IN ('card', 'full'));

CREATE INDEX IF NOT EXISTS idx_portal_notices_portal_active
  ON portal_notices (portal_id, deleted_at, is_pinned DESC, created_at DESC);

ALTER TABLE email_queue ADD COLUMN dedupe_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_queue_dedupe_key ON email_queue (dedupe_key);
