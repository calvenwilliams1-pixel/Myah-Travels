import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Undo tombstones for the phone app (mobile full pass, 2026-11-29).
 * Deleting a plan item or document from the phone snapshots the row
 * (plus child legs for segments) here and deletes the original, so
 * Undo can restore it with its original id. Zero changes to existing
 * read queries — a deletedAt column on itinerary_segments would need
 * every reader to filter, and one missed filter would show a deleted
 * flight to a client. Rows expire after 7 days; expiry is enforced on
 * read and purged opportunistically.
 */
export const mobileUndoTombstones = sqliteTable(
  "mobile_undo_tombstones",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind").notNull(), // "segment" | "document"
    itineraryId: integer("itinerary_id"),
    portalId: integer("portal_id"),
    label: text("label").notNull(),
    payloadJson: text("payload_json").notNull(),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    expiresAt: text("expires_at").notNull(),
  },
  (table) => ({
    idxTombstonesItinerary: index("idx_tombstones_itinerary").on(table.itineraryId),
    idxTombstonesPortal: index("idx_tombstones_portal").on(table.portalId),
    idxTombstonesExpires: index("idx_tombstones_expires").on(table.expiresAt),
  })
);
