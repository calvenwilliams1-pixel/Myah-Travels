import { and, desc, eq, isNotNull, isNull, like, or } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  itineraries,
  portalItems,
  portalItemViews,
  portalMembers,
  portals,
} from "@/drizzle/schema";
import { parseDbTimestamp } from "@/lib/portal";

/**
 * Read-tracking (companion plan, 2026-11-29).
 *
 * One row per member per tracked item. A repeat view inside the
 * dedupe window updates lastViewedAt only; outside it, viewCount
 * increments too. The admin shows dates, not counts — the count is
 * a rough "how often" signal, the dates are what Myah acts on.
 *
 * Promo portal views are never recorded: casual browsing of the
 * public deals portal would drown the real client signal.
 */

export const VIEW_DEDUPE_MINUTES = 30;

export type TrackedItemKind = "document" | "itinerary" | "wall";

export interface RecordViewArgs {
  portalId: number;
  memberId: number;
  itemKind: TrackedItemKind;
  itemId: number;
  /** Injectable clock for tests; defaults to the real now. */
  now?: Date;
}

/**
 * Record one view. Returns false (and writes nothing) when the
 * portal is the promo portal or the item does not belong to the
 * portal — callers treat false as "not tracked", never an error.
 */
export async function recordView(args: RecordViewArgs): Promise<boolean> {
  const now = args.now ?? new Date();

  const portalRows = await db
    .select({ isPromo: portals.isPromo })
    .from(portals)
    .where(eq(portals.id, args.portalId))
    .limit(1);
  if (portalRows.length === 0 || portalRows[0].isPromo) return false;

  let revision: number | undefined;
  if (args.itemKind === "document") {
    const item = await db
      .select({ id: portalItems.id })
      .from(portalItems)
      .where(
        and(
          eq(portalItems.id, args.itemId),
          eq(portalItems.portalId, args.portalId)
        )
      )
      .limit(1);
    if (item.length === 0) return false;
  } else if (args.itemKind === "itinerary") {
    const itin = await db
      .select({ id: itineraries.id, revision: itineraries.revision })
      .from(itineraries)
      .where(
        and(
          eq(itineraries.id, args.itemId),
          eq(itineraries.portalId, args.portalId)
        )
      )
      .limit(1);
    if (itin.length === 0) return false;
    revision = itin[0].revision;
  } else {
    // Wall views are keyed by the portal id itself.
    if (args.itemId !== args.portalId) return false;
  }

  const nowIso = now.toISOString();
  const existing = await db
    .select()
    .from(portalItemViews)
    .where(
      and(
        eq(portalItemViews.memberId, args.memberId),
        eq(portalItemViews.itemKind, args.itemKind),
        eq(portalItemViews.itemId, args.itemId)
      )
    )
    .limit(1);

  if (existing.length === 0) {
    await db.insert(portalItemViews).values({
      portalId: args.portalId,
      memberId: args.memberId,
      itemKind: args.itemKind,
      itemId: args.itemId,
      firstViewedAt: nowIso,
      lastViewedAt: nowIso,
      viewCount: 1,
      lastSeenVersion: revision ?? null,
    });
    return true;
  }

  const row = existing[0];
  const last = row.lastViewedAt ? parseDbTimestamp(row.lastViewedAt) : null;
  const withinWindow =
    last !== null &&
    now.getTime() - last.getTime() < VIEW_DEDUPE_MINUTES * 60_000;

  await db
    .update(portalItemViews)
    .set({
      lastViewedAt: nowIso,
      viewCount: withinWindow ? row.viewCount : row.viewCount + 1,
      ...(revision !== undefined ? { lastSeenVersion: revision } : {}),
    })
    .where(eq(portalItemViews.id, row.id));
  return true;
}

export interface RecordOfflineReadyArgs {
  portalId: number;
  memberId: number;
  /** Itinerary the device cached, when the client reports one. */
  itineraryId?: number;
  /** Itinerary revision the device holds (clamped to the server's). */
  revision?: number;
  /** Injectable clock for tests; defaults to the real now. */
  now?: Date;
}

/**
 * Record a device's offline-ready report (per-portal offline PWA,
 * 2026-12-01): the portal cache on the member's phone is verified
 * complete. Stamps portal_members.offline_ready_at, and when the
 * report names an itinerary + revision, syncs that itinerary's
 * lastSeenVersion — a sync report, not a view, so viewCount is
 * never incremented (a fresh row starts at 0). The reported
 * revision is clamped to the server's current revision and never
 * moves lastSeenVersion backwards. Returns false (and writes
 * nothing) for the promo portal or a member who doesn't belong
 * to the portal — same contract as recordView.
 */
export async function recordOfflineReady(
  args: RecordOfflineReadyArgs
): Promise<boolean> {
  const now = args.now ?? new Date();
  const nowIso = now.toISOString();

  const portalRows = await db
    .select({ isPromo: portals.isPromo })
    .from(portals)
    .where(eq(portals.id, args.portalId))
    .limit(1);
  if (portalRows.length === 0 || portalRows[0].isPromo) return false;

  const stamped = await db
    .update(portalMembers)
    .set({ offlineReadyAt: nowIso })
    .where(
      and(
        eq(portalMembers.id, args.memberId),
        eq(portalMembers.portalId, args.portalId)
      )
    )
    .returning({ id: portalMembers.id });
  if (stamped.length === 0) return false;

  if (args.itineraryId !== undefined && args.revision !== undefined) {
    const itin = await db
      .select({ id: itineraries.id, revision: itineraries.revision })
      .from(itineraries)
      .where(
        and(
          eq(itineraries.id, args.itineraryId),
          eq(itineraries.portalId, args.portalId)
        )
      )
      .limit(1);
    if (itin.length > 0) {
      const reported = Math.min(args.revision, itin[0].revision);
      const existing = await db
        .select()
        .from(portalItemViews)
        .where(
          and(
            eq(portalItemViews.memberId, args.memberId),
            eq(portalItemViews.itemKind, "itinerary"),
            eq(portalItemViews.itemId, args.itineraryId)
          )
        )
        .limit(1);
      if (existing.length === 0) {
        await db.insert(portalItemViews).values({
          portalId: args.portalId,
          memberId: args.memberId,
          itemKind: "itinerary",
          itemId: args.itineraryId,
          firstViewedAt: nowIso,
          lastViewedAt: nowIso,
          viewCount: 0,
          lastSeenVersion: Math.max(0, reported),
        });
      } else {
        const row = existing[0];
        await db
          .update(portalItemViews)
          .set({
            lastViewedAt: nowIso,
            lastSeenVersion: Math.max(row.lastSeenVersion ?? 0, reported),
          })
          .where(eq(portalItemViews.id, row.id));
      }
    }
  }

  return true;
}

export interface ClearOfflineReadyArgs {
  portalId: number;
  memberId: number;
}

/**
 * Clear a member's offline-ready stamp (bug-hunt pwa R11): the
 * member removed the trip from their device, so the admin view
 * must stop showing them as holding an offline copy. The mirror
 * of recordOfflineReady's stamp — same promo exclusion, same
 * member+portal scoping — but it touches nothing else: itinerary
 * revision sync (lastSeenVersion) is history and stays. Returns
 * false (and writes nothing) for the promo portal or a member who
 * doesn't belong to the portal. The stamp is per member row, not
 * per device (same granularity as the stamp itself): the last
 * device action wins.
 */
export async function clearOfflineReady(
  args: ClearOfflineReadyArgs
): Promise<boolean> {
  const portalRows = await db
    .select({ isPromo: portals.isPromo })
    .from(portals)
    .where(eq(portals.id, args.portalId))
    .limit(1);
  if (portalRows.length === 0 || portalRows[0].isPromo) return false;

  const cleared = await db
    .update(portalMembers)
    .set({ offlineReadyAt: null })
    .where(
      and(
        eq(portalMembers.id, args.memberId),
        eq(portalMembers.portalId, args.portalId)
      )
    )
    .returning({ id: portalMembers.id });
  return cleared.length > 0;
}

export interface MemberViewSummary {
  /** ISO timestamp of the member's last wall visit, if any. */
  lastVisitedAt: string | null;
  documentsOpened: number;
  documentsTotal: number;
  itineraryUpdatedSinceView: boolean;
  /** ISO timestamp of the member's last offline-ready report, if any. */
  offlineReadyAt: string | null;
}

/** Per-member view summary for the admin Members list. */
export async function getMemberViewSummary(
  portalId: number
): Promise<Map<number, MemberViewSummary>> {
  const views = await db
    .select()
    .from(portalItemViews)
    .where(eq(portalItemViews.portalId, portalId));

  const docItems = await db
    .select({ id: portalItems.id })
    .from(portalItems)
    .where(
      and(
        eq(portalItems.portalId, portalId),
        or(
          isNotNull(portalItems.filePath),
          isNotNull(portalItems.contentLibraryId)
        )
      )
    );
  const documentsTotal = docItems.length;

  const itinRows = await db
    .select({ id: itineraries.id, revision: itineraries.revision })
    .from(itineraries)
    .where(eq(itineraries.portalId, portalId));
  const revisionById = new Map(itinRows.map((r) => [r.id, r.revision]));

  const map = new Map<number, MemberViewSummary>();
  for (const v of views) {
    const cur =
      map.get(v.memberId) ??
      ({
        lastVisitedAt: null,
        documentsOpened: 0,
        documentsTotal,
        itineraryUpdatedSinceView: false,
        offlineReadyAt: null,
      } satisfies MemberViewSummary);
    if (v.itemKind === "wall") {
      cur.lastVisitedAt = v.lastViewedAt
        ? parseDbTimestamp(v.lastViewedAt).toISOString()
        : null;
    } else if (v.itemKind === "document") {
      cur.documentsOpened += 1;
    } else if (v.itemKind === "itinerary") {
      const rev = revisionById.get(v.itemId);
      if (
        rev !== undefined &&
        v.lastSeenVersion !== null &&
        rev > v.lastSeenVersion
      ) {
        cur.itineraryUpdatedSinceView = true;
      }
    }
    map.set(v.memberId, cur);
  }

  // Offline-ready lives on the member row, not in view rows — a
  // member can be offline-ready before any view row exists (the
  // cache-fill visit may not have stamped one yet), so merge it
  // in independently of the views loop.
  const readyMembers = await db
    .select({ id: portalMembers.id, offlineReadyAt: portalMembers.offlineReadyAt })
    .from(portalMembers)
    .where(
      and(
        eq(portalMembers.portalId, portalId),
        isNotNull(portalMembers.offlineReadyAt)
      )
    );
  for (const m of readyMembers) {
    const cur =
      map.get(m.id) ??
      ({
        lastVisitedAt: null,
        documentsOpened: 0,
        documentsTotal,
        itineraryUpdatedSinceView: false,
        offlineReadyAt: null,
      } satisfies MemberViewSummary);
    cur.offlineReadyAt = m.offlineReadyAt
      ? parseDbTimestamp(m.offlineReadyAt).toISOString()
      : null;
    map.set(m.id, cur);
  }

  return map;
}

export interface PortalActivitySummary {
  membersTotal: number;
  membersVisited: number;
  documentsOpened: number;
  documentsTotal: number;
  /** ISO timestamp of the most recent tracked view, if any. */
  lastActivityAt: string | null;
}

/** Portal-level rollup for the companion app's portal cards. */
export async function getPortalActivitySummary(
  portalId: number
): Promise<PortalActivitySummary> {
  const members = await db
    .select({ id: portalMembers.id })
    .from(portalMembers)
    .where(eq(portalMembers.portalId, portalId));
  const views = await db
    .select()
    .from(portalItemViews)
    .where(eq(portalItemViews.portalId, portalId));
  const docItems = await db
    .select({ id: portalItems.id })
    .from(portalItems)
    .where(
      and(
        eq(portalItems.portalId, portalId),
        or(
          isNotNull(portalItems.filePath),
          isNotNull(portalItems.contentLibraryId)
        )
      )
    );

  const visitedMembers = new Set<number>();
  let documentsOpened = 0;
  let lastActivityAt: string | null = null;
  for (const v of views) {
    if (v.itemKind === "wall") visitedMembers.add(v.memberId);
    if (v.itemKind === "document") documentsOpened += 1;
    if (v.lastViewedAt) {
      const iso = parseDbTimestamp(v.lastViewedAt).toISOString();
      if (!lastActivityAt || iso > lastActivityAt) lastActivityAt = iso;
    }
  }

  return {
    membersTotal: members.length,
    membersVisited: visitedMembers.size,
    documentsOpened,
    documentsTotal: docItems.length,
    lastActivityAt,
  };
}

export interface TripOverview {
  id: number;
  title: string;
  portalId: number | null;
  portalName: string | null;
  revision: number;
  isArchived: boolean;
  /** True when the itinerary changed after a client last viewed it. */
  updatedSinceView: boolean;
  /** ISO timestamp of the most recent client view, if any. */
  lastViewedAt: string | null;
}

export interface TripsOverviewFilter {
  /** Title search (desktop Itinerary Library parity). */
  q?: string;
  filter?: "all" | "live" | "archived";
}

/** Itinerary list for the companion app's Trips tab. */
export async function getTripsOverview(
  opts: TripsOverviewFilter = {}
): Promise<TripOverview[]> {
  const conditions: Parameters<typeof and>[0][] = [isNull(itineraries.deletedAt)];
  if (opts.filter === "live") conditions.push(eq(itineraries.isArchived, false));
  if (opts.filter === "archived") conditions.push(eq(itineraries.isArchived, true));
  const q = (opts.q ?? "").trim();
  if (q) conditions.push(like(itineraries.title, "%" + q + "%"));

  const rows = await db
    .select({
      id: itineraries.id,
      title: itineraries.title,
      portalId: itineraries.portalId,
      portalName: portals.name,
      revision: itineraries.revision,
      isArchived: itineraries.isArchived,
    })
    .from(itineraries)
    .leftJoin(portals, eq(itineraries.portalId, portals.id))
    .where(and(...conditions))
    .orderBy(desc(itineraries.id));

  const itinViews = await db
    .select()
    .from(portalItemViews)
    .where(eq(portalItemViews.itemKind, "itinerary"));

  return rows.map((r) => {
    const views = itinViews.filter((v) => v.itemId === r.id);
    let updatedSinceView = false;
    let lastViewedAt: string | null = null;
    for (const v of views) {
      if (v.lastSeenVersion !== null && r.revision > v.lastSeenVersion) {
        updatedSinceView = true;
      }
      if (v.lastViewedAt) {
        const iso = parseDbTimestamp(v.lastViewedAt).toISOString();
        if (!lastViewedAt || iso > lastViewedAt) lastViewedAt = iso;
      }
    }
    return {
      id: r.id,
      title: r.title,
      portalId: r.portalId,
      portalName: r.portalName,
      revision: r.revision,
      isArchived: r.isArchived,
      updatedSinceView,
      lastViewedAt,
    };
  });
}
