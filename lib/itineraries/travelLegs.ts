import { db } from "@/lib/db";
import { itineraryTravelLegs } from "@/drizzle/schema";
import { eq, inArray, asc } from "drizzle-orm";
import {
  changedFieldKeys,
  logActorActivity,
  type ActivityActor,
} from "@/lib/logging";

// ============================================
// CRUD
// ============================================

export async function getLegById(id: number) {
  const result = await db
    .select()
    .from(itineraryTravelLegs)
    .where(eq(itineraryTravelLegs.id, id))
    .limit(1);
  return result[0] ?? null;
}

export async function getLegsForSegment(segmentId: number) {
  return db
    .select()
    .from(itineraryTravelLegs)
    .where(eq(itineraryTravelLegs.segmentId, segmentId))
    .orderBy(asc(itineraryTravelLegs.legOrder));
}

/**
 * Batch-load legs for many segments at once. Returns a Map keyed by
 * segmentId. Avoids N+1 queries when assembling a full itinerary.
 */
export async function getLegsForSegments(
  segmentIds: number[]
): Promise<Map<number, TravelLeg[]>> {
  if (segmentIds.length === 0) return new Map();

  const rows = await db
    .select()
    .from(itineraryTravelLegs)
    .where(inArray(itineraryTravelLegs.segmentId, segmentIds))
    .orderBy(asc(itineraryTravelLegs.segmentId), asc(itineraryTravelLegs.legOrder));

  const map = new Map<number, TravelLeg[]>();
  for (const row of rows) {
    const arr = map.get(row.segmentId) ?? [];
    arr.push(row as TravelLeg);
    map.set(row.segmentId, arr);
  }
  return map;
}

export async function createLeg(
  segmentId: number,
  data: {
    travelMode: string;
    origin?: string;
    destination?: string;
    departureAt?: string;
    arrivalAt?: string;
    originTimezone?: string;
    destinationTimezone?: string;
    operator?: string;
    identifier?: string;
    reference?: string;
  },
  actor?: ActivityActor
) {
  const existing = await getLegsForSegment(segmentId);
  const nextOrder = existing.length > 0
    ? Math.max(...existing.map((l) => l.legOrder)) + 1
    : 1;

  const created = await db
    .insert(itineraryTravelLegs)
    .values({
      segmentId,
      legOrder: nextOrder,
      travelMode: data.travelMode,
      origin: data.origin ?? null,
      destination: data.destination ?? null,
      departureAt: data.departureAt ?? null,
      arrivalAt: data.arrivalAt ?? null,
      originTimezone: data.originTimezone ?? null,
      destinationTimezone: data.destinationTimezone ?? null,
      operator: data.operator ?? null,
      identifier: data.identifier ?? null,
      reference: data.reference ?? null,
    })
    .returning();
  await logActorActivity(actor, "create", "itinerary_leg", created[0].id, {
    label:
      data.origin && data.destination ? `${data.origin} to ${data.destination}` : null,
  });
  return created;
}

export async function updateLeg(
  id: number,
  data: Partial<{
    travelMode: string;
    origin: string | null;
    destination: string | null;
    departureAt: string | null;
    arrivalAt: string | null;
    originTimezone: string | null;
    destinationTimezone: string | null;
    operator: string | null;
    identifier: string | null;
    reference: string | null;
  }>,
  actor?: ActivityActor
) {
  const current = await getLegById(id);
  const updated = await db
    .update(itineraryTravelLegs)
    .set(data)
    .where(eq(itineraryTravelLegs.id, id))
    .returning();
  if (current && updated.length > 0) {
    const keys = changedFieldKeys(
      data as Record<string, unknown>,
      current as unknown as Record<string, unknown>
    );
    if (keys.length > 0) {
      await logActorActivity(actor, "update", "itinerary_leg", id, { changes: keys });
    }
  }
  return updated;
}

/**
 * Delete a leg. Refuses if it is the last remaining leg on its segment —
 * the caller must delete the segment instead. Returns { ok: true } or
 * { ok: false, error: string }.
 */
export async function deleteLeg(
  id: number,
  actor?: ActivityActor
): Promise<{ ok: true } | { ok: false; error: string }> {
  const leg = await db
    .select()
    .from(itineraryTravelLegs)
    .where(eq(itineraryTravelLegs.id, id))
    .limit(1);

  if (leg.length === 0) return { ok: false, error: "Leg not found" };

  const siblings = await getLegsForSegment(leg[0].segmentId);
  if (siblings.length <= 1) {
    return {
      ok: false,
      error: "Delete the segment instead of its last leg",
    };
  }

  await db.delete(itineraryTravelLegs).where(eq(itineraryTravelLegs.id, id));
  await logActorActivity(actor, "delete", "itinerary_leg", id, {
    label:
      leg[0].origin && leg[0].destination
        ? `${leg[0].origin} to ${leg[0].destination}`
        : null,
  });
  return { ok: true };
}

// ============================================
// DERIVED FIELDS (read-time, no storage)
// ============================================

export interface TravelLeg {
  id: number;
  segmentId: number;
  legOrder: number;
  travelMode: string;
  origin: string | null;
  destination: string | null;
  departureAt: string | null;
  arrivalAt: string | null;
  originTimezone: string | null;
  destinationTimezone: string | null;
  operator: string | null;
  identifier: string | null;
  reference: string | null;
}

export interface DerivedTravel {
  origin: string | null;
  destination: string | null;
  departureAt: string | null;
  arrivalAt: string | null;
}

/**
 * Segment-level origin/destination/departure/arrival = first leg's origin,
 * last leg's destination, first leg's departure, last leg's arrival.
 */
export function deriveSegmentTravel(legs: TravelLeg[]): DerivedTravel {
  if (legs.length === 0) {
    return { origin: null, destination: null, departureAt: null, arrivalAt: null };
  }
  const sorted = [...legs].sort((a, b) => a.legOrder - b.legOrder);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return {
    origin: first.origin,
    destination: last.destination,
    departureAt: first.departureAt,
    arrivalAt: last.arrivalAt,
  };
}

// The leg date math lives in legMath.ts — one pure implementation
// shared with the client portal. Re-exported here so existing
// imports from this module keep working.
export { computeConnectionGaps, legCrossesDate } from "./legMath";
export type { ConnectionGap } from "./legMath";
