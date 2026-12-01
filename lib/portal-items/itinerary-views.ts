import { db } from "@/lib/db";
import { portalItems } from "@/drizzle/schema";
import { and, eq } from "drizzle-orm";

/**
 * Itinerary wall views (parity fix slice C, 2026-12-01).
 *
 * One itinerary can appear on a portal wall three ways, each its own
 * portal_items row: "full" (the itinerary card), "glance" (At a
 * Glance sidebar) and "today" (Day by Day banner). Glance and Day by
 * Day are per-portal toggles, ON by default: attaching the full view
 * attaches both derived views too. Turning a toggle off hides the
 * row (isVisible=false — same as the wall's hide), turning it back
 * on unhides or re-attaches. Rows are never deleted by a toggle, so
 * position survives an off/on round trip.
 */

export type ItineraryViewType = "full" | "glance" | "today";

export const VIEW_SOURCE_TYPE: Record<ItineraryViewType, string> = {
  full: "itinerary",
  glance: "itinerary_glance",
  today: "itinerary_today",
};

export interface ItineraryViewState {
  full: boolean;
  glance: boolean;
  today: boolean;
}

type PortalItemRow = typeof portalItems.$inferSelect;

function viewOn(row: PortalItemRow | undefined): boolean {
  return !!row && row.isVisible !== false;
}

export function viewStateFromRows(rows: PortalItemRow[]): ItineraryViewState {
  const byType = new Map(rows.map((r) => [r.sourceType, r]));
  return {
    full: viewOn(byType.get(VIEW_SOURCE_TYPE.full)),
    glance: viewOn(byType.get(VIEW_SOURCE_TYPE.glance)),
    today: viewOn(byType.get(VIEW_SOURCE_TYPE.today)),
  };
}

export async function getItineraryViewState(
  portalId: number,
  itineraryId: number
): Promise<ItineraryViewState> {
  const rows = await db
    .select()
    .from(portalItems)
    .where(
      and(eq(portalItems.portalId, portalId), eq(portalItems.itineraryId, itineraryId))
    );
  return viewStateFromRows(rows);
}

/**
 * Attach one view if it isn't there yet; unhide it if it is. Returns
 * the row id and whether a new row was created. Idempotent — the
 * toggle routes and the default-on attach both use this.
 */
export async function ensureItineraryViewAttached(
  portalId: number,
  itineraryId: number,
  viewType: ItineraryViewType
): Promise<{ itemId: number; created: boolean }> {
  const sourceType = VIEW_SOURCE_TYPE[viewType];
  const existing = await db
    .select()
    .from(portalItems)
    .where(
      and(
        eq(portalItems.portalId, portalId),
        eq(portalItems.itineraryId, itineraryId),
        eq(portalItems.sourceType, sourceType)
      )
    )
    .limit(1);
  if (existing[0]) {
    if (existing[0].isVisible === false) {
      await db
        .update(portalItems)
        .set({ isVisible: true })
        .where(eq(portalItems.id, existing[0].id));
    }
    return { itemId: existing[0].id, created: false };
  }
  const items = await db
    .select()
    .from(portalItems)
    .where(eq(portalItems.portalId, portalId));
  const nextPosition =
    items.length > 0 ? Math.max(...items.map((i) => i.position ?? 0)) + 1 : 0;
  const result = await db
    .insert(portalItems)
    .values({ portalId, sourceType, itineraryId, position: nextPosition })
    .returning();
  return { itemId: result[0].id, created: true };
}

/**
 * Flip one derived view (glance/today) on or off for a portal.
 * On = attach-or-unhide; off = hide (the row stays, so the wall's
 * own hide/show and position are untouched).
 */
export async function setItineraryView(
  portalId: number,
  itineraryId: number,
  viewType: "glance" | "today",
  on: boolean
): Promise<{ itemId: number | null; on: boolean }> {
  if (on) {
    const { itemId } = await ensureItineraryViewAttached(portalId, itineraryId, viewType);
    return { itemId, on: true };
  }
  const sourceType = VIEW_SOURCE_TYPE[viewType];
  const existing = await db
    .select()
    .from(portalItems)
    .where(
      and(
        eq(portalItems.portalId, portalId),
        eq(portalItems.itineraryId, itineraryId),
        eq(portalItems.sourceType, sourceType)
      )
    )
    .limit(1);
  if (!existing[0]) return { itemId: null, on: false };
  await db
    .update(portalItems)
    .set({ isVisible: false })
    .where(eq(portalItems.id, existing[0].id));
  return { itemId: existing[0].id, on: false };
}
