import { db } from "@/lib/db";
import {
  itineraries,
  itinerarySections,
  itineraryDays,
  itinerarySegments,
  itineraryStays,
  itineraryTravelLegs,
  itineraryBlocks,
} from "@/drizzle/schema";
import { eq, ne, and, isNull, desc, asc, inArray, sql } from "drizzle-orm";
import { getLegsForSegments, getLegsForSegment } from "./travelLegs";
import { addDaysToISODate, todayISOInTimezone } from "./dates";
import { getBlocksForDays, getBlocksForItinerary } from "./blocks";
import {
  PHOTO_FOLDER,
  cleanPhotoLabel,
  isValidPhotoPath,
} from "@/lib/itinerary-photos-shared";
import { resolvePhoto } from "@/lib/itinerary-photos";
import { backfillMediaCaption, findMediaByPath } from "@/lib/media";
import {
  changedFieldKeys,
  logActorActivity,
  type ActivityActor,
} from "@/lib/logging";

/**
 * Guard for photo writes (desktop PATCH routes pass raw bodies):
 * imagePath must be null (clear) or a stored itinerary-photos path.
 * Throws on anything else so a bad path can never reach the DB.
 */
function assertPhotoFields(data: { imagePath?: unknown; imageAlt?: unknown }) {
  if (data.imagePath !== undefined && data.imagePath !== null && !isValidPhotoPath(data.imagePath)) {
    throw new Error("Invalid photo path");
  }
  if (
    data.imageAlt !== undefined &&
    data.imageAlt !== null &&
    (typeof data.imageAlt !== "string" || data.imageAlt.length > 200)
  ) {
    throw new Error("Invalid photo description");
  }
}

/**
 * Library check for photo writes: a newly attached path must match a
 * media row in the itinerary-photos folder (i.e. it really came
 * through the upload pipeline). Paths already attached to the row
 * being edited are exempt, so re-saving an item whose photo was
 * hidden from the library (or whose media row was hard-deleted)
 * never breaks. Hidden (soft-deleted) media rows still count —
 * hiding only affects the picker.
 */
async function guardPhotoPath(imagePath: unknown, currentPath?: string | null) {
  if (typeof imagePath !== "string") return;
  if (imagePath === currentPath) return;
  const row = await findMediaByPath(imagePath);
  if (!row || row.folder !== PHOTO_FOLDER) {
    throw new Error("Invalid photo path");
  }
}

/**
 * Auto-label backfill: when a segment/stay with a photo is saved and
 * the photo has no caption yet, label it with the venue/property
 * name. Meals and activities only for segments — flight/transfer
 * titles can contain client names.
 */
async function backfillSegmentCaption(
  imagePath: string | null | undefined,
  type: string | null | undefined,
  title: string | null | undefined
) {
  if (!imagePath) return;
  if (type !== "meal" && type !== "activity") return;
  await backfillMediaCaption(imagePath, cleanPhotoLabel(title));
}

// ============================================
// ITINERARY CRUD
// ============================================

export async function getItinerariesForPortal(portalId: number) {
  return db.select().from(itineraries)
    .where(and(eq(itineraries.portalId, portalId), isNull(itineraries.deletedAt)))
    .orderBy(desc(itineraries.createdAt));
}

export async function getItineraryById(id: number) {
  const result = await db.select().from(itineraries)
    .where(and(eq(itineraries.id, id), isNull(itineraries.deletedAt)))
    .limit(1);
  return result[0] ?? null;
}

export async function createItinerary(
  portalId: number,
  title: string,
  themePreset?: string,
  actor?: ActivityActor
) {
  const created = await db.insert(itineraries).values({
    portalId,
    title,
    themePreset: themePreset ?? null,
    // New trips start on the home timezone instead of falling back to
    // UTC when computing "today" — the UTC fallback flipped the
    // portal's day on Toronto evenings. Sections override per leg of
    // the trip, and the itinerary default stays editable.
    timezone: "America/Toronto",
  }).returning();
  await logActorActivity(actor, "create", "itinerary", created[0].id, { label: title });
  return created;
}

export async function updateItinerary(id: number, data: { title?: string; themePreset?: string | null; fontPairing?: string | null; timezone?: string | null; themePack?: string | null; themeArt?: string | null }, actor?: ActivityActor) {
  // Row-level changes bump the read-tracking revision too (bug-hunt
  // pass2 R3): the child-table triggers (0036) can't see writes to the
  // itineraries row itself, so a theme/font/title/timezone change was
  // invisible to "updated since they last looked" and to the phone's
  // stale-edit 409. Bump only on a real change — a no-op save (same
  // values, empty patch) must not flag the trip as updated or 409 a
  // phone editor that happens to be open. Both surfaces land here
  // (desktop PATCH /api/itineraries/[id], phone /api/m theme route).
  const [current] = await db.select().from(itineraries)
    .where(eq(itineraries.id, id))
    .limit(1);
  if (!current) return [];
  const changedKeys = changedFieldKeys(
    data as Record<string, unknown>,
    current as unknown as Record<string, unknown>
  );
  if (changedKeys.length === 0) return [current];
  const updated = await db.update(itineraries)
    .set({ ...data, revision: sql`${itineraries.revision} + 1`, updatedAt: new Date().toISOString() })
    .where(eq(itineraries.id, id))
    .returning();
  await logActorActivity(actor, "update", "itinerary", id, { changes: changedKeys });
  return updated;
}

export async function softDeleteItinerary(id: number, actor?: ActivityActor) {
  const [current] = await db.select().from(itineraries)
    .where(eq(itineraries.id, id))
    .limit(1);
  const result = await db.update(itineraries)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(itineraries.id, id));
  if (current) {
    await logActorActivity(actor, "delete", "itinerary", id, { label: current.title });
  }
  return result;
}

// ============================================
// SECTIONS
// ============================================

export async function getSectionsForItinerary(itineraryId: number) {
  return db.select().from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId))
    .orderBy(asc(itinerarySections.position));
}

export async function getSectionById(id: number) {
  const result = await db.select().from(itinerarySections)
    .where(eq(itinerarySections.id, id))
    .limit(1);
  return result[0] ?? null;
}

export async function createSection(itineraryId: number, data: {
  title: string;
  baseCity?: string;
  startDate?: string;
  endDate?: string;
  timezone?: string | null;
}, actor?: ActivityActor) {
  const sections = await getSectionsForItinerary(itineraryId);
  const nextPosition = sections.length > 0 ? Math.max(...sections.map(s => s.position ?? 0)) + 1 : 0;

  const created = await db.insert(itinerarySections).values({
    itineraryId,
    title: data.title,
    baseCity: data.baseCity ?? null,
    startDate: data.startDate ?? null,
    endDate: data.endDate ?? null,
    timezone: data.timezone ?? null,
    position: nextPosition,
  }).returning();
  await logActorActivity(actor, "create", "itinerary_section", created[0].id, {
    label: data.title,
  });
  return created;
}

export async function updateSection(id: number, data: {
  title?: string;
  baseCity?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  themePresetOverride?: string | null;
  timezone?: string | null;
}, actor?: ActivityActor) {
  const current = await getSectionById(id);
  const updated = await db.update(itinerarySections).set(data).where(eq(itinerarySections.id, id)).returning();
  if (current && updated.length > 0) {
    const keys = changedFieldKeys(
      data as Record<string, unknown>,
      current as unknown as Record<string, unknown>
    );
    if (keys.length > 0) {
      await logActorActivity(actor, "update", "itinerary_section", id, { changes: keys });
    }
  }
  return updated;
}

export async function deleteSection(id: number, actor?: ActivityActor) {
  const current = await getSectionById(id);
  const result = await db.delete(itinerarySections).where(eq(itinerarySections.id, id));
  if (current) {
    await logActorActivity(actor, "delete", "itinerary_section", id, {
      label: current.title,
    });
  }
  return result;
}

/**
 * Apply an explicit section order (parity fix slice D, 2026-12-01).
 * Accepts the full ordered id list for one itinerary; writes gapped
 * positions (increments of 1000) in one transaction, mirroring
 * reorderSegments. Returns null when the list doesn't match the
 * itinerary's sections exactly (stale client).
 */
export async function reorderSections(
  itineraryId: number,
  orderedSectionIds: number[],
  actor?: ActivityActor
) {
  const existing = await getSectionsForItinerary(itineraryId);
  const existingIds = new Set(existing.map((s) => s.id));
  const orderedSet = new Set(orderedSectionIds);
  if (
    orderedSet.size !== existingIds.size ||
    ![...orderedSet].every((id) => existingIds.has(id))
  ) {
    return null;
  }
  // Synchronous transaction callback (see reorderSegments comment).
  db.transaction((tx) => {
    orderedSectionIds.forEach((id, idx) => {
      tx.update(itinerarySections)
        .set({ position: (idx + 1) * 1000 })
        .where(eq(itinerarySections.id, id))
        .run();
    });
  });
  if (existing.some((section, idx) => section.id !== orderedSectionIds[idx])) {
    await logActorActivity(actor, "update", "itinerary", itineraryId, {
      label: "section order",
    });
  }
  return { ok: true };
}

// ============================================
// DAYS
// ============================================

export async function getDaysForSection(sectionId: number) {
  return db.select().from(itineraryDays)
    .where(eq(itineraryDays.sectionId, sectionId))
    .orderBy(asc(itineraryDays.date));
}

export async function getDayById(id: number) {
  const result = await db.select().from(itineraryDays)
    .where(eq(itineraryDays.id, id))
    .limit(1);
  return result[0] ?? null;
}

/**
 * Check whether any day already exists in this itinerary with the given date.
 * Dates must be unique across all sections of an itinerary — a day cannot
 * appear in two sections at once.
 *
 * When `excludeDayId` is provided, that day is excluded from the check —
 * used on update so a day doesn't conflict with itself.
 *
 * Returns the conflicting day's id if found, null otherwise.
 */
async function findDuplicateDayDate(
  itineraryId: number,
  date: string,
  excludeDayId?: number
): Promise<number | null> {
  const sectionRows = await db
    .select({ id: itinerarySections.id })
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId));

  if (sectionRows.length === 0) return null;

  const sectionIds = sectionRows.map((s) => s.id);
  const conditions = [
    eq(itineraryDays.date, date),
    inArray(itineraryDays.sectionId, sectionIds),
  ];
  if (excludeDayId !== undefined) {
    conditions.push(ne(itineraryDays.id, excludeDayId));
  }

  const existing = await db
    .select({ id: itineraryDays.id })
    .from(itineraryDays)
    .where(and(...conditions))
    .limit(1);

  return existing[0]?.id ?? null;
}

export async function createDay(sectionId: number, data: {
  date: string;
  dayNumber: number;
  title?: string;
  notes?: string;
}, actor?: ActivityActor) {
  // Resolve the itinerary this section belongs to
  const section = await getSectionById(sectionId);
  if (!section) {
    throw new Error(`Section ${sectionId} not found`);
  }

  const duplicateId = await findDuplicateDayDate(section.itineraryId, data.date);
  if (duplicateId !== null) {
    throw new Error(
      `A day with date ${data.date} already exists elsewhere in this itinerary. Dates must be unique across all sections.`
    );
  }

  const created = await db.insert(itineraryDays).values({
    sectionId,
    date: data.date,
    dayNumber: data.dayNumber,
    title: data.title ?? null,
    notes: data.notes ?? null,
  }).returning();
  await logActorActivity(actor, "create", "itinerary_day", created[0].id, {
    label: data.date,
  });
  return created;
}

export async function updateDay(id: number, data: {
  title?: string | null;
  notes?: string | null;
  date?: string;
}, actor?: ActivityActor) {
  const day = await getDayById(id);
  if (data.date !== undefined) {
    if (!day) throw new Error(`Day ${id} not found`);

    const section = await getSectionById(day.sectionId);
    if (!section) throw new Error(`Section ${day.sectionId} not found`);

    const duplicateId = await findDuplicateDayDate(section.itineraryId, data.date, id);
    if (duplicateId !== null) {
      throw new Error(
        `A day with date ${data.date} already exists elsewhere in this itinerary. Dates must be unique across all sections.`
      );
    }
  }

  const updated = await db.update(itineraryDays).set(data).where(eq(itineraryDays.id, id)).returning();
  if (day && updated.length > 0) {
    const keys = changedFieldKeys(
      data as Record<string, unknown>,
      day as unknown as Record<string, unknown>
    );
    if (keys.length > 0) {
      await logActorActivity(actor, "update", "itinerary_day", id, { changes: keys });
    }
  }
  return updated;
}

export async function deleteDay(id: number, actor?: ActivityActor) {
  const current = await getDayById(id);
  const result = await db.delete(itineraryDays).where(eq(itineraryDays.id, id));
  if (current) {
    await logActorActivity(actor, "delete", "itinerary_day", id, { label: current.date });
  }
  return result;
}

// ============================================
// SEGMENTS
// ============================================

export async function getSegmentsForDay(dayId: number) {
  // Sort respects the day's order_mode: "manual" orders by manualPosition
  // (nulls fall through to time), "time" orders by startTime. position is
  // the legacy tiebreaker; manualPosition is the new explicit ordering.
  const day = await getDayById(dayId);
  const mode = day?.orderMode ?? "time";

  const segments = await db.select().from(itinerarySegments)
    .where(eq(itinerarySegments.dayId, dayId))
    .orderBy(
      mode === "manual"
        ? asc(itinerarySegments.manualPosition)
        : asc(itinerarySegments.startTime),
      asc(itinerarySegments.startTime),
      asc(itinerarySegments.position)
    );

  // Attach legs to travel segments (batch-load, no N+1).
  const travelIds = segments.filter((s) => s.type === "travel").map((s) => s.id);
  if (travelIds.length === 0) return segments;

  const legsMap = await getLegsForSegments(travelIds);
  return segments.map((s) =>
    s.type === "travel" ? { ...s, legs: legsMap.get(s.id) ?? [] } : s
  );
}

export async function getSegmentById(id: number) {
  const result = await db.select().from(itinerarySegments)
    .where(eq(itinerarySegments.id, id))
    .limit(1);
  return result[0] ?? null;
}

export async function createSegment(dayId: number, data: {
  type: "activity" | "travel" | "meal" | "free_day";
  startTime?: string;
  endTime?: string;
  title: string;
  location?: string;
  instructions?: string;
  confirmation?: string;
  referenceType?: string;
  referenceLabel?: string;
  departureAirport?: string;
  arrivalAirport?: string;
  departureDatetime?: string;
  arrivalDatetime?: string;
  airline?: string;
  flightNumber?: string;
  imagePath?: string | null;
  imageAlt?: string | null;
}, actor?: ActivityActor) {
  assertPhotoFields(data);
  await guardPhotoPath(data.imagePath);
  const created = await db.insert(itinerarySegments).values({
    dayId,
    type: data.type,
    startTime: data.startTime ?? null,
    endTime: data.endTime ?? null,
    title: data.title,
    location: data.location ?? null,
    instructions: data.instructions ?? null,
    confirmation: data.confirmation ?? null,
    referenceType: data.referenceType ?? null,
    referenceLabel: data.referenceLabel ?? null,
    departureAirport: data.departureAirport ?? null,
    arrivalAirport: data.arrivalAirport ?? null,
    departureDatetime: data.departureDatetime ?? null,
    arrivalDatetime: data.arrivalDatetime ?? null,
    airline: data.airline ?? null,
    flightNumber: data.flightNumber ?? null,
    imagePath: data.imagePath ?? null,
    imageAlt: data.imageAlt ?? null,
  }).returning();
  await backfillSegmentCaption(data.imagePath, data.type, data.title);
  await logActorActivity(actor, "create", "itinerary_segment", created[0].id, {
    label: data.title,
  });
  return created;
}

export async function updateSegment(id: number, data: Partial<{
  type: "activity" | "travel" | "meal" | "free_day";
  startTime: string | null;
  endTime: string | null;
  title: string;
  location: string | null;
  instructions: string | null;
  confirmation: string | null;
  referenceType: string | null;
  referenceLabel: string | null;
  departureAirport: string | null;
  arrivalAirport: string | null;
  departureDatetime: string | null;
  arrivalDatetime: string | null;
  airline: string | null;
  flightNumber: string | null;
  isHighlighted: boolean;
  imagePath: string | null;
  imageAlt: string | null;
}>, actor?: ActivityActor) {
  assertPhotoFields(data);
  const currentRows = await db
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, id))
    .limit(1);
  const current = currentRows[0] ?? null;
  await guardPhotoPath(data.imagePath, current?.imagePath);
  const updated = await db.update(itinerarySegments).set(data).where(eq(itinerarySegments.id, id)).returning();
  const effectivePath = data.imagePath !== undefined ? data.imagePath : current?.imagePath;
  const effectiveType = data.type ?? current?.type;
  const effectiveTitle = data.title ?? current?.title;
  await backfillSegmentCaption(effectivePath, effectiveType, effectiveTitle);
  if (current && updated.length > 0) {
    const keys = changedFieldKeys(
      data as Record<string, unknown>,
      current as unknown as Record<string, unknown>
    );
    if (keys.length > 0) {
      await logActorActivity(actor, "update", "itinerary_segment", id, { changes: keys });
    }
  }
  return updated;
}

export async function deleteSegment(id: number, actor?: ActivityActor) {
  const current = await getSegmentById(id);
  const result = await db.delete(itinerarySegments).where(eq(itinerarySegments.id, id));
  if (current) {
    await logActorActivity(actor, "delete", "itinerary_segment", id, {
      label: current.title,
    });
  }
  return result;
}

// ============================================
// STAYS
// ============================================

export async function getStaysForSection(sectionId: number) {
  return db.select().from(itineraryStays)
    .where(eq(itineraryStays.sectionId, sectionId))
    .orderBy(asc(itineraryStays.checkInDate));
}

export async function getStayById(id: number) {
  const result = await db.select().from(itineraryStays)
    .where(eq(itineraryStays.id, id))
    .limit(1);
  return result[0] ?? null;
}

export interface StayData {
  hotelName: string;
  address?: string | null;
  checkInDate: string;
  checkOutDate: string;
  checkInTime?: string | null;
  checkOutTime?: string | null;
  notes?: string | null;
  kind?: string;
  cruiseLine?: string | null;
  cabin?: string | null;
  deck?: string | null;
  embarkPort?: string | null;
  disembarkPort?: string | null;
  resortBrand?: string | null;
  mealPlan?: string | null;
  transfersIncluded?: boolean | null;
  transfersNote?: string | null;
  portsList?: string | null;
  imagePath?: string | null;
  imageAlt?: string | null;
}

export async function createStay(sectionId: number, data: StayData, actor?: ActivityActor) {
  assertPhotoFields(data);
  await guardPhotoPath(data.imagePath);
  const created = await db.insert(itineraryStays).values({
    sectionId,
    hotelName: data.hotelName,
    address: data.address ?? null,
    checkInDate: data.checkInDate,
    checkOutDate: data.checkOutDate,
    checkInTime: data.checkInTime ?? null,
    checkOutTime: data.checkOutTime ?? null,
    notes: data.notes ?? null,
    kind: data.kind ?? "hotel",
    cruiseLine: data.cruiseLine ?? null,
    cabin: data.cabin ?? null,
    deck: data.deck ?? null,
    embarkPort: data.embarkPort ?? null,
    disembarkPort: data.disembarkPort ?? null,
    resortBrand: data.resortBrand ?? null,
    mealPlan: data.mealPlan ?? null,
    transfersIncluded: data.transfersIncluded ?? null,
    transfersNote: data.transfersNote ?? null,
    portsList: data.portsList ?? null,
    imagePath: data.imagePath ?? null,
    imageAlt: data.imageAlt ?? null,
  }).returning();
  if (data.imagePath) {
    await backfillMediaCaption(data.imagePath, cleanPhotoLabel(data.hotelName));
  }
  await logActorActivity(actor, "create", "itinerary_stay", created[0].id, {
    label: data.hotelName,
  });
  return created;
}

export async function updateStay(id: number, data: Partial<StayData>, actor?: ActivityActor) {
  assertPhotoFields(data);
  const current = await getStayById(id);
  await guardPhotoPath(data.imagePath, current?.imagePath);
  const updated = await db.update(itineraryStays).set(data).where(eq(itineraryStays.id, id)).returning();
  const effectivePath = data.imagePath !== undefined ? data.imagePath : current?.imagePath;
  const effectiveName = data.hotelName ?? current?.hotelName;
  if (effectivePath) {
    await backfillMediaCaption(effectivePath, cleanPhotoLabel(effectiveName));
  }
  if (current && updated.length > 0) {
    const keys = changedFieldKeys(
      data as Record<string, unknown>,
      current as unknown as Record<string, unknown>
    );
    if (keys.length > 0) {
      await logActorActivity(actor, "update", "itinerary_stay", id, { changes: keys });
    }
  }
  return updated;
}

export async function deleteStay(id: number, actor?: ActivityActor) {
  const current = await getStayById(id);
  const result = await db.delete(itineraryStays).where(eq(itineraryStays.id, id));
  if (current) {
    await logActorActivity(actor, "delete", "itinerary_stay", id, {
      label: current.hotelName,
    });
  }
  return result;
}

// ============================================
// FULL ITINERARY (for rendering)
// ============================================

export async function getFullItinerary(itineraryId: number) {
  const itinerary = await getItineraryById(itineraryId);
  if (!itinerary) return null;

  const sections = await getSectionsForItinerary(itineraryId);

  // First pass: gather all segments so we can batch-load legs in one query.
  const allSegments: Array<{ dayId: number; segment: any }> = [];
  const daysBySection = new Map<number, any[]>();
  const staysBySection = new Map<number, any[]>();

  for (const section of sections) {
    const days = await getDaysForSection(section.id);
    const stays = await getStaysForSection(section.id);
    staysBySection.set(section.id, stays);

    const daysWithSegs = await Promise.all(
      days.map(async (day) => {
        const segments = await getSegmentsForDay(day.id);
        for (const seg of segments) {
          allSegments.push({ dayId: day.id, segment: seg });
        }
        return { ...day, segments };
      })
    );
    daysBySection.set(section.id, daysWithSegs);
  }

  // Batch-load all travel legs for every segment in this itinerary.
  const travelSegmentIds = allSegments
    .filter((s) => s.segment.type === "travel")
    .map((s) => s.segment.id);

  const legsMap = await getLegsForSegments(travelSegmentIds);

  // Batch-load itinerary blocks (Phase 7.6.9).
  const allDayIds = allSegments.map((s) => s.dayId);
  const blocksMap = await getBlocksForDays(allDayIds);

  // Attach legs to travel segments and blocks to days. Resolve card
  // photos here (server-side existence check) so the client view
  // never renders a strip for a missing file.
  const sectionsWithDays = sections.map((section) => {
    const days = daysBySection.get(section.id) ?? [];
    const daysWithSegments = days.map((day) => ({
      ...day,
      segments: day.segments.map((seg: any) => {
        const withPhoto = { ...seg, photo: resolvePhoto(seg.imagePath) };
        return seg.type === "travel"
          ? { ...withPhoto, legs: legsMap.get(seg.id) ?? [] }
          : withPhoto;
      }),
      blocks: blocksMap.get(day.id) ?? [],
    }));
    return {
      ...section,
      days: daysWithSegments,
      stays: (staysBySection.get(section.id) ?? []).map((stay: any) => ({
        ...stay,
        photo: resolvePhoto(stay.imagePath),
      })),
    };
  });

  return { ...itinerary, sections: sectionsWithDays };
}


// ============================================
// SOFT WARNINGS (not errors — returned alongside valid data)
// ============================================

export function detectOverlappingSegments(
  segments: Array<{ startTime: string | null; endTime: string | null; title: string }>
): string[] {
  const warnings: string[] = [];
  const withTimes = segments.filter((s) => s.startTime && s.endTime);

  for (let i = 0; i < withTimes.length; i++) {
    for (let j = i + 1; j < withTimes.length; j++) {
      const a = withTimes[i];
      const b = withTimes[j];
      if (
        a.startTime! < b.endTime! &&
        b.startTime! < a.endTime!
      ) {
        warnings.push(`"${a.title}" overlaps with "${b.title}"`);
      }
    }
  }

  return warnings;
}


// ============================================
// DUPLICATION (Phase 7.8 Wave B)
// ============================================

/**
 * Duplicate a segment within the same day. Copies travel legs when present.
 * manualPosition is reset to null — manual ordering belongs to the
 * destination context, not the source.
 */
export async function duplicateSegment(segmentId: number, actor?: ActivityActor) {
  const original = await getSegmentById(segmentId);
  if (!original) return null;

  const { id, ...rest } = original;
  const [copy] = await db.insert(itinerarySegments).values({
    ...rest,
    manualPosition: null,
  }).returning();

  // Copy travel legs if present
  const legs = await getLegsForSegment(segmentId);
  for (const leg of legs) {
    const { id: legId, ...legRest } = leg;
    await db.insert(itineraryTravelLegs).values({
      ...legRest,
      segmentId: copy.id,
    });
  }

  await logActorActivity(actor, "create", "itinerary_segment", copy.id, {
    label: copy.title,
  });
  return copy;
}

/**
 * Duplicate a day and all its contents (segments + legs + day-anchored blocks).
 * The new day gets orderMode = "time" and manualPosition reset on all copies.
 * Caller supplies the new date and dayNumber.
 */
export async function duplicateDay(
  dayId: number,
  newDate: string,
  newDayNumber: number,
  actor?: ActivityActor
) {
  const original = await getDayById(dayId);
  if (!original) return null;

  const [dayCopy] = await db.insert(itineraryDays).values({
    sectionId: original.sectionId,
    date: newDate,
    dayNumber: newDayNumber,
    title: original.title,
    notes: original.notes,
    orderMode: "time",
    position: original.position,
  }).returning();

  const segments = await db.select().from(itinerarySegments)
    .where(eq(itinerarySegments.dayId, dayId))
    .orderBy(asc(itinerarySegments.position));

  for (const seg of segments) {
    const { id: segId, dayId: srcDayId, ...segRest } = seg;
    const [segCopy] = await db.insert(itinerarySegments).values({
      ...segRest,
      dayId: dayCopy.id,
      manualPosition: null,
    }).returning();

    const legs = await getLegsForSegment(segId);
    for (const leg of legs) {
      const { id: legId, ...legRest } = leg;
      await db.insert(itineraryTravelLegs).values({
        ...legRest,
        segmentId: segCopy.id,
      });
    }
  }

  // Copy day-anchored blocks (skip section-anchored — those live on the section)
  const blocks = await db.select().from(itineraryBlocks)
    .where(eq(itineraryBlocks.dayId, dayId));

  for (const block of blocks) {
    const { id: blockId, ...blockRest } = block;
    await db.insert(itineraryBlocks).values({
      ...blockRest,
      dayId: dayCopy.id,
    });
  }

  await logActorActivity(actor, "create", "itinerary_day", dayCopy.id, {
    label: newDate,
  });
  return dayCopy;
}

/**
 * Copy a segment (and its legs) into a different day, potentially in a
 * different itinerary. manualPosition is reset.
 */
export async function copySegmentToDay(
  segmentId: number,
  targetDayId: number,
  actor?: ActivityActor
) {
  const original = await getSegmentById(segmentId);
  if (!original) return null;

  const { id, dayId: srcDayId, ...rest } = original;
  const [copy] = await db.insert(itinerarySegments).values({
    ...rest,
    dayId: targetDayId,
    manualPosition: null,
  }).returning();

  const legs = await getLegsForSegment(segmentId);
  for (const leg of legs) {
    const { id: legId, ...legRest } = leg;
    await db.insert(itineraryTravelLegs).values({
      ...legRest,
      segmentId: copy.id,
    });
  }

  await logActorActivity(actor, "create", "itinerary_segment", copy.id, {
    label: copy.title,
  });
  return copy;
}

/**
 * Extend a section by adding a new empty day at the end, +1 day from the
 * latest existing day.
 */
export async function extendSectionByOneDay(sectionId: number, actor?: ActivityActor) {
  const existing = await db.select().from(itineraryDays)
    .where(eq(itineraryDays.sectionId, sectionId))
    .orderBy(desc(itineraryDays.date));

  const last = existing[0];
  let newDate: string;
  let newNumber: number;

  if (last) {
    // Pure calendar math — the old local-Date + toISOString mix made
    // the result depend on the server's own timezone.
    newDate = addDaysToISODate(last.date, 1) ?? last.date;
    newNumber = (last.dayNumber ?? 0) + 1;
  } else {
    // "Today" in the section's own timezone (inheriting the
    // itinerary's), not the server's UTC date.
    const [section] = await db.select().from(itinerarySections)
      .where(eq(itinerarySections.id, sectionId)).limit(1);
    let tz = section?.timezone ?? null;
    if (!tz && section) {
      const [itin] = await db.select().from(itineraries)
        .where(eq(itineraries.id, section.itineraryId)).limit(1);
      tz = itin?.timezone ?? null;
    }
    newDate = todayISOInTimezone(tz);
    newNumber = 1;
  }

  const [day] = await db.insert(itineraryDays).values({
    sectionId,
    date: newDate,
    dayNumber: newNumber,
    orderMode: "time",
  }).returning();

  await logActorActivity(actor, "create", "itinerary_day", day.id, { label: day.date });
  return day;
}


/**
 * Apply a manual order to a day's segments. Accepts an ordered array of
 * segment IDs; writes gapped manualPosition values (increments of 1000)
 * so future inserts don't require renumbering. Flips the day's orderMode
 * to "manual" atomically.
 *
 * Any segment in the day not present in the array has manualPosition
 * cleared, so partial reorder inputs don't leave stale positions behind.
 */
export async function reorderSegments(
  dayId: number,
  orderedSegmentIds: number[],
  actor?: ActivityActor
) {
  const day = await getDayById(dayId);
  if (!day) return null;

  const existing = await db.select().from(itinerarySegments)
    .where(eq(itinerarySegments.dayId, dayId));

  const positionMap = new Map<number, number>();
  orderedSegmentIds.forEach((id, idx) => {
    positionMap.set(id, (idx + 1) * 1000);
  });

  // better-sqlite3 + Drizzle: transaction callbacks must be synchronous.
  // Using an async callback causes "Transaction function cannot return a promise".
  db.transaction((tx) => {
    for (const seg of existing) {
      const newPos = positionMap.get(seg.id) ?? null;
      tx.update(itinerarySegments)
        .set({ manualPosition: newPos })
        .where(eq(itinerarySegments.id, seg.id))
        .run();
    }
    tx.update(itineraryDays)
      .set({ orderMode: "manual" })
      .where(eq(itineraryDays.id, dayId))
      .run();
  });

  await logActorActivity(actor, "update", "itinerary_day", dayId, {
    label: "plan item order",
  });
  return { ok: true };
}

/**
 * Reset a day to time-derived ordering. Clears manualPosition on all
 * segments and flips orderMode back to "time".
 */
export async function resetSegmentOrder(dayId: number, actor?: ActivityActor) {
  const day = await getDayById(dayId);
  if (!day) return null;

  // Synchronous transaction callback (see reorderSegments comment).
  db.transaction((tx) => {
    tx.update(itinerarySegments)
      .set({ manualPosition: null })
      .where(eq(itinerarySegments.dayId, dayId))
      .run();
    tx.update(itineraryDays)
      .set({ orderMode: "time" })
      .where(eq(itineraryDays.id, dayId))
      .run();
  });

  await logActorActivity(actor, "update", "itinerary_day", dayId, {
    label: "sorted by time",
  });
  return { ok: true };
}


/**
 * Bulk-insert segments (and their travel legs) into a day, transactionally.
 * All-or-nothing: any validation failure rolls back the whole batch.
 * Called by the bulk-add endpoint.
 */
export async function createSegmentsBulk(
  dayId: number,
  drafts: Array<{
    type: "activity" | "travel" | "meal" | "free_day";
    startTime?: string;
    endTime?: string;
    title: string;
    location?: string;
    instructions?: string;
    leg?: {
      travelMode: string;
      origin?: string;
      destination?: string;
      departureAt?: string;
      arrivalAt?: string;
      operator?: string;
      identifier?: string;
      reference?: string;
    };
  }>,
  actor?: ActivityActor
) {
  // Synchronous transaction callback (see reorderSegments comment).
  const createdIds = db.transaction((tx) => {
    const created: number[] = [];
    let position = 0;

    for (const draft of drafts) {
      const seg = tx.insert(itinerarySegments).values({
        dayId,
        type: draft.type,
        startTime: draft.startTime ?? null,
        endTime: draft.endTime ?? null,
        title: draft.title,
        location: draft.location ?? null,
        instructions: draft.instructions ?? null,
        position: position++,
      }).returning().get();

      created.push(seg.id);

      if (draft.leg) {
        tx.insert(itineraryTravelLegs).values({
          segmentId: seg.id,
          legOrder: 1,
          travelMode: draft.leg.travelMode,
          origin: draft.leg.origin ?? null,
          destination: draft.leg.destination ?? null,
          departureAt: draft.leg.departureAt ?? null,
          arrivalAt: draft.leg.arrivalAt ?? null,
          operator: draft.leg.operator ?? null,
          identifier: draft.leg.identifier ?? null,
          reference: draft.leg.reference ?? null,
        }).run();
      }
    }

    return created;
  });

  if (createdIds.length > 0) {
    await logActorActivity(actor, "update", "itinerary_day", dayId, {
      label: `added ${createdIds.length} plan item${createdIds.length === 1 ? "" : "s"}`,
    });
  }
  return createdIds;
}

/**
 * Deep-copy an itinerary into a target portal as a fresh template.
 * Sections, days, segments, stays, travel legs and itinerary blocks
 * copied, including stay kind + cruise/resort fields, segment flight
 * fields, day order modes and the itinerary timezone. Occurrence
 * data (dates, references, confirmations, booking numbers) is NOT
 * carried — those are per-trip: section dates null, day dates
 * 2000-01-01+n placeholders, stay dates blank, confirmations and leg
 * times/references nulled. Structure and titles carry.
 *
 * Called by the Itinerary Library's "Use as template" flow.
 */
export async function duplicateItineraryAsTemplate(
  sourceId: number,
  targetPortalId: number,
  newTitle: string,
  actor?: ActivityActor
) {
  const source = await getFullItinerary(sourceId);
  if (!source) return null;

  // Blocks load straight from the table: getFullItinerary only
  // surfaces day-anchored blocks (and only for days with segments),
  // while section-anchored blocks never appear in its shape.
  const sourceBlocks = await getBlocksForItinerary(sourceId);

  const created = db.transaction((tx) => {
    const createdItinerary = tx
      .insert(itineraries)
      .values({
        portalId: targetPortalId,
        title: newTitle,
        themePreset: source.themePreset,
        fontPairing: source.fontPairing ?? null,
        themePack: source.themePack ?? null,
        themeArt: source.themeArt ?? null,
        timezone: source.timezone ?? null,
        isArchived: false,
      })
      .returning()
      .get();

    const itineraryId = createdItinerary.id;

    const sectionIdMap = new Map<number, number>();
    const dayIdMap = new Map<number, number>();

    for (const section of source.sections) {
      const sectionRow = tx
        .insert(itinerarySections)
        .values({
          itineraryId,
          title: section.title,
          baseCity: section.baseCity,
          startDate: null,
          endDate: null,
          themePresetOverride: section.themePresetOverride,
          timezone: section.timezone ?? null,
          position: section.position,
        })
        .returning()
        .get();
      sectionIdMap.set(section.id, sectionRow.id);

      for (const stay of section.stays) {
        tx.insert(itineraryStays).values({
          sectionId: sectionRow.id,
          hotelName: stay.hotelName,
          address: stay.address,
          checkInDate: "",
          checkOutDate: "",
          checkInTime: stay.checkInTime,
          checkOutTime: stay.checkOutTime,
          notes: stay.notes,
          kind: stay.kind ?? "hotel",
          cruiseLine: stay.cruiseLine ?? null,
          cabin: stay.cabin ?? null,
          deck: stay.deck ?? null,
          embarkPort: stay.embarkPort ?? null,
          disembarkPort: stay.disembarkPort ?? null,
          resortBrand: stay.resortBrand ?? null,
          mealPlan: stay.mealPlan ?? null,
          transfersIncluded: stay.transfersIncluded ?? null,
          transfersNote: stay.transfersNote ?? null,
          portsList: stay.portsList ?? null,
          imagePath: stay.imagePath ?? null,
          imageAlt: stay.imageAlt ?? null,
        }).run();
      }

      for (const [dayIdx, day] of section.days.entries()) {
        // Placeholder dates must be distinct within the section:
        // migration 0038 added UNIQUE(section_id, date), so the
        // old "" for every day broke multi-day template copies.
        // 2000-01-01 + index keeps them ordered and obviously
        // not real trip dates.
        const dayRow = tx
          .insert(itineraryDays)
          .values({
            sectionId: sectionRow.id,
            date: addDaysToISODate("2000-01-01", dayIdx) ?? "2000-01-01",
            dayNumber: day.dayNumber,
            title: day.title,
            notes: day.notes,
            orderMode: day.orderMode ?? "time",
            position: day.position ?? 0,
          })
          .returning()
          .get();
        dayIdMap.set(day.id, dayRow.id);

        for (const segment of day.segments) {
          const segRow = tx
            .insert(itinerarySegments)
            .values({
              dayId: dayRow.id,
              type: segment.type,
              startTime: segment.startTime,
              endTime: segment.endTime,
              title: segment.title,
              location: segment.location,
              instructions: segment.instructions,
              confirmation: null,
              referenceType: segment.referenceType,
              referenceLabel: segment.referenceLabel,
              departureAirport: segment.departureAirport ?? null,
              arrivalAirport: segment.arrivalAirport ?? null,
              departureDatetime: segment.departureDatetime ?? null,
              arrivalDatetime: segment.arrivalDatetime ?? null,
              airline: segment.airline ?? null,
              flightNumber: segment.flightNumber ?? null,
              isHighlighted: segment.isHighlighted ?? false,
              position: segment.position ?? 0,
              manualPosition: segment.manualPosition ?? null,
              imagePath: segment.imagePath ?? null,
              imageAlt: segment.imageAlt ?? null,
            })
            .returning()
            .get();

          const legs = (segment as any).legs || [];
          for (const leg of legs) {
            tx.insert(itineraryTravelLegs).values({
              segmentId: segRow.id,
              legOrder: leg.legOrder,
              travelMode: leg.travelMode,
              origin: leg.origin,
              destination: leg.destination,
              departureAt: null,
              arrivalAt: null,
              originTimezone: leg.originTimezone,
              destinationTimezone: leg.destinationTimezone,
              operator: leg.operator,
              identifier: leg.identifier,
              reference: null,
            }).run();
          }
        }
      }
    }

    // Itinerary blocks (image/callout/notice), remapped onto the
    // copied sections/days. A block whose anchor didn't copy (should
    // not happen — anchors cascade from this itinerary) is skipped
    // rather than failing the whole template copy.
    for (const block of sourceBlocks) {
      const newSectionId =
        block.sectionId != null ? sectionIdMap.get(block.sectionId) : undefined;
      const newDayId =
        block.dayId != null ? dayIdMap.get(block.dayId) : undefined;
      if (block.sectionId != null && newSectionId == null) continue;
      if (block.dayId != null && newDayId == null) continue;
      tx.insert(itineraryBlocks).values({
        itineraryId,
        sectionId: newSectionId ?? null,
        dayId: newDayId ?? null,
        blockType: block.blockType,
        slot: block.slot,
        position: block.position ?? 0,
        imageUrl: block.imageUrl ?? null,
        imageAlt: block.imageAlt ?? null,
        textContent: block.textContent ?? null,
        variant: block.variant ?? null,
        size: block.size,
        paletteOverride: block.paletteOverride ?? null,
      }).run();
    }

    return createdItinerary;
  });

  await logActorActivity(actor, "create", "itinerary", created.id, { label: newTitle });
  return created;
}
