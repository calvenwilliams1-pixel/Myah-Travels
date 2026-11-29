import { sqliteTable, text, integer, index, unique } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { portals } from "./portals";
import { portalMembers } from "./portal-members";

/**
 * Read-tracking (companion plan, 2026-11-29): one row per member per
 * tracked item. itemKind is "document" (portal_items id), "itinerary"
 * (itineraries id) or "wall" (the portal id itself, for last-visited).
 * lastSeenVersion stores the itinerary revision the member last saw;
 * the admin compares it to itineraries.revision to show "updated
 * since they last looked". Promo portal views are never recorded.
 */
export const portalItemViews = sqliteTable(
  "portal_item_views",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    portalId: integer("portal_id")
      .notNull()
      .references(() => portals.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => portalMembers.id, { onDelete: "cascade" }),
    itemKind: text("item_kind").notNull(),
    itemId: integer("item_id").notNull(),
    firstViewedAt: text("first_viewed_at").default(sql`CURRENT_TIMESTAMP`),
    lastViewedAt: text("last_viewed_at").default(sql`CURRENT_TIMESTAMP`),
    viewCount: integer("view_count").notNull().default(1),
    lastSeenVersion: integer("last_seen_version"),
  },
  (table) => ({
    unqMemberItem: unique("unq_portal_item_views_member_item").on(
      table.memberId,
      table.itemKind,
      table.itemId
    ),
    idxPortalId: index("idx_portal_item_views_portal_id").on(table.portalId),
    idxMemberId: index("idx_portal_item_views_member_id").on(table.memberId),
  })
);
