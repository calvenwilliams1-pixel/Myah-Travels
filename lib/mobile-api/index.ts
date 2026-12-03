import { createHash } from "crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  idempotencyKeys,
  itineraries,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraryStays,
  itineraryTravelLegs,
  media,
  mobileUndoTombstones,
  portalDocuments,
  portalItems,
  portals,
} from "@/drizzle/schema";
import { addDaysToISODate } from "@/lib/itineraries/dates";
import { suggSchema } from "./sugg-schema";
import { getSegmentsForDay } from "@/lib/itineraries";
import { logTxActivity, type ActivityActor } from "@/lib/logging";
import {
  PHOTO_FOLDER,
  PhotoAltSchema,
  PhotoPathSchema,
  cleanPhotoLabel,
} from "@/lib/itinerary-photos-shared";

/**
 * Companion app REST composites (/api/m/*), Phase 2a.
 *
 * Writes are idempotent: the phone sends an Idempotency-Key, the
 * server executes inside one synchronous SQLite transaction and
 * stores the response, so a retry after a timeout replays the
 * original result instead of duplicating. Only 2xx responses are
 * stored — a validation failure leaves no row, so a corrected body
 * can reuse the same key.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class MobileApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------
// Canonical hashing
// ---------------------------------------------------------------------

function normalizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeValue(v);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  const normalized = normalizeValue(value);
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        out[k] = sort((v as Record<string, unknown>)[k]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(sort(normalized));
}

export function hashBody(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}

// ---------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

const nullableTime = z
  .string()
  .regex(TIME_RE, "Use a time like 09:30.")
  .nullable()
  .optional();

export const createSegmentSchema = z
  .object({
    date: z.string().regex(DATE_RE, "Pick a day on the trip."),
    type: z.enum(["activity", "travel", "meal", "free_day"]),
    title: z.string().trim().max(120, "Keep the name under 120 characters.").optional(),
    startTime: nullableTime,
    endTime: nullableTime,
    location: z
      .string()
      .trim()
      .max(200, "Keep the location under 200 characters.")
      .nullable()
      .optional(),
    description: z
      .string()
      .trim()
      .max(2000, "Keep the note under 2000 characters.")
      .nullable()
      .optional(),
    imagePath: PhotoPathSchema,
    imageAlt: PhotoAltSchema,
    sugg: suggSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!isRealDate(v.date)) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "That date doesn't exist." });
    }
    if (v.type !== "free_day" && (!v.title || v.title.trim() === "")) {
      ctx.addIssue({ code: "custom", path: ["title"], message: "Please give it a name." });
    }
    if (v.type === "free_day" && (v.startTime || v.endTime)) {
      ctx.addIssue({
        code: "custom",
        path: ["startTime"],
        message: "A free day doesn't have times.",
      });
    }
    if (v.endTime && !v.startTime) {
      ctx.addIssue({
        code: "custom",
        path: ["endTime"],
        message: "Add a start time first.",
      });
    }
    if (v.startTime && v.endTime && v.endTime <= v.startTime) {
      ctx.addIssue({
        code: "custom",
        path: ["endTime"],
        message: "The end time has to be after the start time.",
      });
    }
  });

export type CreateSegmentInput = z.infer<typeof createSegmentSchema>;

export function parseCreateSegment(body: unknown): CreateSegmentInput {
  const parsed = createSegmentSchema.safeParse(body);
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
  const v = parsed.data;
  return {
    ...v,
    title: v.type === "free_day" && (!v.title || v.title.trim() === "") ? "Free day" : v.title?.trim(),
    startTime: v.startTime ?? null,
    endTime: v.endTime ?? null,
    location: v.location?.trim() ? v.location.trim() : null,
    description: v.description?.trim() ? v.description.trim() : null,
  };
}

// ---------------------------------------------------------------------
// Idempotent execution
// ---------------------------------------------------------------------

export interface IdempotentResult {
  status: number;
  payload: unknown;
  replayed: boolean;
}

export function withIdempotency(args: {
  key: string;
  endpoint: string;
  userId: number;
  body: unknown;
  execute: (tx: Tx) => { status: number; payload: unknown };
}): IdempotentResult {
  const requestHash = hashBody(args.body);
  // BEGIN IMMEDIATE: take the write lock up front. A deferred
  // transaction that reads then writes can hit SQLITE_BUSY_SNAPSHOT
  // (which busy_timeout does not retry) when another writer commits
  // in between.
  return db.transaction(
    (tx) => {
    const existing = tx
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.key, args.key),
          eq(idempotencyKeys.endpoint, args.endpoint),
          eq(idempotencyKeys.userId, args.userId)
        )
      )
      .get();

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new MobileApiError(
          409,
          "idempotency_conflict",
          "Something went wrong saving. Please try again."
        );
      }
      return {
        status: existing.status ?? 200,
        payload: existing.responseJson ? JSON.parse(existing.responseJson) : null,
        replayed: true,
      };
    }

    const result = args.execute(tx);

    if (result.status >= 200 && result.status < 300) {
      tx.insert(idempotencyKeys)
        .values({
          key: args.key,
          endpoint: args.endpoint,
          requestHash,
          userId: args.userId,
          responseJson: JSON.stringify(result.payload),
          status: result.status,
        })
        .run();
      // Opportunistic purge: keys older than 7 days, batched.
      tx.run(
        sql`DELETE FROM idempotency_keys WHERE rowid IN (SELECT rowid FROM idempotency_keys WHERE created_at < datetime('now', '-7 days') LIMIT 100)`
      );
    }

    return { ...result, replayed: false };
    },
    { behavior: "immediate" }
  );
}

// ---------------------------------------------------------------------
// Day find-or-create + segment ordering (mirrors desktop semantics)
// ---------------------------------------------------------------------

type DayRow = typeof itineraryDays.$inferSelect;
type SegmentRow = typeof itinerarySegments.$inferSelect;

function sortSegments(segments: SegmentRow[], orderMode: string): SegmentRow[] {
  const byTime = (a: SegmentRow, b: SegmentRow) => {
    if (a.startTime === b.startTime) return (a.position ?? 0) - (b.position ?? 0);
    if (a.startTime === null) return -1;
    if (b.startTime === null) return 1;
    return a.startTime < b.startTime ? -1 : 1;
  };
  if (orderMode === "manual") {
    return [...segments].sort((a, b) => {
      const am = a.manualPosition;
      const bm = b.manualPosition;
      if (am === bm) return byTime(a, b);
      if (am === null || am === undefined) return -1;
      if (bm === null || bm === undefined) return 1;
      return am - bm;
    });
  }
  return [...segments].sort(byTime);
}

function findOrCreateDay(
  tx: Tx,
  itineraryId: number,
  date: string
): { day: DayRow; created: boolean } {
  const sections = tx
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId))
    .orderBy(asc(itinerarySections.position))
    .all();
  if (sections.length === 0) {
    throw new MobileApiError(
      422,
      "no_sections",
      "This trip isn't set up yet. Add its first section on desktop."
    );
  }
  const sectionIds = sections.map((s) => s.id);

  const existing = tx
    .select()
    .from(itineraryDays)
    .where(and(eq(itineraryDays.date, date), inArray(itineraryDays.sectionId, sectionIds)))
    .get();
  if (existing) return { day: existing, created: false };

  // Range guard: when the trip's dates are known, refuse stray days.
  const allDays = tx
    .select()
    .from(itineraryDays)
    .where(inArray(itineraryDays.sectionId, sectionIds))
    .all();
  const bounds = [
    ...sections.flatMap((s) => [s.startDate, s.endDate]),
    ...allDays.map((d) => d.date),
  ].filter((d): d is string => !!d);
  if (bounds.length > 0) {
    const min = bounds.reduce((a, b) => (a < b ? a : b));
    const max = bounds.reduce((a, b) => (a > b ? a : b));
    if (date < min || date > max) {
      throw new MobileApiError(
        422,
        "date_out_of_range",
        "That day isn't part of this trip."
      );
    }
  }

  const section =
    sections.find(
      (s) => s.startDate && s.endDate && s.startDate <= date && date <= s.endDate
    ) ?? sections[sections.length - 1];
  const dayNumber = allDays.filter((d) => d.date < date).length + 1;

  const day = tx
    .insert(itineraryDays)
    .values({ sectionId: section.id, date, dayNumber })
    .returning()
    .get();
  return { day, created: true };
}

function readRevision(tx: Tx, itineraryId: number): number {
  const row = tx
    .select({ revision: itineraries.revision })
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .get();
  return row?.revision ?? 1;
}

// ---------------------------------------------------------------------
// Composites
// ---------------------------------------------------------------------

/**
 * Library check for photo writes (tx version of the lib/itineraries
 * guard): a newly attached path must match a media row in the
 * itinerary-photos folder. Unchanged paths are exempt so re-saves
 * never break after a photo is hidden from the library.
 */
function guardPhotoPathTx(tx: Tx, imagePath: unknown, currentPath?: string | null) {
  if (typeof imagePath !== "string") return;
  if (imagePath === currentPath) return;
  const row = tx
    .select({ id: media.id, folder: media.folder })
    .from(media)
    .where(eq(media.filePath, imagePath))
    .get();
  if (!row || row.folder !== PHOTO_FOLDER) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "That photo could not be saved. Please try again."
    );
  }
}

/** Fill a photo's auto-label if empty (meal/activity titles only). */
function backfillSegmentCaptionTx(
  tx: Tx,
  imagePath: string | null | undefined,
  type: string | null | undefined,
  title: string | null | undefined
) {
  if (!imagePath) return;
  if (type !== "meal" && type !== "activity") return;
  const caption = cleanPhotoLabel(title);
  if (!caption) return;
  tx.update(media)
    .set({ caption })
    .where(
      and(
        eq(media.filePath, imagePath),
        eq(media.folder, PHOTO_FOLDER),
        or(isNull(media.caption), eq(media.caption, ""))
      )
    )
    .run();
}

export function createSegmentComposite(
  tx: Tx,
  itineraryId: number,
  input: CreateSegmentInput,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const itinerary = tx
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .get();
  if (!itinerary || itinerary.deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }

  const { day, created } = findOrCreateDay(tx, itineraryId, input.date);

  guardPhotoPathTx(tx, input.imagePath);

  const maxRow = tx
    .select({ max: sql<number>`COALESCE(MAX(position), 0)` })
    .from(itinerarySegments)
    .where(eq(itinerarySegments.dayId, day.id))
    .get();

  const segment = tx
    .insert(itinerarySegments)
    .values({
      dayId: day.id,
      type: input.type,
      title: input.title ?? "Free day",
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      location: input.location ?? null,
      instructions: input.description ?? null,
      imagePath: input.imagePath ?? null,
      imageAlt: input.imageAlt ?? null,
      position: (maxRow?.max ?? 0) + 1000,
    })
    .returning()
    .get();

  backfillSegmentCaptionTx(tx, segment.imagePath, segment.type, segment.title);
  logTxActivity(tx, actor, "create", "itinerary_segment", segment.id, {
    label: segment.title,
  });

  const daySegments = tx
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.dayId, day.id))
    .all();

  return {
    status: 201,
    payload: {
      segment: {
        id: segment.id,
        dayId: segment.dayId,
        date: day.date,
        type: segment.type,
        title: segment.title,
        startTime: segment.startTime,
        endTime: segment.endTime,
        location: segment.location,
        description: segment.instructions,
        imagePath: segment.imagePath,
        imageAlt: segment.imageAlt,
        position: segment.position,
      },
      day: { id: day.id, date: day.date, created },
      dayOrder: sortSegments(daySegments, day.orderMode).map((s) => s.id),
      itineraryRevision: readRevision(tx, itineraryId),
    },
  };
}

export const TOMBSTONE_TTL_DAYS = 7;

function tombstoneExpiry(): string {
  return new Date(Date.now() + TOMBSTONE_TTL_DAYS * 24 * 3600 * 1000).toISOString();
}

function purgeExpiredTombstones(tx: Tx): void {
  tx.run(
    sql`DELETE FROM mobile_undo_tombstones WHERE rowid IN (SELECT rowid FROM mobile_undo_tombstones WHERE expires_at < datetime('now') LIMIT 100)`
  );
}

/**
 * Snapshot a segment + its legs into a tombstone (shared with the
 * desktop delete route since parity fix slice D, so both surfaces
 * offer the same 7-day restore). Caller deletes the row after.
 */
export function snapshotSegmentTombstoneTx(
  tx: Tx,
  itineraryId: number,
  segment: SegmentRow
): number {
  const legs = tx
    .select()
    .from(itineraryTravelLegs)
    .where(eq(itineraryTravelLegs.segmentId, segment.id))
    .all();
  const tombstone = tx
    .insert(mobileUndoTombstones)
    .values({
      kind: "segment",
      itineraryId,
      label: segment.title,
      payloadJson: JSON.stringify({ segment, legs }),
      expiresAt: tombstoneExpiry(),
    })
    .returning()
    .get();
  return tombstone.id;
}

/** Snapshot a stay into a tombstone (desktop parity, slice D). */
export function snapshotStayTombstoneTx(
  tx: Tx,
  itineraryId: number,
  stay: typeof itineraryStays.$inferSelect
): number {
  const tombstone = tx
    .insert(mobileUndoTombstones)
    .values({
      kind: "stay",
      itineraryId,
      label: stay.hotelName,
      payloadJson: JSON.stringify({ stay }),
      expiresAt: tombstoneExpiry(),
    })
    .returning()
    .get();
  return tombstone.id;
}

export function deleteSegmentComposite(
  tx: Tx,
  itineraryId: number,
  segmentId: number,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const itinerary = tx
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .get();
  if (!itinerary || itinerary.deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }

  const segment = tx
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, segmentId))
    .get();
  if (!segment) {
    // Already gone: undo converges instead of erroring.
    return {
      status: 200,
      payload: { deleted: false, tombstoneId: null, itineraryRevision: readRevision(tx, itineraryId) },
    };
  }

  const day = tx
    .select()
    .from(itineraryDays)
    .where(eq(itineraryDays.id, segment.dayId))
    .get();
  const section = day
    ? tx
        .select()
        .from(itinerarySections)
        .where(eq(itinerarySections.id, day.sectionId))
        .get()
    : null;
  if (!section || section.itineraryId !== itineraryId) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }

  // Snapshot the segment and its legs so Undo can restore them with
  // their original ids. SELECT * shape: new columns ride along.
  const tombstoneId = snapshotSegmentTombstoneTx(tx, itineraryId, segment);

  tx.delete(itinerarySegments).where(eq(itinerarySegments.id, segmentId)).run();
  logTxActivity(tx, actor, "delete", "itinerary_segment", segmentId, {
    label: segment.title,
  });
  purgeExpiredTombstones(tx);
  return {
    status: 200,
    payload: {
      deleted: true,
      tombstoneId,
      itineraryRevision: readRevision(tx, itineraryId),
    },
  };
}

export function undoTombstoneComposite(
  tx: Tx,
  tombstoneId: number,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const tombstone = tx
    .select()
    .from(mobileUndoTombstones)
    .where(eq(mobileUndoTombstones.id, tombstoneId))
    .get();
  if (!tombstone || tombstone.expiresAt < new Date().toISOString()) {
    throw new MobileApiError(410, "undo_expired", "That can no longer be brought back.");
  }

  if (tombstone.kind === "segment") {
    const { segment, legs } = JSON.parse(tombstone.payloadJson) as {
      segment: SegmentRow;
      legs: (typeof itineraryTravelLegs.$inferSelect)[];
    };
    const day = tx
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.id, segment.dayId))
      .get();
    if (!day) {
      throw new MobileApiError(409, "day_gone", "That day is gone, so the item can't go back.");
    }
    const clash = tx
      .select({ id: itinerarySegments.id })
      .from(itinerarySegments)
      .where(eq(itinerarySegments.id, segment.id))
      .get();
    if (clash) {
      throw new MobileApiError(409, "already_restored", "That item is already back.");
    }
    // In time mode the sort places it; in manual mode it keeps its
    // old slot (manualPosition rides along in the snapshot).
    tx.insert(itinerarySegments).values(segment).run();
    for (const leg of legs) {
      tx.insert(itineraryTravelLegs).values(leg).run();
    }
    tx.delete(mobileUndoTombstones).where(eq(mobileUndoTombstones.id, tombstoneId)).run();
    logTxActivity(tx, actor, "restore", "itinerary_segment", segment.id, {
      label: segment.title,
    });
    return {
      status: 200,
      payload: {
        restored: true,
        kind: "segment",
        segmentId: segment.id,
        date: day.date,
        itineraryRevision: tombstone.itineraryId ? readRevision(tx, tombstone.itineraryId) : null,
      },
    };
  }

  if (tombstone.kind === "document") {
    const { documentId } = JSON.parse(tombstone.payloadJson) as { documentId: number };
    const doc = tx
      .select()
      .from(portalDocuments)
      .where(eq(portalDocuments.id, documentId))
      .get();
    if (!doc) {
      throw new MobileApiError(410, "undo_expired", "That can no longer be brought back.");
    }
    tx.update(portalDocuments)
      .set({ deletedAt: null })
      .where(eq(portalDocuments.id, documentId))
      .run();
    tx.delete(mobileUndoTombstones).where(eq(mobileUndoTombstones.id, tombstoneId)).run();
    return {
      status: 200,
      payload: { restored: true, kind: "document", documentId },
    };
  }

  if (tombstone.kind === "stay") {
    const { stay } = JSON.parse(tombstone.payloadJson) as {
      stay: typeof itineraryStays.$inferSelect;
    };
    const section = tx
      .select()
      .from(itinerarySections)
      .where(eq(itinerarySections.id, stay.sectionId))
      .get();
    if (!section) {
      throw new MobileApiError(409, "section_gone", "That part of the trip is gone, so the stay can't go back.");
    }
    const clash = tx
      .select({ id: itineraryStays.id })
      .from(itineraryStays)
      .where(eq(itineraryStays.id, stay.id))
      .get();
    if (clash) {
      throw new MobileApiError(409, "already_restored", "That stay is already back.");
    }
    tx.insert(itineraryStays).values(stay).run();
    tx.delete(mobileUndoTombstones).where(eq(mobileUndoTombstones.id, tombstoneId)).run();
    logTxActivity(tx, actor, "restore", "itinerary_stay", stay.id, {
      label: stay.hotelName,
    });
    return {
      status: 200,
      payload: { restored: true, kind: "stay", stayId: stay.id },
    };
  }

  if (tombstone.kind === "portal_item") {
    const { item } = JSON.parse(tombstone.payloadJson) as {
      item: typeof portalItems.$inferSelect;
    };
    const portal = tx
      .select({ id: portals.id })
      .from(portals)
      .where(eq(portals.id, item.portalId))
      .get();
    if (!portal) {
      throw new MobileApiError(409, "portal_gone", "That portal is gone, so the item can't go back.");
    }
    const clash = tx
      .select({ id: portalItems.id })
      .from(portalItems)
      .where(eq(portalItems.id, item.id))
      .get();
    if (clash) {
      throw new MobileApiError(409, "already_restored", "That item is already back.");
    }
    // Itinerary view rows are unique per (portal, itinerary, view)
    // (migration 0049, pass1-itinerary R5): if the view was
    // re-attached after this row was deleted, restoring would
    // duplicate it — same answer as an id clash.
    if (item.itineraryId != null) {
      const viewClash = tx
        .select({ id: portalItems.id })
        .from(portalItems)
        .where(
          and(
            eq(portalItems.portalId, item.portalId),
            eq(portalItems.itineraryId, item.itineraryId),
            eq(portalItems.sourceType, item.sourceType)
          )
        )
        .get();
      if (viewClash) {
        throw new MobileApiError(409, "already_restored", "That item is already back.");
      }
    }
    tx.insert(portalItems).values(item).run();
    tx.delete(mobileUndoTombstones).where(eq(mobileUndoTombstones.id, tombstoneId)).run();
    return {
      status: 200,
      payload: { restored: true, kind: "portal_item", itemId: item.id },
    };
  }

  throw new MobileApiError(422, "undo_unsupported", "That can't be brought back from here.");
}

export interface RemovedItem {
  tombstoneId: number;
  kind: string;
  label: string;
  removedAt: string | null;
}

export async function listRemovedForItinerary(itineraryId: number): Promise<RemovedItem[]> {
  const now = new Date().toISOString();
  const rows = await db
    .select()
    .from(mobileUndoTombstones)
    .where(eq(mobileUndoTombstones.itineraryId, itineraryId));
  return rows
    .filter((r) => r.expiresAt >= now)
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .map((r) => ({
      tombstoneId: r.id,
      kind: r.kind,
      label: r.label,
      removedAt: r.createdAt,
    }));
}

// ---------------------------------------------------------------------
// GET payload for the day picker
// ---------------------------------------------------------------------

export interface MobileSegment {
  id: number;
  type: string;
  title: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
  imagePath: string | null;
  imageAlt: string | null;
  position: number | null;
}

export interface MobileDay {
  date: string;
  dayId: number | null;
  /** Owning section (parity fix slice D); null for synthetic days. */
  sectionId: number | null;
  title: string | null;
  dayNumber: number | null;
  orderMode: string;
  segments: MobileSegment[];
}

export interface MobileSectionSummary {
  id: number;
  title: string;
  baseCity: string | null;
  startDate: string | null;
  endDate: string | null;
  position: number | null;
  themePresetOverride: string | null;
  timezone: string | null;
}

export interface MobileItineraryPayload {
  itinerary: {
    id: number;
    title: string;
    revision: number;
    themePreset: string | null;
    fontPairing: string | null;
    timezone: string | null;
    themePack: string | null;
    themeArt: string | null;
  };
  sections: MobileSectionSummary[];
  days: MobileDay[];
}

export async function getItineraryForMobile(
  itineraryId: number
): Promise<MobileItineraryPayload> {
  const itineraryRows = await db
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  const itinerary = itineraryRows[0];
  if (!itinerary || itinerary.deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }

  const sections = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryId))
    .orderBy(asc(itinerarySections.position));
  const sectionIds = sections.map((s) => s.id);
  const dayRows =
    sectionIds.length > 0
      ? await db
          .select()
          .from(itineraryDays)
          .where(inArray(itineraryDays.sectionId, sectionIds))
          .orderBy(asc(itineraryDays.date))
      : [];

  const dayByDate = new Map(dayRows.map((d) => [d.date, d]));
  const bounds = [
    ...sections.flatMap((s) => [s.startDate, s.endDate]),
    ...dayRows.map((d) => d.date),
  ].filter((d): d is string => !!d);

  let dates: string[];
  if (bounds.length > 0) {
    const min = bounds.reduce((a, b) => (a < b ? a : b));
    const max = bounds.reduce((a, b) => (a > b ? a : b));
    dates = [];
    let cur: string | null = min;
    for (let i = 0; i < 400 && cur && cur <= max; i++) {
      dates.push(cur);
      cur = addDaysToISODate(cur, 1);
    }
  } else {
    dates = dayRows.map((d) => d.date);
  }

  const days: MobileDay[] = [];
  for (const date of dates) {
    const day = dayByDate.get(date);
    const segments: MobileSegment[] = day
      ? (await getSegmentsForDay(day.id)).map((s: SegmentRow) => ({
          id: s.id,
          type: s.type,
          title: s.title,
          startTime: s.startTime,
          endTime: s.endTime,
          location: s.location,
          description: s.instructions,
          imagePath: s.imagePath,
          imageAlt: s.imageAlt,
          position: s.position,
        }))
      : [];
    days.push({
      date,
      dayId: day?.id ?? null,
      sectionId: day?.sectionId ?? null,
      title: day?.title ?? null,
      dayNumber: day?.dayNumber ?? null,
      orderMode: day?.orderMode ?? "time",
      segments,
    });
  }

  return {
    itinerary: {
      id: itinerary.id,
      title: itinerary.title,
      revision: itinerary.revision,
      themePreset: itinerary.themePreset,
      fontPairing: itinerary.fontPairing,
      timezone: itinerary.timezone,
      themePack: itinerary.themePack,
      themeArt: itinerary.themeArt,
    },
    sections: sections.map((s) => ({
      id: s.id,
      title: s.title,
      baseCity: s.baseCity,
      startDate: s.startDate,
      endDate: s.endDate,
      position: s.position,
      themePresetOverride: s.themePresetOverride,
      timezone: s.timezone,
    })),
    days,
  };
}

// ---------------------------------------------------------------------
// Edit + move (mobile full pass slice 1)
// ---------------------------------------------------------------------

export const patchSegmentSchema = z
  .object({
    type: z.enum(["activity", "travel", "meal", "free_day"]).optional(),
    title: z.string().trim().max(120, "Keep the name under 120 characters.").optional(),
    startTime: nullableTime,
    endTime: nullableTime,
    location: z
      .string()
      .trim()
      .max(200, "Keep the location under 200 characters.")
      .nullable()
      .optional(),
    description: z
      .string()
      .trim()
      .max(2000, "Keep the note under 2000 characters.")
      .nullable()
      .optional(),
    imagePath: PhotoPathSchema,
    imageAlt: PhotoAltSchema,
    sugg: suggSchema,
    date: z.string().regex(DATE_RE, "Pick a day on the trip.").optional(),
    expectedRevision: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.date && !isRealDate(v.date)) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "That date doesn't exist." });
    }
    if (v.type && v.type !== "free_day" && v.title !== undefined && v.title.trim() === "") {
      ctx.addIssue({ code: "custom", path: ["title"], message: "Please give it a name." });
    }
    if (v.type === "free_day" && (v.startTime || v.endTime)) {
      ctx.addIssue({
        code: "custom",
        path: ["startTime"],
        message: "A free day doesn't have times.",
      });
    }
    if (v.startTime && v.endTime && v.endTime <= v.startTime) {
      ctx.addIssue({
        code: "custom",
        path: ["endTime"],
        message: "The end time has to be after the start time.",
      });
    }
  });

export type PatchSegmentInput = z.infer<typeof patchSegmentSchema>;

export function parsePatchSegment(body: unknown): PatchSegmentInput {
  const parsed = patchSegmentSchema.safeParse(body);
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

function segmentPayload(segment: SegmentRow, date: string) {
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

function loadSegmentInItinerary(tx: Tx, itineraryId: number, segmentId: number) {
  const itinerary = tx
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .get();
  if (!itinerary || itinerary.deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "This trip could not be found.");
  }
  const segment = tx
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, segmentId))
    .get();
  if (!segment) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  const day = tx
    .select()
    .from(itineraryDays)
    .where(eq(itineraryDays.id, segment.dayId))
    .get();
  const section = day
    ? tx
        .select()
        .from(itinerarySections)
        .where(eq(itinerarySections.id, day.sectionId))
        .get()
    : null;
  if (!day || !section || section.itineraryId !== itineraryId) {
    throw new MobileApiError(404, "segment_not_found", "That item could not be found.");
  }
  return { segment, day };
}

/**
 * Suggestion-memory bookkeeping for the /api/m segment writes
 * (2026-11-30): the route handlers read the pre-save values here
 * (outside the write transaction), then call recordSegmentSave
 * after the transaction commits. Only title/location — the
 * allowlisted fields — ever leave this module.
 */
export function readSegmentRecordValues(
  segmentId: number
): { title: string; location: string | null } | null {
  const row = db
    .select({ title: itinerarySegments.title, location: itinerarySegments.location })
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, segmentId))
    .get();
  return row ?? null;
}

export function effectiveSegmentRecordValues(
  oldV: { title: string; location: string | null },
  input: PatchSegmentInput
): { title: string; location: string | null } {
  return {
    title:
      input.title !== undefined ? input.title.trim() || oldV.title : oldV.title,
    location:
      input.location !== undefined
        ? input.location?.trim()
          ? input.location.trim()
          : null
        : oldV.location,
  };
}

/**
 * Partial edit. Only fields present in the body are written, so
 * desktop-only fields the phone sheet doesn't show (flight details,
 * confirmation numbers, legs) are never clobbered. A date in the
 * body moves the item to that day (find-or-create, appended last).
 */
export function updateSegmentComposite(
  tx: Tx,
  itineraryId: number,
  segmentId: number,
  input: PatchSegmentInput,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const { segment, day } = loadSegmentInItinerary(tx, itineraryId, segmentId);

  if (input.expectedRevision !== undefined) {
    const current = readRevision(tx, itineraryId);
    if (input.expectedRevision !== current) {
      throw new MobileApiError(
        409,
        "stale_edit",
        "This trip changed elsewhere. Reopen the item to see the latest."
      );
    }
  }

  const patch: Partial<SegmentRow> = {};
  if (input.type !== undefined) patch.type = input.type;
  if (input.title !== undefined) patch.title = input.title.trim() || segment.title;
  if (input.startTime !== undefined) patch.startTime = input.startTime ?? null;
  if (input.endTime !== undefined) patch.endTime = input.endTime ?? null;
  if (input.location !== undefined) patch.location = input.location?.trim() ? input.location.trim() : null;
  if (input.description !== undefined) {
    patch.instructions = input.description?.trim() ? input.description.trim() : null;
  }
  if (input.imagePath !== undefined) patch.imagePath = input.imagePath ?? null;
  if (input.imageAlt !== undefined) patch.imageAlt = input.imageAlt ?? null;
  if (patch.type === "free_day") {
    patch.startTime = null;
    patch.endTime = null;
  }

  let targetDay = day;
  if (input.date && input.date !== day.date) {
    const { day: moved } = findOrCreateDay(tx, itineraryId, input.date);
    const maxRow = tx
      .select({ max: sql<number>`COALESCE(MAX(position), 0)` })
      .from(itinerarySegments)
      .where(eq(itinerarySegments.dayId, moved.id))
      .get();
    patch.dayId = moved.id;
    patch.position = (maxRow?.max ?? 0) + 1000;
    patch.manualPosition = null;
    targetDay = moved;
  }

  if (Object.keys(patch).length > 0) {
    guardPhotoPathTx(tx, patch.imagePath, segment.imagePath);
    tx.update(itinerarySegments).set(patch).where(eq(itinerarySegments.id, segmentId)).run();
    // Diff-only activity row (Risky fix #47): effective patch
    // values vs the pre-save row; ordering fields ride along on
    // a day move but aren't user-visible edits themselves.
    const changed = Object.keys(patch).filter(
      (key) =>
        key !== "position" &&
        key !== "manualPosition" &&
        (patch as Record<string, unknown>)[key] !==
          (segment as unknown as Record<string, unknown>)[key]
    );
    if (changed.length > 0) {
      logTxActivity(tx, actor, "update", "itinerary_segment", segmentId, {
        changes: changed,
      });
    }
  }

  const updated = tx
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, segmentId))
    .get()!;
  backfillSegmentCaptionTx(tx, updated.imagePath, updated.type, updated.title);
  const daySegments = tx
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.dayId, targetDay.id))
    .all();

  return {
    status: 200,
    payload: {
      segment: segmentPayload(updated, targetDay.date),
      day: { id: targetDay.id, date: targetDay.date, orderMode: targetDay.orderMode },
      dayOrder: sortSegments(daySegments, targetDay.orderMode).map((s) => s.id),
      itineraryRevision: readRevision(tx, itineraryId),
    },
  };
}
