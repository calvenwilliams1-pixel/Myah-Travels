-- 0047: Portal offline-ready stamp (per-portal offline PWA, 2026-12-01).
-- Set when a member's device reports its portal cache is verified
-- complete (POST /api/portal/offline-ready), so the admin can see
-- "Offline ready ✓" per client. NULL = never reported.
-- Additive only: no existing table or row is touched.
-- Applied manually via sqlite3 (drizzle migrator has no journal).

ALTER TABLE portal_members ADD COLUMN offline_ready_at TEXT;
