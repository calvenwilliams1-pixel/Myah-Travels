import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { portals } from "./portals";
import { contentLibrary } from "./content-library";
import { itineraries } from "./itineraries";

export const portalItems = sqliteTable(
  "portal_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    portalId: integer("portal_id")
      .notNull()
      .references(() => portals.id, { onDelete: "cascade" }),
    sourceType: text("source_type").notNull().default("library"),
    contentLibraryId: integer("content_library_id").references(() => contentLibrary.id, {
      onDelete: "set null",
    }),
    itineraryId: integer("itinerary_id").references(() => itineraries.id, {
      onDelete: "cascade",
    }),
    title: text("title"),
    description: text("description"),
    type: text("type"),
    category: text("category"),
    filePath: text("file_path"),
    textContent: text("text_content"),
    position: integer("position").default(0),
    isVisible: integer("is_visible", { mode: "boolean" }).notNull().default(true),
    // "card" = travellers tap to open; "full" = visible on the wall.
    // NULL = per-type default (see lib/portal-items/display-mode.ts).
    // DB CHECK (0043) restricts values; Drizzle schema stays plain
    // like the other CHECK-backed columns here.
    displayMode: text("display_mode"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    idxPortalId: index("idx_portal_items_portal_id").on(table.portalId),
    idxPosition: index("idx_portal_items_position").on(table.portalId, table.position),
  })
);
