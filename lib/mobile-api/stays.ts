import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  itineraries,
  itinerarySections,
  itineraryStays,
  mobileUndoTombstones,
} from "@/drizzle/schema";
import { MobileApiError, TOMBSTONE_TTL_DAYS } from "./index";
import { createStay, deleteStay, updateStay, type StayData } from "@/lib/itineraries";
import { readItineraryRevision } from "@/lib/itineraries/conflict";
import { getCruiseLines, getResortBrands } from "@/lib/suggestions/statics";
import { PhotoAltSchema, PhotoPathSchema } from "@/lib/itinerary-photos-shared";
import { suggSchema } from "./sugg-schema";
import type { ActivityActor } from "@/lib/logging";

/**
 * Stays for /api/m (mobile full pass slice 5). Writes go through the
 * same lib/itineraries stay functions as the desktop. The phone
 * picks a section by check-in date containment (same rule as days).
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

const optStr = (max: number) =>
  z.string().trim().max(max).nullable().optional();

export const staySchema = z
  .object({
    kind: z.enum(["hotel", "resort", "cruise"]).default("hotel"),
    hotelName: z
      .string()
      .trim()
      .min(1, "Give the stay a name.")
      .max(160, "Keep the name under 160 characters."),
    checkInDate: z.string().regex(DATE_RE, "Pick the check-in date."),
    checkOutDate: z.string().regex(DATE_RE, "Pick the check-out date."),
    checkInTime: z.string().regex(TIME_RE).nullable().optional(),
    checkOutTime: z.string().regex(TIME_RE).nullable().optional(),
    address: optStr(300),
    notes: optStr(2000),
    mealPlan: optStr(80),
    transfersIncluded: z.boolean().nullable().optional(),
    transfersNote: optStr(200),
    cruiseLine: optStr(120),
    cabin: optStr(80),
    deck: optStr(80),
    embarkPort: optStr(120),
    disembarkPort: optStr(120),
    resortBrand: optStr(120),
    // Port list from a pasted cruise confirmation (slice D): the
    // phone carries it through so the desktop "Lay out sailing
    // days" step still finds it. No phone UI edits it directly.
    portsList: optStr(4000),
    imagePath: PhotoPathSchema,
    imageAlt: PhotoAltSchema,
    sugg: suggSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!isRealDate(v.checkInDate)) {
      ctx.addIssue({ code: "custom", path: ["checkInDate"], message: "That date doesn't exist." });
    }
    if (!isRealDate(v.checkOutDate)) {
      ctx.addIssue({ code: "custom", path: ["checkOutDate"], message: "That date doesn't exist." });
    }
    if (v.checkOutDate < v.checkInDate) {
      ctx.addIssue({
        code: "custom",
        path: ["checkOutDate"],
        message: "Check-out has to be after check-in.",
      });
    }
  });

export type StayInput = z.infer<typeof staySchema>;

export function parseStay(body: unknown): StayInput {
  const parsed = staySchema.safeParse(body);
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

export const patchStaySchema = z
  .object({
    kind: z.enum(["hotel", "resort", "cruise"]).optional(),
    hotelName: z.string().trim().min(1).max(160).optional(),
    checkInDate: z.string().regex(DATE_RE).optional(),
    checkOutDate: z.string().regex(DATE_RE).optional(),
    checkInTime: z.string().regex(TIME_RE).nullable().optional(),
    checkOutTime: z.string().regex(TIME_RE).nullable().optional(),
    address: optStr(300),
    notes: optStr(2000),
    mealPlan: optStr(80),
    transfersIncluded: z.boolean().nullable().optional(),
    transfersNote: optStr(200),
    cruiseLine: optStr(120),
    cabin: optStr(80),
    deck: optStr(80),
    embarkPort: optStr(120),
    disembarkPort: optStr(120),
    resortBrand: optStr(120),
    portsList: optStr(4000),
    imagePath: PhotoPathSchema,
    imageAlt: PhotoAltSchema,
    sugg: suggSchema,
    expectedRevision: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.checkInDate && !isRealDate(v.checkInDate)) {
      ctx.addIssue({ code: "custom", path: ["checkInDate"], message: "That date doesn't exist." });
    }
    if (v.checkOutDate && !isRealDate(v.checkOutDate)) {
      ctx.addIssue({ code: "custom", path: ["checkOutDate"], message: "That date doesn't exist." });
    }
    if (v.checkInDate && v.checkOutDate && v.checkOutDate < v.checkInDate) {
      ctx.addIssue({
        code: "custom",
        path: ["checkOutDate"],
        message: "Check-out has to be after check-in.",
      });
    }
  });

export type PatchStayInput = z.infer<typeof patchStaySchema>;

export function parsePatchStay(body: unknown): PatchStayInput {
  const parsed = patchStaySchema.safeParse(body);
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

function toStayData(input: Partial<StayInput>): Partial<StayData> {
  const clean = (v: string | null | undefined) =>
    v === undefined ? undefined : v?.trim() ? v.trim() : undefined;
  const out: Partial<StayData> = {};
  if (input.kind !== undefined) out.kind = input.kind;
  if (input.hotelName !== undefined) out.hotelName = input.hotelName;
  if (input.checkInDate !== undefined) out.checkInDate = input.checkInDate;
  if (input.checkOutDate !== undefined) out.checkOutDate = input.checkOutDate;
  if (input.checkInTime !== undefined) out.checkInTime = clean(input.checkInTime);
  if (input.checkOutTime !== undefined) out.checkOutTime = clean(input.checkOutTime);
  if (input.address !== undefined) out.address = clean(input.address);
  if (input.notes !== undefined) out.notes = clean(input.notes);
  if (input.mealPlan !== undefined) out.mealPlan = clean(input.mealPlan);
  // Transfers keep null = clear (same as the photo fields below);
  // the sheet sends null for non-resorts so switching kind away
  // from resort clears them, like resortBrand.
  if (input.transfersIncluded !== undefined) out.transfersIncluded = input.transfersIncluded;
  if (input.transfersNote !== undefined) out.transfersNote = clean(input.transfersNote) ?? null;
  if (input.cruiseLine !== undefined) out.cruiseLine = clean(input.cruiseLine);
  if (input.cabin !== undefined) out.cabin = clean(input.cabin);
  if (input.deck !== undefined) out.deck = clean(input.deck);
  if (input.embarkPort !== undefined) out.embarkPort = clean(input.embarkPort);
  if (input.disembarkPort !== undefined) out.disembarkPort = clean(input.disembarkPort);
  if (input.resortBrand !== undefined) out.resortBrand = clean(input.resortBrand);
  if (input.portsList !== undefined) out.portsList = clean(input.portsList);
  // Photo fields keep null = clear (clean() would drop it to undefined).
  if (input.imagePath !== undefined) out.imagePath = input.imagePath ?? null;
  if (input.imageAlt !== undefined) out.imageAlt = input.imageAlt ?? null;
  return out;
}

async function sectionForDate(itineraryId: number, date: string) {
  const sections = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId));
  if (sections.length === 0) {
    throw new MobileApiError(
      422,
      "no_sections",
      "This trip isn't set up yet. Add its first section on desktop."
    );
  }
  const sorted = [...sections].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return (
    sorted.find((s) => s.startDate && s.endDate && s.startDate <= date && date <= s.endDate) ??
    sorted[sorted.length - 1]
  );
}

export async function createStayComposite(
  itineraryId: number,
  input: StayInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  const itin = await db
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  if (!itin[0] || itin[0].deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }
  const section = await sectionForDate(itineraryId, input.checkInDate);
  const data = toStayData(input) as StayData;
  const [stay] = await createStay(section.id, data, actor);
  return {
    status: 201,
    payload: { stay, itineraryRevision: await readItineraryRevision(itineraryId) },
  };
}

export async function updateStayComposite(
  itineraryId: number,
  stayId: number,
  input: PatchStayInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  const rows = await db
    .select()
    .from(itineraryStays)
    .where(eq(itineraryStays.id, stayId))
    .limit(1);
  const stay = rows[0];
  if (!stay) {
    throw new MobileApiError(404, "stay_not_found", "That stay could not be found.");
  }
  const section = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.id, stay.sectionId))
    .limit(1);
  if (!section[0] || section[0].itineraryId !== itineraryId) {
    throw new MobileApiError(404, "stay_not_found", "That stay could not be found.");
  }
  // Stale-edit guard, mirroring /api/m segment saves: a save based
  // on an older itinerary revision is rejected instead of silently
  // overwriting a newer edit. Absent expectedRevision keeps the
  // old behaviour, exactly like segments.
  if (input.expectedRevision !== undefined) {
    const current = await readItineraryRevision(itineraryId);
    if (input.expectedRevision !== current) {
      throw new MobileApiError(
        409,
        "stale_edit",
        "This trip changed elsewhere. Reopen the item to see the latest."
      );
    }
  }
  const patch = toStayData(input);
  // A new check-in date can move the stay to another section.
  if (input.checkInDate && input.checkInDate !== stay.checkInDate) {
    const target = await sectionForDate(itineraryId, input.checkInDate);
    (patch as Record<string, unknown>).sectionId = target.id;
  }
  // Mirror the segment composite: an empty patch (e.g. only
  // expectedRevision sent) is a 200 no-op, never a Drizzle
  // no-values-to-set error.
  const updated =
    Object.keys(patch).length > 0
      ? (await updateStay(stayId, patch as Partial<StayData>, actor))[0]
      : stay;
  return {
    status: 200,
    payload: { stay: updated, itineraryRevision: await readItineraryRevision(itineraryId) },
  };
}

export async function deleteStayComposite(
  itineraryId: number,
  stayId: number,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  const rows = await db
    .select()
    .from(itineraryStays)
    .where(eq(itineraryStays.id, stayId))
    .limit(1);
  const stay = rows[0];
  if (!stay) {
    return { status: 200, payload: { deleted: false, tombstoneId: null } };
  }
  const section = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.id, stay.sectionId))
    .limit(1);
  if (!section[0] || section[0].itineraryId !== itineraryId) {
    throw new MobileApiError(404, "stay_not_found", "That stay could not be found.");
  }
  const expiresAt = new Date(
    Date.now() + TOMBSTONE_TTL_DAYS * 24 * 3600 * 1000
  ).toISOString();
  const [tombstone] = await db
    .insert(mobileUndoTombstones)
    .values({
      kind: "stay",
      itineraryId,
      label: stay.hotelName,
      payloadJson: JSON.stringify({ stay }),
      expiresAt,
    })
    .returning();
  await deleteStay(stayId, actor);
  return { status: 200, payload: { deleted: true, tombstoneId: tombstone.id } };
}

/**
 * Suggestion-memory bookkeeping for the /api/m stay writes
 * (2026-11-30): the route handlers read the pre-save values here,
 * then call recordStaySave after the write commits. Only the
 * allowlisted fields (name/address/kind + catalog-matched
 * cruise line/resort brand, consensus B2) ever leave this module.
 */
export async function readStayRecordValues(
  stayId: number
): Promise<{
  hotelName: string;
  address: string | null;
  kind: string;
  cruiseLine: string | null;
  resortBrand: string | null;
} | null> {
  const rows = await db
    .select({
      hotelName: itineraryStays.hotelName,
      address: itineraryStays.address,
      kind: itineraryStays.kind,
      cruiseLine: itineraryStays.cruiseLine,
      resortBrand: itineraryStays.resortBrand,
    })
    .from(itineraryStays)
    .where(eq(itineraryStays.id, stayId))
    .limit(1);
  return rows[0] ?? null;
}

export function effectiveStayRecordValues(
  oldV: {
    hotelName: string;
    address: string | null;
    kind: string;
    cruiseLine: string | null;
    resortBrand: string | null;
  },
  input: Partial<StayInput>
): {
  hotelName: string;
  address: string | null;
  kind: string;
  cruiseLine: string | null;
  resortBrand: string | null;
} {
  const patch = toStayData(input);
  return {
    hotelName: patch.hotelName ?? oldV.hotelName,
    address: patch.address !== undefined ? patch.address : oldV.address,
    kind: patch.kind ?? oldV.kind,
    cruiseLine: patch.cruiseLine !== undefined ? patch.cruiseLine : oldV.cruiseLine,
    resortBrand: patch.resortBrand !== undefined ? patch.resortBrand : oldV.resortBrand,
  };
}

export interface MobileCatalogs {
  cruiseLines: { name: string; ships: string[] }[];
  resortBrands: string[];
  recentStays: string[];
}

export async function getMobileCatalogs(): Promise<MobileCatalogs> {
  const recents = await db
    .select({
      hotelName: itineraryStays.hotelName,
      n: sql<number>`COUNT(*)`,
    })
    .from(itineraryStays)
    .groupBy(itineraryStays.hotelName)
    .orderBy(sql`COUNT(*) DESC`)
    .limit(8);
  return {
    cruiseLines: getCruiseLines(),
    resortBrands: getResortBrands().map((b) => b.name),
    recentStays: recents.map((r) => r.hotelName),
  };
}
