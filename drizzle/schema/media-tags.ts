import { sqliteTable, integer, text, primaryKey, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { media } from "./media";

// Photo hashtags (migration 0045, 2026-12-01). Flat join table:
// one row per (photo, tag). Tags are stored as bare slugs
// normalized by normaliseTagName (lib/content) — the same
// normalizer post tags use, so photos and posts share one tag
// vocabulary. Display adds the # prefix; storage never has it.
export const mediaTags = sqliteTable(
  "media_tags",
  {
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.mediaId, table.tag] }),
    idxMediaTagsTag: index("idx_media_tags_tag").on(table.tag),
  })
);
