import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  itineraries,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraryStays,
  itineraryTravelLegs,
} from "@/drizzle/schema";

// Desktop itinerary conflict guard (Risky fix #1, 2026-12-02; bug-hunt
// pass2 R1). Mirrors the /api/m expectedRevision rule so a stale desktop
// save can't silently overwrite a phone edit: when a desktop PATCH body
// carries an expectedRevision that no longer matches
// itineraries.revision, the route rejects it 409 stale_edit instead of
// writing. Child-table triggers (0036) bump the revision on every
// itinerary child write, so any intervening phone edit is detected.
//
// The check is opt-in per request, exactly like /api/m: a body without
// expectedRevision keeps the old behaviour. expectedRevision is stripped
// from the body here so it can never reach Drizzle .set() on the
// raw-body routes (segments/stays pass the body straight through).

export const STALE_EDIT_MESSAGE =
  "This trip changed on another device. Reload to see the latest.";

export type DesktopItineraryWriteKind =
  | "itinerary"
  | "section"
  | "day"
  | "segment"
  | "stay"
  | "leg";

export type DesktopWriteGuard =
  | { ok: true; itineraryId: number | null }
  | { ok: false; currentRevision: number };

/** Current itineraries.revision (1 when the row is gone, like /api/m). */
export async function readItineraryRevision(
  itineraryId: number
): Promise<number> {
  const [row] = await db
    .select({ revision: itineraries.revision })
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  return row?.revision ?? 1;
}

/** Walk segment/stay/section/day/leg up to its itinerary. Null if gone. */
async function resolveItineraryId(
  kind: DesktopItineraryWriteKind,
  id: number
): Promise<number | null> {
  switch (kind) {
    case "itinerary": {
      const [row] = await db
        .select({ id: itineraries.id })
        .from(itineraries)
        .where(eq(itineraries.id, id))
        .limit(1);
      return row?.id ?? null;
    }
    case "section": {
      const [row] = await db
        .select({ itineraryId: itinerarySections.itineraryId })
        .from(itinerarySections)
        .where(eq(itinerarySections.id, id))
        .limit(1);
      return row?.itineraryId ?? null;
    }
    case "day": {
      const [day] = await db
        .select({ sectionId: itineraryDays.sectionId })
        .from(itineraryDays)
        .where(eq(itineraryDays.id, id))
        .limit(1);
      if (!day) return null;
      return resolveItineraryId("section", day.sectionId);
    }
    case "segment": {
      const [segment] = await db
        .select({ dayId: itinerarySegments.dayId })
        .from(itinerarySegments)
        .where(eq(itinerarySegments.id, id))
        .limit(1);
      if (!segment) return null;
      return resolveItineraryId("day", segment.dayId);
    }
    case "stay": {
      const [stay] = await db
        .select({ sectionId: itineraryStays.sectionId })
        .from(itineraryStays)
        .where(eq(itineraryStays.id, id))
        .limit(1);
      if (!stay) return null;
      return resolveItineraryId("section", stay.sectionId);
    }
    case "leg": {
      const [leg] = await db
        .select({ segmentId: itineraryTravelLegs.segmentId })
        .from(itineraryTravelLegs)
        .where(eq(itineraryTravelLegs.id, id))
        .limit(1);
      if (!leg) return null;
      return resolveItineraryId("segment", leg.segmentId);
    }
  }
}

/**
 * Guard one desktop itinerary PATCH. Extracts expectedRevision from the
 * body (deleting it so it never reaches the write) and compares it with
 * the itinerary's current revision. Call before any write; on
 * `{ ok: false }` the route returns staleEditResponse(currentRevision)
 * with status 409 and writes nothing. On success, routes include
 * `itineraryRevision: await readItineraryRevision(guard.itineraryId)`
 * (read after the write) so the editor can advance its baseline.
 */
export async function guardDesktopItineraryWrite(
  kind: DesktopItineraryWriteKind,
  id: number,
  body: Record<string, unknown>
): Promise<DesktopWriteGuard> {
  const raw = body.expectedRevision;
  delete body.expectedRevision;
  const expectedRevision =
    typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;

  const itineraryId = await resolveItineraryId(kind, id);
  if (expectedRevision === undefined || itineraryId === null) {
    return { ok: true, itineraryId };
  }
  const currentRevision = await readItineraryRevision(itineraryId);
  if (expectedRevision !== currentRevision) {
    return { ok: false, currentRevision };
  }
  return { ok: true, itineraryId };
}

/** The 409 body desktop routes return for a stale save (plain words). */
export function staleEditResponse(currentRevision: number) {
  return {
    error: STALE_EDIT_MESSAGE,
    code: "stale_edit",
    currentRevision,
  };
}
