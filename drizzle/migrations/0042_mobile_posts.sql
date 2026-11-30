-- 0042: mobile post builder (/m/posts).
--
-- 1. posts.revision — optimistic-concurrency counter for cross-device
--    editing (phone editor vs desktop). Every writer bumps it: the
--    /api/m/posts routes, desktop updatePost, and the scheduled-post
--    job. Existing rows start at 1.
-- 2. post_versions — safety snapshots taken before a content write to
--    a PUBLISHED post (throttled in app code to one per 10 minutes,
--    last 10 kept). Cheap insurance for real production data.
-- 3. Search-index trigger fixes. The 0001 triggers index every post
--    regardless of status, and lib/search queries search_index with
--    no status filter — so draft titles/content leak into the public
--    /api/search results. (Harmless while the site had no posts;
--    mobile autosave would make it real.) New triggers index only
--    status='published' AND deleted_at IS NULL, are scoped to the
--    columns that affect the index (cuts autosave churn), and the
--    backfill below rebuilds the post/guide/review rows.
--    Soft-delete still removes rows: the UPDATE OF deleted_at scope
--    fires the same trigger, which deletes then conditionally
--    re-inserts. The old *_soft_delete triggers are dropped as
--    redundant.
--
-- Applied manually via sqlite3 (drizzle migrator has no journal).

ALTER TABLE posts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
CREATE INDEX idx_posts_status_updated ON posts(status, updated_at);

CREATE TABLE post_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_post_versions_post_created ON post_versions(post_id, created_at DESC);

-- Posts triggers (replace 0001 versions)
DROP TRIGGER IF EXISTS posts_ai;
DROP TRIGGER IF EXISTS posts_au;
DROP TRIGGER IF EXISTS posts_soft_delete;

CREATE TRIGGER posts_ai AFTER INSERT ON posts
WHEN new.status = 'published' AND new.deleted_at IS NULL BEGIN
  INSERT INTO search_index (title, content, content_type, content_id)
  VALUES (new.title, new.content, 'post', new.id);
END;

CREATE TRIGGER posts_au AFTER UPDATE OF title, content, status, deleted_at ON posts BEGIN
  DELETE FROM search_index WHERE content_type = 'post' AND content_id = old.id;
  INSERT INTO search_index (title, content, content_type, content_id)
  SELECT new.title, new.content, 'post', new.id
  WHERE new.status = 'published' AND new.deleted_at IS NULL;
END;

-- Guides triggers (same leak, same fix)
DROP TRIGGER IF EXISTS guides_ai;
DROP TRIGGER IF EXISTS guides_au;
DROP TRIGGER IF EXISTS guides_soft_delete;

CREATE TRIGGER guides_ai AFTER INSERT ON guides
WHEN new.status = 'published' AND new.deleted_at IS NULL BEGIN
  INSERT INTO search_index (title, content, content_type, content_id)
  VALUES (new.title, new.content, 'guide', new.id);
END;

CREATE TRIGGER guides_au AFTER UPDATE OF title, content, status, deleted_at ON guides BEGIN
  DELETE FROM search_index WHERE content_type = 'guide' AND content_id = old.id;
  INSERT INTO search_index (title, content, content_type, content_id)
  SELECT new.title, new.content, 'guide', new.id
  WHERE new.status = 'published' AND new.deleted_at IS NULL;
END;

-- Reviews triggers (same leak, same fix)
DROP TRIGGER IF EXISTS reviews_ai;
DROP TRIGGER IF EXISTS reviews_au;
DROP TRIGGER IF EXISTS reviews_soft_delete;

CREATE TRIGGER reviews_ai AFTER INSERT ON reviews
WHEN new.status = 'published' AND new.deleted_at IS NULL BEGIN
  INSERT INTO search_index (title, content, content_type, content_id)
  VALUES (new.title, new.content, 'review', new.id);
END;

CREATE TRIGGER reviews_au AFTER UPDATE OF title, content, status, deleted_at ON reviews BEGIN
  DELETE FROM search_index WHERE content_type = 'review' AND content_id = old.id;
  INSERT INTO search_index (title, content, content_type, content_id)
  SELECT new.title, new.content, 'review', new.id
  WHERE new.status = 'published' AND new.deleted_at IS NULL;
END;

-- Backfill: rebuild post/guide/review index rows from published,
-- non-deleted content only. (field_values rows use a different
-- content_type and are untouched.)
DELETE FROM search_index WHERE content_type IN ('post', 'guide', 'review');
INSERT INTO search_index (title, content, content_type, content_id)
  SELECT title, content, 'post', id FROM posts
  WHERE status = 'published' AND deleted_at IS NULL;
INSERT INTO search_index (title, content, content_type, content_id)
  SELECT title, content, 'guide', id FROM guides
  WHERE status = 'published' AND deleted_at IS NULL;
INSERT INTO search_index (title, content, content_type, content_id)
  SELECT title, content, 'review', id FROM reviews
  WHERE status = 'published' AND deleted_at IS NULL;
