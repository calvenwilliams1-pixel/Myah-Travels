// Mobile portal surfaces (/api/m/portals, 2026-11-30).
//
// Same write discipline as the post composites: routes wrap these in
// withIdempotency (one synchronous transaction, response stored for
// replay — the idempotency store is the idempotency_keys table, so
// replay protection survives a PC restart mid-outbox).
//
// Rules that live here:
//  - Portal PATCH is a STRICT allowlist (name/dates/hero/keepUntil).
//    slug, isPromo and isActive are unreachable from the phone API —
//    unknown keys are rejected 400, never silently kept. (keepUntil
//    joined the allowlist in parity fix slice C; archive/restore/
//    delete are their own POST composites below, not PATCH fields.)
//  - Slug is generated once at create (same algorithm as
//    lib/portal.createPortal) and never regenerated on rename.
//  - Nested routes verify entry.portalId === params.id (the desktop
//    /api/notepad/[id] shape would be an IDOR if copied).
//  - Writes to archived/deleted portals are refused 409.
//  - Notepad person-link resolution stays in lib/notepad
//    (resolveTagPersonLinks); routes resolve links (async read)
//    before entering the sync transaction and pass the JSON in.
//  - Notes are admin-only. Nothing here is reachable from client
//    portal routes (see portals.test.ts).

import { and, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  contentLibrary,
  itineraries,
  mobileUndoTombstones,
  notepadEntries,
  portalItems,
  portals,
} from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { TOMBSTONE_TTL_DAYS } from "./index";
import {
  archivePortal,
  getDeletedPortals,
  getPortalById,
  getPortalDocuments,
  getPortalMembers,
  getPortals,
  restorePortal,
  softDeletePortal,
  unarchivePortal,
} from "@/lib/portal";
import {
  getDistinctNotepadTags,
  getNotepadEntries,
} from "@/lib/notepad";
import { resolveTagPersonLinks } from "@/lib/notepad/resolve-tag-person-links";
import { getPortalItems, getPortalItemsWithContent } from "@/lib/portal-items";
import {
  canBeFull,
  defaultDisplayModeForType,
  resolveDisplayMode,
  type DisplayMode,
} from "@/lib/portal-items/display-mode";
import { purgeExpiredPortalItemTombstones } from "./wall-upload";
import { getLibraryItems } from "@/lib/content-library";
import { getPortalActivitySummary } from "@/lib/tracking";
import { computePurgeDate } from "@/lib/jobs/portal-purge";
import {
  VIEW_SOURCE_TYPE,
  viewStateFromRows,
} from "@/lib/portal-items/itinerary-views";
import { PhotoPathSchema } from "@/lib/itinerary-photos-shared";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PortalRow = typeof portals.$inferSelect;
type NotepadRow = typeof notepadEntries.$inferSelect;
type PortalItemRow = typeof portalItems.$inferSelect;

const GENERIC = "Something went wrong. Please try again.";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

import { HERO_PRESETS } from "@/lib/portal/hero-presets";

function nowIso(): string {
  return new Date().toISOString();
}

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

const dateString = z
  .string()
  .regex(DATE_RE, "Pick a date.")
  .refine(isRealDate, "That date doesn't exist.");

export function parseStrict<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const unknown = parsed.error.issues.find(
      (i) => i.code === "unrecognized_keys"
    );
    if (unknown) {
      // A phone PATCH carrying slug/isPromo/isActive is a bug or an
      // attack — reject loudly (400) instead of ignoring the field.
      throw new MobileApiError(400, "unknown_field", GENERIC);
    }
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

// ---------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------

export interface MobilePortalSummary {
  id: number;
  name: string;
  slug: string;
  isPromo: boolean;
  departureDate: string | null;
  returnDate: string | null;
  heroImage: string | null;
  memberCount: number;
  noteCount: number;
  lastActivityAt: string | null;
}

export interface MobilePortalDetail extends MobilePortalSummary {
  isActive: boolean;
  heroTitle: string | null;
  heroSubtitle: string | null;
  heroPreset: string;
  documentCount: number;
  itemCount: number;
  /** Effective purge date (keepUntil ?? return + 90d), yyyy-mm-dd. */
  purgeDate: string | null;
  /** The keep-until override itself (yyyy-mm-dd) or null = default. */
  keepUntil: string | null;
}

function purgeDateFor(row: PortalRow): string | null {
  if (row.isPromo) return null;
  const d = computePurgeDate({
    returnDate: row.returnDate,
    keepUntil: row.keepUntil ?? null,
  });
  return d ? d.toISOString().slice(0, 10) : null;
}

function summaryPayload(
  row: PortalRow,
  extra: { memberCount: number; noteCount: number; lastActivityAt: string | null }
): MobilePortalSummary {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    isPromo: row.isPromo ?? false,
    departureDate: row.departureDate,
    returnDate: row.returnDate,
    heroImage: row.heroImage,
    memberCount: extra.memberCount,
    noteCount: extra.noteCount,
    lastActivityAt: extra.lastActivityAt,
  };
}

// ---------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------

export async function listPortalsForMobile(): Promise<{
  portals: MobilePortalSummary[];
  /** Archived (isActive=false, not deleted) — shown in their own
   * labelled section on the phone hub, with Restore. */
  archived: MobilePortalSummary[];
  /** Soft-deleted — restorable from the phone, like the desktop. */
  deleted: MobilePortalSummary[];
}> {
  const rows = await getPortals(); // active, not deleted, newest first
  const sorted = [...rows].sort((a, b) => {
    if ((a.isPromo ?? false) !== (b.isPromo ?? false)) return a.isPromo ? -1 : 1;
    const ad = a.departureDate ?? "9999-12-31";
    const bd = b.departureDate ?? "9999-12-31";
    if (ad !== bd) return ad < bd ? -1 : 1;
    return (b.createdAt ?? "") < (a.createdAt ?? "") ? -1 : 1;
  });
  const portalsOut: MobilePortalSummary[] = [];
  for (const row of sorted) {
    const [members, notes, activity] = await Promise.all([
      getPortalMembers(row.id),
      getNotepadEntries(row.id),
      getPortalActivitySummary(row.id),
    ]);
    portalsOut.push(
      summaryPayload(row, {
        memberCount: members.length,
        noteCount: notes.length,
        lastActivityAt: activity.lastActivityAt,
      })
    );
  }
  const summarize = async (list: PortalRow[]) => {
    const out: MobilePortalSummary[] = [];
    for (const row of list) {
      const [members, notes, activity] = await Promise.all([
        getPortalMembers(row.id),
        getNotepadEntries(row.id),
        getPortalActivitySummary(row.id),
      ]);
      out.push(
        summaryPayload(row, {
          memberCount: members.length,
          noteCount: notes.length,
          lastActivityAt: activity.lastActivityAt,
        })
      );
    }
    return out;
  };
  const allLive = await getPortals({ includeArchived: true });
  const archivedRows = allLive.filter((r) => r.isActive === false);
  const deletedRows = await getDeletedPortals();
  return {
    portals: portalsOut,
    archived: await summarize(archivedRows),
    deleted: await summarize(deletedRows),
  };
}

export async function getPortalForMobile(id: number): Promise<MobilePortalDetail> {
  const row = await getPortalById(id);
  if (!row || row.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  const [members, notes, docs, items, activity] = await Promise.all([
    getPortalMembers(row.id),
    getNotepadEntries(row.id),
    getPortalDocuments(row.id),
    getPortalItems(row.id),
    getPortalActivitySummary(row.id),
  ]);
  return {
    ...summaryPayload(row, {
      memberCount: members.length,
      noteCount: notes.length,
      lastActivityAt: activity.lastActivityAt,
    }),
    isActive: row.isActive ?? true,
    heroTitle: row.heroTitle,
    heroSubtitle: row.heroSubtitle,
    heroPreset: row.heroPreset ?? "brand",
    documentCount: docs.length,
    itemCount: items.length,
    purgeDate: purgeDateFor(row),
    keepUntil: row.keepUntil ?? null,
  };
}

// ---------------------------------------------------------------------
// Portal create / patch
// ---------------------------------------------------------------------

export const createPortalSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Give the trip a name first.")
      .max(120, "Keep the name under 120 characters."),
    departureDate: dateString.nullable().optional(),
    returnDate: dateString.nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.departureDate && v.returnDate && v.returnDate < v.departureDate) {
      ctx.addIssue({
        code: "custom",
        path: ["returnDate"],
        message: "The return date has to be after the departure date.",
      });
    }
  });
export type CreatePortalInput = z.infer<typeof createPortalSchema>;

export function parseCreatePortal(body: unknown): CreatePortalInput {
  return parseStrict(createPortalSchema, body);
}

export const patchPortalSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "The name can't be empty.")
      .max(120, "Keep the name under 120 characters.")
      .optional(),
    departureDate: dateString.nullable().optional(),
    returnDate: dateString.nullable().optional(),
    heroTitle: z.string().trim().max(200).nullable().optional(),
    heroSubtitle: z.string().trim().max(300).nullable().optional(),
    heroImage: PhotoPathSchema,
    heroPreset: z.enum(HERO_PRESETS).optional(),
    // Keep-until override (parity fix slice C): null clears back to
    // the default (return date + 90 days).
    keepUntil: dateString.nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.departureDate && v.returnDate && v.returnDate < v.departureDate) {
      ctx.addIssue({
        code: "custom",
        path: ["returnDate"],
        message: "The return date has to be after the departure date.",
      });
    }
  });
export type PatchPortalInput = z.infer<typeof patchPortalSchema>;

export function parsePatchPortal(body: unknown): PatchPortalInput {
  return parseStrict(patchPortalSchema, body);
}

export function loadPortalTx(tx: Tx, id: number): PortalRow {
  const row = tx.select().from(portals).where(eq(portals.id, id)).get();
  if (!row || row.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  return row;
}

export function assertPortalWritable(row: PortalRow): void {
  if (row.isActive === false) {
    throw new MobileApiError(
      409,
      "portal_archived",
      "This portal is archived. Restore it first."
    );
  }
}

/** Same slug algorithm as lib/portal.createPortal, tx-scoped. */
function slugBase(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function uniquePortalSlugTx(tx: Tx, baseSlug: string): string {
  let slug = baseSlug || "portal";
  let counter = 1;
  while (true) {
    const exists = tx
      .select({ id: portals.id })
      .from(portals)
      .where(eq(portals.slug, slug))
      .limit(1)
      .get();
    if (!exists) return slug;
    counter += 1;
    slug = `${baseSlug || "portal"}-${counter}`;
  }
}

export function createPortalComposite(
  tx: Tx,
  input: CreatePortalInput
): { status: number; payload: unknown } {
  const baseSlug = slugBase(input.name);
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = uniquePortalSlugTx(tx, baseSlug);
    try {
      const row = tx
        .insert(portals)
        .values({
          name: input.name,
          slug,
          departureDate: input.departureDate ?? null,
          returnDate: input.returnDate ?? null,
          heroTitle: input.name,
          heroPreset: "brand",
          isActive: true,
          isPromo: false,
        })
        .returning()
        .get();
      return {
        status: 201,
        payload: {
          portal: summaryPayload(row, {
            memberCount: 0,
            noteCount: 0,
            lastActivityAt: null,
          }),
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("UNIQUE constraint failed") || attempt === 4) throw err;
    }
  }
  throw new MobileApiError(500, "server_error", GENERIC);
}

export function patchPortalComposite(
  tx: Tx,
  id: number,
  input: PatchPortalInput
): { status: number; payload: unknown } {
  const row = loadPortalTx(tx, id);
  assertPortalWritable(row);

  // Cross-check dates against stored values when only one is sent.
  const nextDeparture =
    input.departureDate !== undefined ? input.departureDate : row.departureDate;
  const nextReturn =
    input.returnDate !== undefined ? input.returnDate : row.returnDate;
  if (nextDeparture && nextReturn && nextReturn < nextDeparture) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "The return date has to be after the departure date.",
      { returnDate: "The return date has to be after the departure date." }
    );
  }

  // Dirty fields only: undefined = keep, null = clear. Slug can
  // never be written here.
  const patch: Partial<PortalRow> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.departureDate !== undefined) patch.departureDate = input.departureDate;
  if (input.returnDate !== undefined) patch.returnDate = input.returnDate;
  if (input.heroTitle !== undefined) {
    patch.heroTitle = input.heroTitle?.trim() ? input.heroTitle.trim() : null;
  }
  if (input.heroSubtitle !== undefined) {
    patch.heroSubtitle = input.heroSubtitle?.trim()
      ? input.heroSubtitle.trim()
      : null;
  }
  if (input.heroImage !== undefined) patch.heroImage = input.heroImage;
  if (input.heroPreset !== undefined) patch.heroPreset = input.heroPreset;
  if (input.keepUntil !== undefined) patch.keepUntil = input.keepUntil;

  if (Object.keys(patch).length > 0) {
    tx.update(portals).set(patch).where(eq(portals.id, id)).run();
  }
  const updated = tx.select().from(portals).where(eq(portals.id, id)).get()!;
  return {
    status: 200,
    payload: {
      portal: {
        ...summaryPayload(updated, {
          memberCount: 0,
          noteCount: 0,
          lastActivityAt: null,
        }),
        isActive: updated.isActive ?? true,
        heroTitle: updated.heroTitle,
        heroSubtitle: updated.heroSubtitle,
        heroPreset: updated.heroPreset ?? "brand",
        purgeDate: purgeDateFor(updated),
        keepUntil: updated.keepUntil ?? null,
      },
    },
  };
}

// ---------------------------------------------------------------------
// Archive / restore / delete (parity fix slice C)
// ---------------------------------------------------------------------

/**
 * Portal lifecycle from the phone, mirroring the desktop exactly:
 * archive = isActive=false (clients see the paused state; sessions
 * are kept so the existing cookie works again after a restore),
 * delete = soft-delete (restorable), restore = back to active.
 * These wrap the async lib functions, so routes use
 * withIdempotencyAsync like the member composites.
 */
export async function archivePortalComposite(
  portalId: number
): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  if (portal.isActive !== false) {
    await archivePortal(portalId);
  }
  return { status: 200, payload: { archived: true, portalId } };
}

export async function restorePortalComposite(
  portalId: number
): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(portalId);
  if (!portal) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  if (portal.deletedAt) {
    await restorePortal(portalId);
  } else if (portal.isActive === false) {
    await unarchivePortal(portalId);
  }
  return { status: 200, payload: { restored: true, portalId } };
}

export async function deletePortalComposite(
  portalId: number
): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  await softDeletePortal(portalId);
  return { status: 200, payload: { deleted: true, portalId } };
}

// ---------------------------------------------------------------------
// Notepad
// ---------------------------------------------------------------------

export interface MobileNotepadEntry {
  id: number;
  content: string;
  tags: string | null;
  personLinks: { tag: string; personId: number | null }[];
  createdAt: string | null;
  /** updatedAt, falling back to createdAt for never-edited rows. */
  updatedAt: string | null;
}

function entryPayload(row: NotepadRow): MobileNotepadEntry {
  let links: { tag: string; personId: number | null }[] = [];
  if (row.personLinks) {
    try {
      const parsed = JSON.parse(row.personLinks);
      if (Array.isArray(parsed)) links = parsed;
    } catch {
      links = [];
    }
  }
  return {
    id: row.id,
    content: row.content,
    tags: row.tags,
    personLinks: links,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt ?? row.createdAt,
  };
}

function escapeLike(q: string): string {
  return q.replace(/[%_\\]/g, (c) => `\\${c}`);
}

export async function listNotepadForMobile(
  portalId: number,
  q?: string | null
): Promise<{
  entries: MobileNotepadEntry[];
  members: { id: number; name: string }[];
  tags: string[];
}> {
  const portal = await getPortalById(portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  const query = q?.trim();
  let rows: NotepadRow[];
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    rows = await db
      .select()
      .from(notepadEntries)
      .where(
        and(
          eq(notepadEntries.portalId, portalId),
          isNull(notepadEntries.deletedAt),
          or(
            sql`${notepadEntries.content} LIKE ${pattern} ESCAPE '\\'`,
            sql`${notepadEntries.tags} LIKE ${pattern} ESCAPE '\\'`
          )
        )
      )
      .orderBy(sql`${notepadEntries.createdAt} DESC`);
  } else {
    rows = await getNotepadEntries(portalId);
  }
  const [members, tags] = await Promise.all([
    getPortalMembers(portalId),
    getDistinctNotepadTags(portalId),
  ]);
  return {
    entries: rows.map(entryPayload),
    members: members.map((m) => ({ id: m.id, name: m.name ?? m.email })),
    tags,
  };
}

/**
 * Resolve tags → personLinks JSON (async read; routes call this
 * before entering the sync idempotency transaction).
 */
export async function preparePersonLinksJson(
  portalId: number,
  tags: string | null | undefined
): Promise<string | null> {
  const tagArray = tags
    ? tags.split(",").map((t) => t.trim()).filter(Boolean)
    : [];
  if (tagArray.length === 0) return null;
  const links = await resolveTagPersonLinks(tagArray, portalId);
  return links.length > 0 ? JSON.stringify(links) : null;
}

export const createNotepadSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, "Write the note first.")
      .max(5000, "That note is too long."),
    tags: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type CreateNotepadInput = z.infer<typeof createNotepadSchema>;

export function parseCreateNotepad(body: unknown): CreateNotepadInput {
  return parseStrict(createNotepadSchema, body);
}

export const patchNotepadSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, "The note can't be empty.")
      .max(5000, "That note is too long.")
      .optional(),
    tags: z.string().trim().max(500).nullable().optional(),
    expectedUpdatedAt: z.string().min(1),
  })
  .strict();
export type PatchNotepadInput = z.infer<typeof patchNotepadSchema>;

export function parsePatchNotepad(body: unknown): PatchNotepadInput {
  return parseStrict(patchNotepadSchema, body);
}

function loadEntryTx(
  tx: Tx,
  portalId: number,
  entryId: number,
  opts?: { includeDeleted?: boolean }
): NotepadRow {
  const row = tx
    .select()
    .from(notepadEntries)
    .where(eq(notepadEntries.id, entryId))
    .get();
  // IDOR guard: an entry from another portal reads as missing.
  if (!row || row.portalId !== portalId) {
    throw new MobileApiError(404, "note_not_found", "That note is gone.");
  }
  if (row.deletedAt && !opts?.includeDeleted) {
    throw new MobileApiError(404, "note_not_found", "That note is gone.");
  }
  return row;
}

export function createNotepadComposite(
  tx: Tx,
  portalId: number,
  input: CreateNotepadInput,
  personLinksJson: string | null
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const now = nowIso();
  const row = tx
    .insert(notepadEntries)
    .values({
      portalId,
      content: input.content,
      tags: input.tags?.trim() ? input.tags.trim() : null,
      personLinks: personLinksJson,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  return { status: 201, payload: { entry: entryPayload(row) } };
}

export function patchNotepadComposite(
  tx: Tx,
  portalId: number,
  entryId: number,
  input: PatchNotepadInput,
  personLinksJson: string | null | undefined
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadEntryTx(tx, portalId, entryId);
  const currentStamp = row.updatedAt ?? row.createdAt;
  if (currentStamp !== input.expectedUpdatedAt) {
    throw new MobileApiError(
      409,
      "stale_edit",
      "This note changed on another device.",
      { currentUpdatedAt: currentStamp ?? "" }
    );
  }
  const patch: Partial<NotepadRow> = { updatedAt: nowIso() };
  if (input.content !== undefined) patch.content = input.content;
  if (input.tags !== undefined) {
    patch.tags = input.tags?.trim() ? input.tags.trim() : null;
    patch.personLinks = personLinksJson ?? null;
  }
  tx.update(notepadEntries).set(patch).where(eq(notepadEntries.id, entryId)).run();
  const updated = tx
    .select()
    .from(notepadEntries)
    .where(eq(notepadEntries.id, entryId))
    .get()!;
  return { status: 200, payload: { entry: entryPayload(updated) } };
}

export function deleteNotepadComposite(
  tx: Tx,
  portalId: number,
  entryId: number
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadEntryTx(tx, portalId, entryId, { includeDeleted: true });
  if (!row.deletedAt) {
    tx.update(notepadEntries)
      .set({ deletedAt: nowIso() })
      .where(eq(notepadEntries.id, entryId))
      .run();
  }
  return { status: 200, payload: { deleted: true, entryId } };
}

export function restoreNotepadComposite(
  tx: Tx,
  portalId: number,
  entryId: number
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadEntryTx(tx, portalId, entryId, { includeDeleted: true });
  if (row.deletedAt) {
    tx.update(notepadEntries)
      .set({ deletedAt: null })
      .where(eq(notepadEntries.id, entryId))
      .run();
  }
  const updated = tx
    .select()
    .from(notepadEntries)
    .where(eq(notepadEntries.id, entryId))
    .get()!;
  return { status: 200, payload: { entry: entryPayload(updated), restored: true } };
}

// ---------------------------------------------------------------------
// Wall items
// ---------------------------------------------------------------------

export interface MobileWallItem {
  id: number;
  sourceType: string;
  contentLibraryId: number | null;
  itineraryId: number | null;
  title: string;
  description: string | null;
  type: string;
  category: string | null;
  filePath: string | null;
  isVisible: boolean;
  position: number;
  isMissing: boolean;
  /** Resolved card/full for the wall (0043) — what travellers see. */
  displayMode: DisplayMode;
  /** Whether "full" may be chosen for this item (images/text only). */
  canBeFull: boolean;
}

export interface MobileLibraryPick {
  id: number;
  title: string;
  description: string | null;
  type: string;
  category: string | null;
  attached: boolean;
}

export interface MobileItineraryViews {
  itineraryId: number;
  title: string;
  /** At a Glance sidebar on/off (attached + visible). */
  glance: boolean;
  /** Day by Day banner on/off (attached + visible). */
  today: boolean;
}

export async function listItemsForMobile(portalId: number): Promise<{
  items: MobileWallItem[];
  library: MobileLibraryPick[];
  /** Toggle state per itinerary attached to this portal. */
  itineraryViews: MobileItineraryViews[];
}> {
  const portal = await getPortalById(portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  // Opportunistic cleanup of expired wall-item undo tombstones
  // (unlinks uploaded files once Undo is no longer possible).
  purgeExpiredPortalItemTombstones().catch(() => {});
  const [withContent, library] = await Promise.all([
    getPortalItemsWithContent(portalId),
    getLibraryItems(),
  ]);
  const attachedIds = new Set(
    withContent
      .filter((i) => i.sourceType === "library" && i.contentLibraryId)
      .map((i) => i.contentLibraryId as number)
  );
  // Toggle state for each itinerary with a full card on this wall.
  const itineraryViews: MobileItineraryViews[] = [];
  for (const full of withContent) {
    if (full.sourceType !== "itinerary" || full.itineraryId == null) continue;
    const rows = withContent.filter((i) => i.itineraryId === full.itineraryId);
    const state = viewStateFromRows(rows as PortalItemRow[]);
    itineraryViews.push({
      itineraryId: full.itineraryId,
      title: full.resolvedTitle,
      glance: state.glance,
      today: state.today,
    });
  }
  return {
    itineraryViews,
    items: withContent.map((i) => ({
      id: i.id,
      sourceType: i.sourceType,
      contentLibraryId: i.contentLibraryId,
      itineraryId: i.itineraryId,
      title: i.resolvedTitle,
      description: i.resolvedDescription,
      type: i.resolvedType,
      category: i.resolvedCategory,
      filePath: i.resolvedFilePath,
      isVisible: i.isVisible ?? true,
      position: i.position ?? 0,
      isMissing: i.isMissing,
      displayMode: resolveDisplayMode({
        sourceType: i.sourceType,
        type: i.resolvedType,
        displayMode: i.displayMode,
      }),
      canBeFull: canBeFull({
        sourceType: i.sourceType,
        type: i.resolvedType,
        displayMode: i.displayMode,
      }),
    })),
    library: library.map((l) => ({
      id: l.id,
      title: l.title,
      description: l.description,
      type: l.type,
      category: l.category,
      attached: attachedIds.has(l.id),
    })),
  };
}

export const attachItemSchema = z
  .object({
    contentLibraryId: z.number().int().positive(),
  })
  .strict();
export type AttachItemInput = z.infer<typeof attachItemSchema>;

export function parseAttachItem(body: unknown): AttachItemInput {
  return parseStrict(attachItemSchema, body);
}

export const patchItemSchema = z
  .object({
    isVisible: z.boolean().optional(),
    // null clears back to the per-type default.
    displayMode: z.enum(["card", "full"]).nullable().optional(),
    // Title/description edits are portal_specific only (enforced in
    // the composite) — library items keep their library wording.
    title: z.string().trim().min(1, "Give it a title.").max(200).optional(),
    description: z.string().max(2000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });
export type PatchItemInput = z.infer<typeof patchItemSchema>;

export function parsePatchItem(body: unknown): PatchItemInput {
  return parseStrict(patchItemSchema, body);
}

export const reorderItemsSchema = z
  .object({
    itemIds: z.array(z.number().int().positive()).max(200),
  })
  .strict();
export type ReorderItemsInput = z.infer<typeof reorderItemsSchema>;

export function parseReorderItems(body: unknown): ReorderItemsInput {
  return parseStrict(reorderItemsSchema, body);
}

function loadItemTx(tx: Tx, portalId: number, itemId: number): PortalItemRow {
  const row = tx
    .select()
    .from(portalItems)
    .where(eq(portalItems.id, itemId))
    .get();
  // IDOR guard: an item from another portal reads as missing.
  if (!row || row.portalId !== portalId) {
    throw new MobileApiError(404, "item_not_found", "That wall item is gone.");
  }
  return row;
}

function itemTitleTx(tx: Tx, row: PortalItemRow): string {
  if (row.sourceType === "library" && row.contentLibraryId) {
    const lib = tx
      .select({ title: contentLibrary.title })
      .from(contentLibrary)
      .where(eq(contentLibrary.id, row.contentLibraryId))
      .get();
    return lib?.title ?? "Wall item";
  }
  return row.title ?? "Wall item";
}

export function attachItemComposite(
  tx: Tx,
  portalId: number,
  input: AttachItemInput
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const lib = tx
    .select()
    .from(contentLibrary)
    .where(eq(contentLibrary.id, input.contentLibraryId))
    .get();
  if (!lib || lib.deletedAt) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "That item is no longer in the library."
    );
  }
  const existing = tx
    .select()
    .from(portalItems)
    .where(eq(portalItems.portalId, portalId))
    .all();
  const dupe = existing.find(
    (i) => i.sourceType === "library" && i.contentLibraryId === lib.id
  );
  if (dupe) {
    return {
      status: 200,
      payload: { itemId: dupe.id, alreadyAttached: true },
    };
  }
  const nextPosition =
    existing.length > 0
      ? Math.max(...existing.map((i) => i.position ?? 0)) + 1
      : 0;
  const row = tx
    .insert(portalItems)
    .values({
      portalId,
      sourceType: "library",
      contentLibraryId: lib.id,
      position: nextPosition,
      // New attachments carry an explicit display mode (per-type
      // default); only pre-0043 rows keep NULL.
      displayMode: defaultDisplayModeForType(lib.type),
    })
    .returning()
    .get();
  return { status: 201, payload: { itemId: row.id, alreadyAttached: false } };
}

/** The item's resolved type inside a transaction (library rows
 * carry their type on the library item, not the attachment). */
function itemTypeTx(tx: Tx, row: PortalItemRow): string {
  if (row.sourceType === "library" && row.contentLibraryId) {
    const lib = tx
      .select({ type: contentLibrary.type })
      .from(contentLibrary)
      .where(eq(contentLibrary.id, row.contentLibraryId))
      .get();
    return lib?.type ?? "text";
  }
  if (row.sourceType === "portal_specific") return row.type ?? "text";
  return "itinerary";
}

export function patchItemComposite(
  tx: Tx,
  portalId: number,
  itemId: number,
  input: PatchItemInput
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadItemTx(tx, portalId, itemId);
  const type = itemTypeTx(tx, row);

  if (
    input.displayMode === "full" &&
    !canBeFull({ sourceType: row.sourceType, type, displayMode: row.displayMode })
  ) {
    throw new MobileApiError(
      400,
      "invalid_display_mode",
      "That kind of item always shows as a card."
    );
  }
  if (
    (input.title !== undefined || input.description !== undefined) &&
    row.sourceType !== "portal_specific"
  ) {
    throw new MobileApiError(
      400,
      "invalid_field",
      "Only items added to this trip can be renamed here."
    );
  }

  const patch: Partial<PortalItemRow> = {};
  if (input.isVisible !== undefined) patch.isVisible = input.isVisible;
  if (input.displayMode !== undefined) patch.displayMode = input.displayMode;
  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) {
    patch.description = input.description?.trim() ? input.description.trim() : null;
  }
  tx.update(portalItems).set(patch).where(eq(portalItems.id, itemId)).run();
  const updated = tx
    .select()
    .from(portalItems)
    .where(eq(portalItems.id, itemId))
    .get()!;
  return {
    status: 200,
    payload: {
      itemId,
      isVisible: updated.isVisible,
      displayMode: resolveDisplayMode({
        sourceType: updated.sourceType,
        type,
        displayMode: updated.displayMode,
      }),
    },
  };
}

export function deleteItemComposite(
  tx: Tx,
  portalId: number,
  itemId: number
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const row = loadItemTx(tx, portalId, itemId);
  // Snapshot for Undo (same tombstone pattern as segments/documents).
  const tombstone = tx
    .insert(mobileUndoTombstones)
    .values({
      kind: "portal_item",
      portalId,
      label: itemTitleTx(tx, row),
      payloadJson: JSON.stringify({ item: row }),
      expiresAt: new Date(
        Date.now() + TOMBSTONE_TTL_DAYS * 24 * 3600 * 1000
      ).toISOString(),
    })
    .returning()
    .get();
  tx.delete(portalItems).where(eq(portalItems.id, itemId)).run();
  return {
    status: 200,
    payload: { deleted: true, itemId, tombstoneId: tombstone.id },
  };
}

export function reorderItemsComposite(
  tx: Tx,
  portalId: number,
  input: ReorderItemsInput
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const current = tx
    .select({ id: portalItems.id })
    .from(portalItems)
    .where(eq(portalItems.portalId, portalId))
    .all()
    .map((r) => r.id);
  const submitted = input.itemIds;
  const currentSet = new Set(current);
  const submittedSet = new Set(submitted);
  const sameSet =
    submitted.length === current.length &&
    submittedSet.size === submitted.length &&
    submitted.every((id) => currentSet.has(id));
  if (!sameSet) {
    throw new MobileApiError(
      409,
      "order_changed",
      "The wall changed elsewhere. Reopen it to see the latest."
    );
  }
  for (let i = 0; i < submitted.length; i++) {
    tx.update(portalItems)
      .set({ position: i })
      .where(
        and(eq(portalItems.id, submitted[i]), eq(portalItems.portalId, portalId))
      )
      .run();
  }
  return { status: 200, payload: { itemIds: submitted } };
}

// ---------------------------------------------------------------------
// Itinerary views (At a Glance / Day by Day toggles, slice C)
// ---------------------------------------------------------------------

export const itineraryViewSchema = z
  .object({
    itineraryId: z.number().int().positive(),
    viewType: z.enum(["glance", "today"]),
    on: z.boolean(),
  })
  .strict();
export type ItineraryViewInput = z.infer<typeof itineraryViewSchema>;

export function parseItineraryView(body: unknown): ItineraryViewInput {
  return parseStrict(itineraryViewSchema, body);
}

/**
 * Flip one derived itinerary view on/off inside the idempotency
 * transaction. On = attach-or-unhide; off = hide (row kept, like the
 * wall's own hide). The itinerary must belong to this portal.
 */
export function setItineraryViewComposite(
  tx: Tx,
  portalId: number,
  input: ItineraryViewInput
): { status: number; payload: unknown } {
  const portal = loadPortalTx(tx, portalId);
  assertPortalWritable(portal);
  const itin = tx
    .select()
    .from(itineraries)
    .where(eq(itineraries.id, input.itineraryId))
    .get();
  if (!itin || itin.portalId !== portalId || itin.deletedAt) {
    throw new MobileApiError(404, "itinerary_not_found", "That itinerary is gone.");
  }
  const sourceType = VIEW_SOURCE_TYPE[input.viewType];
  // Every matching row flips together (pass1-itinerary R5):
  // duplicate rows from the old concurrent-ensure race used to
  // survive a toggle-off because only the first row found was
  // hidden. This composite already runs inside the idempotency
  // transaction, so check-and-insert cannot race; migration
  // 0049's unique index is the storage-layer backstop.
  const match = and(
    eq(portalItems.portalId, portalId),
    eq(portalItems.itineraryId, input.itineraryId),
    eq(portalItems.sourceType, sourceType)
  );
  const existing = tx.select().from(portalItems).where(match).all();
  let itemId: number | null =
    existing.length > 0 ? Math.min(...existing.map((r) => r.id)) : null;
  if (input.on) {
    if (existing.length > 0) {
      tx.update(portalItems).set({ isVisible: true }).where(match).run();
    } else {
      const all = tx
        .select()
        .from(portalItems)
        .where(eq(portalItems.portalId, portalId))
        .all();
      const nextPosition =
        all.length > 0 ? Math.max(...all.map((i) => i.position ?? 0)) + 1 : 0;
      const row = tx
        .insert(portalItems)
        .values({
          portalId,
          sourceType,
          itineraryId: input.itineraryId,
          position: nextPosition,
        })
        .returning()
        .get();
      itemId = row.id;
    }
  } else if (existing.length > 0) {
    tx.update(portalItems).set({ isVisible: false }).where(match).run();
  }
  return {
    status: 200,
    payload: {
      itineraryId: input.itineraryId,
      viewType: input.viewType,
      on: input.on,
      itemId,
    },
  };
}
