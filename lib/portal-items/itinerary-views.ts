import { db } from "@/lib/db";
import { itineraries, portalItems, portals } from "@/drizzle/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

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

export function viewStateFromRows(rows: PortalItemRow[]): ItineraryViewState {
  // A view is ON when ANY of its rows is visible — the same rule the
  // client wall renders by (PortalWall filters to visible rows, then
  // takes the first glance/today it finds). With duplicate rows
  // (bug-hunt pass1-itinerary R5) the old last-row-wins Map could
  // report OFF while the wall still showed the view, depending on
  // row order; any-visible is order-independent and always agrees
  // with the wall. The toggle writers below also keep every
  // duplicate's visibility in sync, so in practice all rows agree.
  const anyVisible = (sourceType: string) =>
    rows.some((r) => r.sourceType === sourceType && r.isVisible !== false);
  return {
    full: anyVisible(VIEW_SOURCE_TYPE.full),
    glance: anyVisible(VIEW_SOURCE_TYPE.glance),
    today: anyVisible(VIEW_SOURCE_TYPE.today),
  };
}

/**
 * Thrown when a wall-view write targets a portal/itinerary pair
 * that doesn't exist or doesn't belong together (bug-hunt
 * pass1-itinerary R1+R2). The desktop routes map it to 404 — the
 * same answer /m's setItineraryViewComposite gives — so a trip
 * can never land on another portal's wall and a bogus portalId
 * is a clean 4xx instead of an unhandled FK 500.
 */
export class ItineraryViewNotFoundError extends Error {
  readonly status = 404;
  constructor(message: string) {
    super(message);
    this.name = "ItineraryViewNotFoundError";
  }
}

/**
 * Guard every wall-view write: the portal must exist (soft-deleted
 * counts as gone, like /m's loadPortalTx) and the itinerary must
 * belong to it (soft-deleted itineraries count as gone too).
 * Throws ItineraryViewNotFoundError; writes nothing.
 */
export async function assertItineraryViewTarget(
  portalId: number,
  itineraryId: number
): Promise<void> {
  const portalRows = await db
    .select()
    .from(portals)
    .where(eq(portals.id, portalId))
    .limit(1);
  if (!portalRows[0] || portalRows[0].deletedAt) {
    throw new ItineraryViewNotFoundError("Portal not found");
  }
  const itinRows = await db
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  const itin = itinRows[0];
  if (!itin || itin.deletedAt || itin.portalId !== portalId) {
    throw new ItineraryViewNotFoundError("Itinerary not found");
  }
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
 *
 * Check-and-insert run in one synchronous transaction
 * (pass1-itinerary R5): the old await-select-then-insert let two
 * concurrent ensures both see "no row" and both insert, creating
 * the duplicate rows that then defeated toggle-off. Inside the
 * transaction there is no await between check and write, so a
 * second ensure always sees the first one's row. Pre-existing
 * duplicates are all unhidden together (lowest id returned) so
 * toggle state and the wall agree; migration 0049's unique index
 * is the storage-layer backstop.
 */
export async function ensureItineraryViewAttached(
  portalId: number,
  itineraryId: number,
  viewType: ItineraryViewType
): Promise<{ itemId: number; created: boolean }> {
  await assertItineraryViewTarget(portalId, itineraryId);
  const sourceType = VIEW_SOURCE_TYPE[viewType];
  return db.transaction(
    (tx) => {
      const match = and(
        eq(portalItems.portalId, portalId),
        eq(portalItems.itineraryId, itineraryId),
        eq(portalItems.sourceType, sourceType)
      );
      const existing = tx.select().from(portalItems).where(match).all();
      if (existing.length > 0) {
        tx.update(portalItems).set({ isVisible: true }).where(match).run();
        return {
          itemId: Math.min(...existing.map((r) => r.id)),
          created: false,
        };
      }
      const items = tx
        .select({ position: portalItems.position })
        .from(portalItems)
        .where(eq(portalItems.portalId, portalId))
        .all();
      const nextPosition =
        items.length > 0
          ? Math.max(...items.map((i) => i.position ?? 0)) + 1
          : 0;
      const row = tx
        .insert(portalItems)
        .values({ portalId, sourceType, itineraryId, position: nextPosition })
        .returning()
        .get();
      return { itemId: row.id, created: true };
    },
    { behavior: "immediate" }
  );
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
  await assertItineraryViewTarget(portalId, itineraryId);
  if (on) {
    const { itemId } = await ensureItineraryViewAttached(portalId, itineraryId, viewType);
    return { itemId, on: true };
  }
  const sourceType = VIEW_SOURCE_TYPE[viewType];
  // Hide EVERY matching row (pass1-itinerary R5): duplicate rows
  // from the old concurrent-ensure race used to survive a
  // toggle-off — only the first row found was hidden, so the wall
  // kept rendering the view. All duplicates now flip together.
  return db.transaction(
    (tx) => {
      const match = and(
        eq(portalItems.portalId, portalId),
        eq(portalItems.itineraryId, itineraryId),
        eq(portalItems.sourceType, sourceType)
      );
      const existing = tx
        .select({ id: portalItems.id })
        .from(portalItems)
        .where(match)
        .all();
      if (existing.length === 0) return { itemId: null, on: false };
      tx.update(portalItems).set({ isVisible: false }).where(match).run();
      return { itemId: Math.min(...existing.map((r) => r.id)), on: false };
    },
    { behavior: "immediate" }
  );
}

/**
 * Auto-attach + heal (bugfix slice D, 2026-12-02).
 *
 * Phone-created trips never reached the client wall: the full
 * itinerary row was created only by desktop Attach, and /m had no
 * attach path. This helper closes that gap without ever touching
 * a row that already exists:
 *
 * - No rows at all for (portal, itinerary) -> insert full +
 *   glance + today, visible, at the end of the wall (exactly what
 *   desktop Attach does, defaults ON).
 * - Full row missing but other view rows exist -> insert the full
 *   row only. Glance/Day-by-Day rows are left exactly as they
 *   are, so a toggle turned off (hidden row) stays off.
 * - Full row present (visible or hidden) -> do nothing. A hidden
 *   full row is deliberate and is never unhidden or resurrected —
 *   unlike ensureItineraryViewAttached above, which unhides on
 *   purpose for the toggle routes.
 *
 * Check-and-insert runs in one transaction, so repeats and
 * concurrent calls cannot create duplicates.
 */

export interface WallRowsAttachResult {
  fullCreated: boolean;
  glanceCreated: boolean;
  todayCreated: boolean;
}

export function attachItineraryWallRowsIfAbsent(
  portalId: number,
  itineraryId: number
): WallRowsAttachResult {
  return db.transaction((tx) => {
    // Same ownership guard as the async writers, but a silent
    // no-op: the callers are trip-creation paths (which always
    // pass matching ids) and a heal helper must never fail a
    // creation. Mismatched or missing pairs attach nothing.
    const portalRow = tx
      .select()
      .from(portals)
      .where(eq(portals.id, portalId))
      .get();
    const itinRow = tx
      .select()
      .from(itineraries)
      .where(eq(itineraries.id, itineraryId))
      .get();
    if (
      !portalRow ||
      portalRow.deletedAt ||
      !itinRow ||
      itinRow.deletedAt ||
      itinRow.portalId !== portalId
    ) {
      return { fullCreated: false, glanceCreated: false, todayCreated: false };
    }
    const rows = tx
      .select()
      .from(portalItems)
      .where(
        and(
          eq(portalItems.portalId, portalId),
          eq(portalItems.itineraryId, itineraryId)
        )
      )
      .all();
    const hasFull = rows.some((r) => r.sourceType === VIEW_SOURCE_TYPE.full);
    if (hasFull) {
      return { fullCreated: false, glanceCreated: false, todayCreated: false };
    }
    const wall = tx
      .select({ position: portalItems.position })
      .from(portalItems)
      .where(eq(portalItems.portalId, portalId))
      .all();
    let nextPosition =
      wall.length > 0 ? Math.max(...wall.map((i) => i.position ?? 0)) + 1 : 0;
    const insertView = (viewType: ItineraryViewType) => {
      tx.insert(portalItems)
        .values({
          portalId,
          sourceType: VIEW_SOURCE_TYPE[viewType],
          itineraryId,
          position: nextPosition,
        })
        .run();
      nextPosition += 1;
    };
    if (rows.length === 0) {
      insertView("full");
      insertView("glance");
      insertView("today");
      return { fullCreated: true, glanceCreated: true, todayCreated: true };
    }
    insertView("full");
    return { fullCreated: true, glanceCreated: false, todayCreated: false };
  });
}

export interface BackfillHealedTrip {
  portalId: number;
  itineraryId: number;
  fullCreated: boolean;
  glanceCreated: boolean;
  todayCreated: boolean;
}

export interface BackfillResult {
  scanned: number;
  healed: BackfillHealedTrip[];
}

/**
 * One-time heal for trips created before auto-attach existed:
 * every live itinerary that belongs to a live portal but has no
 * full-itinerary wall row gains one (plus glance/today when it
 * has no wall rows at all). Additive inserts only — existing
 * rows, hidden or visible, are never modified, and re-running
 * is a no-op. Pass onlyItineraryIds to scope the scan (tests).
 *
 * Run: npx tsx scripts/backfill-itinerary-wall-rows.ts
 */
export async function backfillMissingItineraryWallRows(
  onlyItineraryIds?: number[]
): Promise<BackfillResult> {
  const conditions = [
    isNull(itineraries.deletedAt),
    eq(itineraries.isArchived, false),
  ];
  if (onlyItineraryIds && onlyItineraryIds.length > 0) {
    conditions.push(inArray(itineraries.id, onlyItineraryIds));
  }
  const candidates = await db
    .select({ id: itineraries.id, portalId: itineraries.portalId })
    .from(itineraries)
    .where(and(...conditions));
  const portalRows = await db
    .select({ id: portals.id, deletedAt: portals.deletedAt })
    .from(portals);
  const livePortalIds = new Set(
    portalRows.filter((p) => !p.deletedAt).map((p) => p.id)
  );
  let scanned = 0;
  const healed: BackfillHealedTrip[] = [];
  for (const candidate of candidates) {
    if (candidate.portalId == null) continue;
    if (!livePortalIds.has(candidate.portalId)) continue;
    scanned += 1;
    const result = attachItineraryWallRowsIfAbsent(
      candidate.portalId,
      candidate.id
    );
    if (result.fullCreated) {
      healed.push({
        portalId: candidate.portalId,
        itineraryId: candidate.id,
        ...result,
      });
    }
  }
  return { scanned, healed };
}
