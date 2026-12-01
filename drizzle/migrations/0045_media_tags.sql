-- 0045: photo hashtags (Hashtags build, 2026-12-01).
-- Flat join table media_tags(media_id, tag, created_at).
-- media.id is INTEGER (autoincrement), so media_id is INTEGER.
-- Tags are bare slugs normalized in app code by normaliseTagName
-- (lib/content/index.ts — same normalizer as post tags; SQLite
-- only stores/compares the already-normalized strings).
-- Additive only: no existing table or row is touched.
-- Applied manually via sqlite3 (drizzle migrator has no journal).

CREATE TABLE media_tags (
  media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (media_id, tag)
);

CREATE INDEX idx_media_tags_tag ON media_tags(tag);
