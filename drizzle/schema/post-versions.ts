import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

/**
 * Safety snapshots of a post taken before a content write to a
 * PUBLISHED post (migration 0042). Written by the /api/m/posts PATCH
 * path only, throttled to one snapshot per 10 minutes per post, last
 * 10 kept. Separate from `revisions` (which desktop updatePost writes
 * on every save) so mobile autosave never floods it.
 */
export const postVersions = sqliteTable(
  "post_versions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    postId: integer("post_id").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    idxPostVersionsPostCreated: index("idx_post_versions_post_created").on(
      table.postId,
      table.createdAt
    ),
  })
);
