import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  itineraries,
  itineraryDays,
  itinerarySections,
  itineraryStays,
} from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  createSection,
  deleteSection,
  getSectionById,
  getSectionsForItinerary,
  reorderSections,
  updateSection,
} from "@/lib/itineraries";
import { PALETTES } from "@/lib/theme/palettes";
import { suggSchema } from "./sugg-schema";
import type { ActivityActor } from "@/lib/logging";

/**
 * Itinerary sections for /api/m (parity fix slice D, 2026-12-01).
 * Mirrors the desktop section model exactly: sections hold the
 * base city, date span, per-section timezone and theme override;
 * days and stays belong to a section. Writes go through the same
 * lib/itineraries functions as the desktop, so the revision
 * triggers keep firing. Day/stay section assignment stays the
 * established /m rule (date containment) — these endpoints only
 * manage the sections themselves.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const PALETTE_NAMES = PALETTES.map((p) => p.name);

const optDate = (label: string) =>
  z.string().regex(DATE_RE, `Pick the ${label} date.`).nullable().optional();

const timezoneField = z
  .string()
  .refine(isValidTimezone, { message: "Pick a timezone from the list." })
  .nullable()
  .optional();

const themeOverrideField = z
  .string()
  .refine((v) => PALETTE_NAMES.includes(v), { message: "Pick colours from the list." })
  .nullable()
  .optional();

export const createSectionSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Give this part of the trip a name.")
      .max(120, "Keep the name under 120 characters."),
    baseCity: z.string().trim().max(120).nullable().optional(),
    startDate: optDate("start"),
    endDate: optDate("end"),
    timezone: timezoneField,
    themePresetOverride: themeOverrideField,
    sugg: suggSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.startDate && !isRealDate(v.startDate)) {
      ctx.addIssue({ code: "custom", path: ["startDate"], message: "That date doesn't exist." });
    }
    if (v.endDate && !isRealDate(v.endDate)) {
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "That date doesn't exist." });
    }
    if (v.startDate && v.endDate && v.endDate < v.startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "The end date has to be after the start date.",
      });
    }
  });

export type CreateSectionInput = z.infer<typeof createSectionSchema>;

export const patchSectionSchema = z
  .object({
    title: z.string().trim().min(1, "Give this part of the trip a name.").max(120).optional(),
    baseCity: z.string().trim().max(120).nullable().optional(),
    startDate: optDate("start"),
    endDate: optDate("end"),
    timezone: timezoneField,
    themePresetOverride: themeOverrideField,
    sugg: suggSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.startDate && !isRealDate(v.startDate)) {
      ctx.addIssue({ code: "custom", path: ["startDate"], message: "That date doesn't exist." });
    }
    if (v.endDate && !isRealDate(v.endDate)) {
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "That date doesn't exist." });
    }
    if (v.startDate && v.endDate && v.endDate < v.startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "The end date has to be after the start date.",
      });
    }
  });

export type PatchSectionInput = z.infer<typeof patchSectionSchema>;

function parseWith<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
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

export function parseCreateSection(body: unknown): CreateSectionInput {
  return parseWith(createSectionSchema, body);
}

export function parsePatchSection(body: unknown): PatchSectionInput {
  return parseWith(patchSectionSchema, body);
}

export interface MobileSection {
  id: number;
  title: string;
  baseCity: string | null;
  startDate: string | null;
  endDate: string | null;
  position: number | null;
  themePresetOverride: string | null;
  timezone: string | null;
  dayCount: number;
  stayCount: number;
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

async function loadSectionInItinerary(itineraryId: number, sectionId: number) {
  await assertItinerary(itineraryId);
  const section = await getSectionById(sectionId);
  if (!section || section.itineraryId !== itineraryId) {
    throw new MobileApiError(404, "section_not_found", "That part of the trip could not be found.");
  }
  return section;
}

export async function listSectionsForMobile(
  itineraryId: number
): Promise<MobileSection[]> {
  await assertItinerary(itineraryId);
  const sections = await getSectionsForItinerary(itineraryId);
  if (sections.length === 0) return [];
  const ids = sections.map((s) => s.id);
  const [days, stays] = await Promise.all([
    db.select({ sectionId: itineraryDays.sectionId }).from(itineraryDays).where(inArray(itineraryDays.sectionId, ids)),
    db.select({ sectionId: itineraryStays.sectionId }).from(itineraryStays).where(inArray(itineraryStays.sectionId, ids)),
  ]);
  const dayCounts = new Map<number, number>();
  for (const d of days) dayCounts.set(d.sectionId, (dayCounts.get(d.sectionId) ?? 0) + 1);
  const stayCounts = new Map<number, number>();
  for (const s of stays) stayCounts.set(s.sectionId, (stayCounts.get(s.sectionId) ?? 0) + 1);
  return sections.map((s) => ({
    id: s.id,
    title: s.title,
    baseCity: s.baseCity,
    startDate: s.startDate,
    endDate: s.endDate,
    position: s.position,
    themePresetOverride: s.themePresetOverride,
    timezone: s.timezone,
    dayCount: dayCounts.get(s.id) ?? 0,
    stayCount: stayCounts.get(s.id) ?? 0,
  }));
}

export async function createSectionComposite(
  itineraryId: number,
  input: CreateSectionInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  await assertItinerary(itineraryId);
  const [created] = await createSection(itineraryId, {
    title: input.title,
    baseCity: input.baseCity ?? undefined,
    startDate: input.startDate ?? undefined,
    endDate: input.endDate ?? undefined,
    timezone: input.timezone ?? null,
  }, actor);
  // createSection doesn't take the theme override (desktop sets it
  // in a second PATCH); fold it in here so the phone does one call.
  let section = created;
  if (input.themePresetOverride !== undefined) {
    const [updated] = await updateSection(created.id, {
      themePresetOverride: input.themePresetOverride ?? null,
    });
    section = updated;
  }
  return {
    status: 201,
    payload: {
      section: {
        id: section.id,
        title: section.title,
        baseCity: section.baseCity,
        startDate: section.startDate,
        endDate: section.endDate,
        position: section.position,
        themePresetOverride: section.themePresetOverride,
        timezone: section.timezone,
        dayCount: 0,
        stayCount: 0,
      },
    },
  };
}

export async function updateSectionComposite(
  itineraryId: number,
  sectionId: number,
  input: PatchSectionInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  const section = await loadSectionInItinerary(itineraryId, sectionId);
  // Merged-range check: a single-sided date edit must not invert
  // the span against the stored other end.
  const start = input.startDate !== undefined ? input.startDate : section.startDate;
  const end = input.endDate !== undefined ? input.endDate : section.endDate;
  if (start && end && end < start) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "The end date has to be after the start date.",
      { endDate: "The end date has to be after the start date." }
    );
  }
  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.baseCity !== undefined) patch.baseCity = input.baseCity?.trim() ? input.baseCity.trim() : null;
  if (input.startDate !== undefined) patch.startDate = input.startDate ?? null;
  if (input.endDate !== undefined) patch.endDate = input.endDate ?? null;
  if (input.timezone !== undefined) patch.timezone = input.timezone ?? null;
  if (input.themePresetOverride !== undefined) {
    patch.themePresetOverride = input.themePresetOverride ?? null;
  }
  const [updated] = await updateSection(sectionId, patch as Parameters<typeof updateSection>[1], actor);
  const counts = await listSectionsForMobile(itineraryId);
  const withCounts = counts.find((s) => s.id === sectionId);
  return {
    status: 200,
    payload: {
      section: withCounts ?? {
        id: updated.id,
        title: updated.title,
        baseCity: updated.baseCity,
        startDate: updated.startDate,
        endDate: updated.endDate,
        position: updated.position,
        themePresetOverride: updated.themePresetOverride,
        timezone: updated.timezone,
        dayCount: 0,
        stayCount: 0,
      },
    },
  };
}

export async function deleteSectionComposite(
  itineraryId: number,
  sectionId: number,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  await loadSectionInItinerary(itineraryId, sectionId);
  const [days, stays] = await Promise.all([
    db.select({ id: itineraryDays.id }).from(itineraryDays).where(eq(itineraryDays.sectionId, sectionId)),
    db.select({ id: itineraryStays.id }).from(itineraryStays).where(eq(itineraryStays.sectionId, sectionId)),
  ]);
  // Same semantics as the desktop Delete Section button: the
  // section and everything in it goes (FK cascade). The phone UI
  // confirms with the counts first.
  await deleteSection(sectionId, actor);
  return {
    status: 200,
    payload: { deleted: true, daysRemoved: days.length, staysRemoved: stays.length },
  };
}

export async function reorderSectionsComposite(
  itineraryId: number,
  orderedIds: number[],
  expectedIds: number[],
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  await assertItinerary(itineraryId);
  const current = await getSectionsForItinerary(itineraryId);
  const currentIds = new Set(current.map((s) => s.id));
  const expectedSet = new Set(expectedIds);
  const sameSet =
    currentIds.size === expectedSet.size &&
    [...currentIds].every((id) => expectedSet.has(id));
  if (!sameSet) {
    throw new MobileApiError(
      409,
      "stale_order",
      "This trip changed elsewhere. Reopen it to see the latest."
    );
  }
  const result = await reorderSections(itineraryId, orderedIds, actor);
  if (!result) {
    throw new MobileApiError(
      409,
      "stale_order",
      "This trip changed elsewhere. Reopen it to see the latest."
    );
  }
  const sections = await listSectionsForMobile(itineraryId);
  return { status: 200, payload: { sections } };
}

/**
 * Suggestion-memory bookkeeping for the /api/m section writes
 * (slice D): route handlers read pre-save values here, then call
 * recordSectionSave after the write commits. Title/baseCity only.
 */
export async function readSectionRecordValues(
  sectionId: number
): Promise<{ title: string; baseCity: string | null } | null> {
  const section = await getSectionById(sectionId);
  return section ? { title: section.title, baseCity: section.baseCity } : null;
}

export function effectiveSectionRecordValues(
  oldV: { title: string; baseCity: string | null },
  input: PatchSectionInput
): { title: string; baseCity: string | null } {
  return {
    title: input.title !== undefined ? input.title : oldV.title,
    baseCity:
      input.baseCity !== undefined
        ? input.baseCity?.trim()
          ? input.baseCity.trim()
          : null
        : oldV.baseCity,
  };
}
