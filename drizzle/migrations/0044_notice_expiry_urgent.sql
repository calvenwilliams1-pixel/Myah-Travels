-- 0044_notice_expiry_urgent.sql
-- Notice settings build (2026-11-30).
-- 1. portal_notices.expires_at: optional auto-expire. NULL = never
--    expires (every existing notice). When set (ISO timestamp), the
--    notice stops rendering on the client wall and in previews once
--    the time passes; the /m manager still lists it so it can be
--    edited or deleted. Filtered at read — no sweep job.
-- 2. portal_notices.is_urgent: "Mark as urgent" flag. Urgent notices
--    email travellers on first post (attention copy + portal link)
--    and carry an "Important" badge on the wall. Existing rows are
--    not urgent.

ALTER TABLE portal_notices ADD COLUMN expires_at TEXT;

ALTER TABLE portal_notices ADD COLUMN is_urgent INTEGER NOT NULL DEFAULT 0;
