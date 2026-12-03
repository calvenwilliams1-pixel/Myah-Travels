import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  itineraries,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraryStays,
  portals,
} from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  copySegmentToDay,
  createSegmentsBulk,
  duplicateItineraryAsTemplate,
  duplicateSegment,
  getDayById,
  getSectionById,
  getSegmentById,
} from "@/lib/itineraries";
import { getLegsForSegments } from "@/lib/itineraries/travelLegs";
import { attachItineraryWallRowsIfAbsent } from "@/lib/portal-items/itinerary-views";
import { checkTrip, type TripChecks } from "@/lib/itineraries/checks";
import { BulkAddRequestSchema } from "@/lib/validation/itinerary";
import type { ActivityActor } from "@/lib/logging";
import {
  bumpSnippetUse,
  createSnippet,
  listSnippets,
  type Snippet,
} from "@/lib/suggestions/snippets";

/**
 * Itinerary power tools for /api/m (parity fix slice D, 2026-12-01):
 * bulk add, duplicate segment, copy segment from another trip,
 * trip checks, use-as-template, and instruction snippets. Every
 * write reuses the same lib/itineraries functions as the desktop
 * editor — no forked logic. Trip checks are advisory only and
 * never block anything.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

async function assertItinerary(itineraryId: number) {
  const rows = await db
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  if (!rows[0] || rows[0].deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }
  return rows[0];
}

/**
 * Async twin of findOrCreateDay (lib/mobile-api/index.ts): same
 * rules — existing day wins, stray dates outside the trip's known
 * span are refused, new days land in the section whose dates
 * contain them (last section otherwise). Used by the async
 * composites that call lib/itineraries writers.
 */
export async function findOrCreateDayForMobile(itineraryId: number, date: string) {
  const sections = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId))
    .orderBy(asc(itinerarySections.position));
  if (sections.length === 0) {
    throw new MobileApiError(
      422,
      "no_sections",
      "This trip isn't set up yet. Add its first section on desktop."
    );
  }
  const sectionIds = sections.map((s) => s.id);
  const allDays = await db
    .select()
    .from(itineraryDays)
    .where(inArray(itineraryDays.sectionId, sectionIds));
  const existing = allDays.find((d) => d.date === date);
  if (existing) return { day: existing, created: false };

  const bounds = [
    ...sections.flatMap((s) => [s.startDate, s.endDate]),
    ...allDays.map((d) => d.date),
  ].filter((d): d is string => !!d);
  if (bounds.length > 0) {
    const min = bounds.reduce((a, b) => (a < b ? a : b));
    const max = bounds.reduce((a, b) => (a > b ? a : b));
    if (date < min || date > max) {
      throw new MobileApiError(422, "date_out_of_range", "That day isn't part of this trip.");
    }
  }

  const section =
    sections.find((s) => s.startDate && s.endDate && s.startDate <= date && date <= s.endDate) ??
    sections[sections.length - 1];
  const dayNumber = allDays.filter((d) => d.date < date).length + 1;
  const [day] = await db
    .insert(itineraryDays)
    .values({ sectionId: section.id, date, dayNumber })
    .returning();
  return { day, created: true };
}

async function loadSegmentInItinerary(itineraryId: number, segmentId: number) {
  await assertItinerary(itineraryId);
  const segment = await getSegmentById(segmentId);
  if (!segment) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  const day = await getDayById(segment.dayId);
  const section = day ? await getSectionById(day.sectionId) : null;
  if (!day || !section || section.itineraryId !== itineraryId) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  return { segment, day };
}

function segmentSummary(segment: typeof itinerarySegments.$inferSelect, date: string) {
  return {
    id: segment.id,
    dayId: segment.dayId,
    date,
    type: segment.type,
    title: segment.title,
    startTime: segment.startTime,
    endTime: segment.endTime,
    location: segment.location,
    description: segment.instructions,
    imagePath: segment.imagePath,
    imageAlt: segment.imageAlt,
    position: segment.position,
  };
}

// ---------------------------------------------------------------------
// Bulk add
// ---------------------------------------------------------------------

export const bulkAddSchema = z
  .object({
    date: z.string().regex(DATE_RE, "Pick a day on the trip."),
    segments: BulkAddRequestSchema.shape.segments,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!isRealDate(v.date)) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "That date doesn't exist." });
    }
  });

export type BulkAddInput = z.infer<typeof bulkAddSchema>;

export function parseBulkAdd(body: unknown): BulkAddInput {
  const parsed = bulkAddSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "body");
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new MobileApiError(
      422,
      "validation_failed",
      Object.values(fields)[0] ?? "Please check what you entered.",
      fields
    );
  }
  return parsed.data;
}

export async function bulkAddComposite(
  itineraryId: number,
  input: BulkAddInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  await assertItinerary(itineraryId);
  const { day } = await findOrCreateDayForMobile(itineraryId, input.date);
  // Same transactional writer as the desktop bulk endpoint:
  // all-or-nothing, legs included.
  const ids = await createSegmentsBulk(day.id, input.segments, actor);
  return {
    status: 201,
    payload: { segmentIds: ids, day: { id: day.id, date: day.date }, count: ids.length },
  };
}

// ---------------------------------------------------------------------
// Duplicate + copy segment
// ---------------------------------------------------------------------

export async function duplicateSegmentComposite(
  itineraryId: number,
  segmentId: number,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  const { day } = await loadSegmentInItinerary(itineraryId, segmentId);
  // Same writer as the desktop Duplicate button (legs copied,
  // manualPosition reset).
  const copy = await duplicateSegment(segmentId, actor);
  if (!copy) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  return { status: 201, payload: { segment: segmentSummary(copy, day.date) } };
}

export const copySegmentSchema = z
  .object({
    sourceSegmentId: z.number().int().positive(),
    date: z.string().regex(DATE_RE, "Pick a day on the trip."),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!isRealDate(v.date)) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "That date doesn't exist." });
    }
  });

export type CopySegmentInput = z.infer<typeof copySegmentSchema>;

export function parseCopySegment(body: unknown): CopySegmentInput {
  const parsed = copySegmentSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(422, "validation_failed", "Please check what you entered.");
  }
  return parsed.data;
}

export async function copySegmentComposite(
  itineraryId: number,
  input: CopySegmentInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  await assertItinerary(itineraryId);
  // Source may live in any itinerary — cross-copy is the point
  // (same rule as the desktop copy-segment endpoint).
  const source = await getSegmentById(input.sourceSegmentId);
  if (!source) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  const { day } = await findOrCreateDayForMobile(itineraryId, input.date);
  const copy = await copySegmentToDay(input.sourceSegmentId, day.id, actor);
  if (!copy) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  return { status: 201, payload: { segment: segmentSummary(copy, day.date) } };
}

// ---------------------------------------------------------------------
// Trip checks (advisory — never blocks saving)
// ---------------------------------------------------------------------

export async function getTripChecksForMobile(
  itineraryId: number
): Promise<TripChecks> {
  await assertItinerary(itineraryId);
  const sections = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId))
    .orderBy(asc(itinerarySections.position));
  if (sections.length === 0) {
    return { warnings: [], nights: [], totalNights: 0, accountedNights: 0 };
  }
  const sectionIds = sections.map((s) => s.id);
  const [days, stays] = await Promise.all([
    db.select().from(itineraryDays).where(inArray(itineraryDays.sectionId, sectionIds)),
    db.select().from(itineraryStays).where(inArray(itineraryStays.sectionId, sectionIds)),
  ]);
  const dayIds = days.map((d) => d.id);
  const segments =
    dayIds.length > 0
      ? await db.select().from(itinerarySegments).where(inArray(itinerarySegments.dayId, dayIds))
      : [];
  const travelIds = segments.filter((s) => s.type === "travel").map((s) => s.id);
  const legsMap = await getLegsForSegments(travelIds);

  const segsByDay = new Map<number, typeof segments>();
  for (const s of segments) {
    const arr = segsByDay.get(s.dayId) ?? [];
    arr.push(s);
    segsByDay.set(s.dayId, arr);
  }
  const daysBySection = new Map<number, typeof days>();
  for (const d of days) {
    const arr = daysBySection.get(d.sectionId) ?? [];
    arr.push(d);
    daysBySection.set(d.sectionId, arr);
  }
  const staysBySection = new Map<number, typeof stays>();
  for (const s of stays) {
    const arr = staysBySection.get(s.sectionId) ?? [];
    arr.push(s);
    staysBySection.set(s.sectionId, arr);
  }

  return checkTrip(
    sections.map((section) => ({
      title: section.title,
      startDate: section.startDate,
      endDate: section.endDate,
      days: (daysBySection.get(section.id) ?? []).map((day) => ({
        date: day.date,
        segments: (segsByDay.get(day.id) ?? []).map((seg) => ({
          type: seg.type,
          legs: (legsMap.get(seg.id) ?? []).map((leg) => ({
            travelMode: leg.travelMode,
            origin: leg.origin,
            destination: leg.destination,
            departureAt: leg.departureAt,
            arrivalAt: leg.arrivalAt,
            originTimezone: leg.originTimezone,
            destinationTimezone: leg.destinationTimezone,
            operator: leg.operator,
            identifier: leg.identifier,
          })),
        })),
      })),
      stays: (staysBySection.get(section.id) ?? []).map((stay) => ({
        hotelName: stay.hotelName,
        kind: stay.kind,
        checkInDate: stay.checkInDate,
        checkOutDate: stay.checkOutDate,
      })),
    }))
  );
}

// ---------------------------------------------------------------------
// Use as template (duplicate itinerary to a portal)
// ---------------------------------------------------------------------

export const duplicateToPortalSchema = z
  .object({
    portalId: z.number().int().positive(),
    title: z
      .string()
      .trim()
      .min(1, "Give the copy a name.")
      .max(120, "Keep the name under 120 characters."),
  })
  .strict();

export type DuplicateToPortalInput = z.infer<typeof duplicateToPortalSchema>;

export function parseDuplicateToPortal(body: unknown): DuplicateToPortalInput {
  const parsed = duplicateToPortalSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "body");
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new MobileApiError(
      422,
      "validation_failed",
      Object.values(fields)[0] ?? "Please check what you entered.",
      fields
    );
  }
  return parsed.data;
}

export async function duplicateToPortalComposite(
  sourceId: number,
  input: DuplicateToPortalInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  await assertItinerary(sourceId);
  const portalRows = await db
    .select()
    .from(portals)
    .where(eq(portals.id, input.portalId))
    .limit(1);
  if (!portalRows[0] || portalRows[0].deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip could not be found.");
  }
  // Same deep-copy as the desktop Itinerary Library: structure,
  // segments and stays carry; dates and booking references don't.
  const created = await duplicateItineraryAsTemplate(sourceId, input.portalId, input.title, actor);
  if (!created) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }
  // Auto-attach (bugfix slice D): a copy made from the phone goes
  // on the target portal's wall right away — full card + At a
  // Glance + Day by Day, exactly like desktop Attach. This is
  // also how inquiry-started trips get their itinerary on the
  // wall: start-trip creates the portal, the copy lands here.
  attachItineraryWallRowsIfAbsent(input.portalId, created.id);
  return {
    status: 201,
    payload: { itinerary: { id: created.id, title: created.title, portalId: input.portalId } },
  };
}

// ---------------------------------------------------------------------
// Instruction snippets
// ---------------------------------------------------------------------

export const createSnippetSchema = z
  .object({
    title: z.string().trim().min(1, "Give the saved note a name.").max(120),
    content: z.string().trim().min(1, "Write the note first.").max(2000),
  })
  .strict();

export function parseCreateSnippet(body: unknown): z.infer<typeof createSnippetSchema> {
  const parsed = createSnippetSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(422, "validation_failed", "Please check what you entered.");
  }
  return parsed.data;
}

export async function listSnippetsForMobile(): Promise<Snippet[]> {
  return listSnippets();
}

export async function createSnippetComposite(
  input: z.infer<typeof createSnippetSchema>
): Promise<{ status: number; payload: unknown }> {
  const snippet = await createSnippet(input.title, input.content);
  if (!snippet) {
    throw new MobileApiError(422, "validation_failed", "Please check what you entered.");
  }
  return { status: 201, payload: { snippet } };
}

export async function useSnippetComposite(
  snippetId: number
): Promise<{ status: number; payload: unknown }> {
  await bumpSnippetUse(snippetId);
  return { status: 200, payload: { success: true } };
}
