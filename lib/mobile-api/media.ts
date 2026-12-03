// Mobile Photos surface (/api/m/media/[id], 2026-11-30).
//
// Phone management for the saved-photo library: relabel,
// recategorize, hide / put back. Scope is itinerary-photos rows
// ONLY (the picker library) — wall/library/portal-document files
// have no media rows and are managed on their own surfaces.
//
// Hide = soft-delete the media row. The file is never unlinked
// and live references keep rendering (the uploads route
// authorizes by reference, never by media row). Field-level
// PATCH, last-write-wins (single-user library, no 409 — same
// call as the content library).

import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { activityLog, folders, media, mediaTags } from "@/drizzle/schema";
import { normaliseTagName } from "@/lib/content";
import { MobileApiError } from "./index";
import { parseStrict } from "./portals";
import {
  findMediaReferences,
  libraryThumbPath,
  type MediaReference,
} from "@/lib/media";
import {
  PHOTO_CATEGORY_SLUGS,
  PHOTO_FOLDER,
  normalizePhotoCategory,
  photoVariantPath,
  type PhotoCategory,
} from "@/lib/itinerary-photos-shared";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type MediaRow = typeof media.$inferSelect;

const GENERIC = "Something went wrong. Please try again.";
export const MAX_CAPTION_POINTS = 120;
export const MAX_ALT_POINTS = 200;
export const MAX_TAGS_PER_PHOTO = 10;
export const MAX_TAG_LENGTH = 30;

/**
 * Normalize + validate a whole hashtag array for one photo.
 * Reuses normaliseTagName (lib/content) — the post-tag
 * normalizer — so photos and posts share one tag vocabulary:
 * trim, lowercase, one leading # stripped, spaces → hyphens,
 * [a-z0-9-] only. Input the normalizer would have to silently
 * strip (emoji, inner #, accents, punctuation) is REJECTED with
 * a 400 field error instead of being mangled; duplicates after
 * normalization are deduped silently. ≤10 tags per photo,
 * ≤30 chars per tag (post-normalize).
 */
export function normalisePhotoTags(raw: string[]): string[] {
  const fields: Record<string, string> = {};
  const out: string[] = [];
  const seen = new Set<string>();
  raw.forEach((value, i) => {
    const body = value.trim().replace(/^#/, "");
    if (body === "") {
      fields[`tags[${i}]`] = "That hashtag is empty.";
      return;
    }
    if (/[^A-Za-z0-9 -]/.test(body)) {
      fields[`tags[${i}]`] =
        "Hashtags can only use letters, numbers, spaces and hyphens.";
      return;
    }
    const slug = normaliseTagName(value);
    if (slug === "") {
      fields[`tags[${i}]`] = "That hashtag is empty.";
      return;
    }
    if (slug.length > MAX_TAG_LENGTH) {
      fields[`tags[${i}]`] =
        "That hashtag is too long. Keep it under 30 characters.";
      return;
    }
    if (!seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  });
  if (Object.keys(fields).length > 0) {
    throw new MobileApiError(
      400,
      "validation_failed",
      Object.values(fields)[0],
      fields
    );
  }
  if (out.length > MAX_TAGS_PER_PHOTO) {
    throw new MobileApiError(
      400,
      "validation_failed",
      "A photo can have up to 10 hashtags.",
      { tags: "A photo can have up to 10 hashtags." }
    );
  }
  return out;
}

function nowIso(): string {
  return new Date().toISOString();
}

function codePointLength(s: string): number {
  return Array.from(s).length;
}

/**
 * Clean a user-typed photo label: NFC, control chars stripped
 * (line separators become spaces), whitespace collapsed, trimmed.
 * Empty → null (the picker falls back to the file name).
 */
export function cleanCaption(value: string | null): string | null {
  if (value === null) return null;
  const cleaned = value
    .normalize("NFC")
    .replace(/[\u2028\u2029]/g, " ")
    // eslint-disable-next-line no-control-regex -- stripping controls is the point
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned === "" ? null : cleaned;
}

/** Exported for the desktop media PATCH (parity pass, 2026-12-01). */
export function cleanAltText(value: string | null): string | null {
  if (value === null) return null;
  const cleaned = value
    .normalize("NFC")
    .replace(/[\u2028\u2029]/g, " ")
    // eslint-disable-next-line no-control-regex -- stripping controls is the point
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned === "" ? null : cleaned;
}

const captionSchema = z
  .union([z.string(), z.null()])
  .transform(cleanCaption)
  .refine((v) => v === null || codePointLength(v) <= MAX_CAPTION_POINTS, {
    message: "That label is too long. Keep it short.",
  });

const altTextSchema = z
  .union([z.string(), z.null()])
  .transform(cleanAltText)
  .refine((v) => v === null || codePointLength(v) <= MAX_ALT_POINTS, {
    message: "That description is too long.",
  });

const categorySchema = z.enum(
  PHOTO_CATEGORY_SLUGS as unknown as [PhotoCategory, ...PhotoCategory[]],
  { message: "Pick one of the photo groups." }
);

const patchMediaSchema = z
  .object({
    caption: captionSchema.optional(),
    category: categorySchema.optional(),
    altText: altTextSchema.optional(),
    hidden: z.boolean().optional(),
    // Folder filing (parity fix slice F): move the photo into a
    // folder, or null to unfile it. Existence is checked in the
    // composite (inside the transaction) — a deleted/unknown
    // folder is a 400, never a silent unfile.
    folderId: z
      .union([z.number().int().positive(), z.null()])
      .optional(),
    // Whole-array hashtag replace; normalized + validated in
    // parsePatchMedia (per-index field errors need custom keys).
    tags: z.array(z.string()).max(50).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });
export type PatchMediaInput = z.infer<typeof patchMediaSchema>;

export function parsePatchMedia(body: unknown): PatchMediaInput {
  const input = parseStrict(patchMediaSchema, body);
  if (input.tags !== undefined) {
    // Normalized before the idempotency hash, so "#Japan" and
    // "japan" replay as the same request.
    input.tags = normalisePhotoTags(input.tags);
  }
  return input;
}

export interface MobileMediaDetail {
  id: number;
  path: string;
  thumbPath: string;
  previewPath: string;
  alt: string | null;
  label: string | null;
  category: PhotoCategory;
  hidden: boolean;
  uploadedAt: string | null;
  fileName: string | null;
  /** Hashtags as bare slugs (display adds #). Additive. */
  tags: string[];
  /** Folder filing (parity fix slice F). folderName is the full
   *  path label ("Japan › Tokyo"); null folderId = unfiled. */
  folderId: number | null;
  folderName: string | null;
}

export function mediaDetailPayload(
  row: MediaRow,
  tags: string[] = [],
  folderName: string | null = null
): MobileMediaDetail {
  return {
    id: row.id,
    path: row.filePath,
    thumbPath: libraryThumbPath(row.filePath),
    previewPath: photoVariantPath(row.filePath),
    // Same rule as the picker payload (pass4-uploads R6): alt is
    // explicit-only. The label and file name stay admin-side; no
    // explicit alt -> null (decorative).
    alt: row.altText || null,
    label: row.caption,
    category: normalizePhotoCategory(row.category),
    hidden: row.deletedAt != null,
    uploadedAt: row.uploadedAt,
    fileName: row.fileName,
    tags: [...tags].sort(),
    folderId: row.folderId,
    folderName,
  };
}

/**
 * Full path label ("Japan › Tokyo") for a folder id, walking
 * parents inside the caller's transaction. Deleted/missing
 * ancestors end the walk (the live prefix still reads sensibly);
 * a deleted folder itself reads as no folder.
 */
function loadFolderPathTx(tx: Tx, folderId: number | null): string | null {
  if (folderId === null) return null;
  const names: string[] = [];
  let current: number | null = folderId;
  let guard = 0;
  while (current !== null && guard < 20) {
    const row = tx
      .select()
      .from(folders)
      .where(and(eq(folders.id, current), isNull(folders.deletedAt)))
      .get();
    if (!row) break;
    names.unshift(row.name);
    current = row.parentId;
    guard++;
  }
  return names.length > 0 ? names.join(" › ") : null;
}

/** Async twin of loadFolderPathTx for read-only paths. */
async function loadFolderPath(folderId: number | null): Promise<string | null> {
  if (folderId === null) return null;
  const names: string[] = [];
  let current: number | null = folderId;
  let guard = 0;
  while (current !== null && guard < 20) {
    const row = await db
      .select()
      .from(folders)
      .where(and(eq(folders.id, current), isNull(folders.deletedAt)))
      .get();
    if (!row) break;
    names.unshift(row.name);
    current = row.parentId;
    guard++;
  }
  return names.length > 0 ? names.join(" › ") : null;
}

function loadPhotoTagsTx(tx: Tx, id: number): string[] {
  return tx
    .select({ tag: mediaTags.tag })
    .from(mediaTags)
    .where(eq(mediaTags.mediaId, id))
    .orderBy(asc(mediaTags.tag))
    .all()
    .map((r) => r.tag);
}

async function loadPhotoTags(id: number): Promise<string[]> {
  const rows = await db
    .select({ tag: mediaTags.tag })
    .from(mediaTags)
    .where(eq(mediaTags.mediaId, id))
    .orderBy(asc(mediaTags.tag));
  return rows.map((r) => r.tag);
}

/**
 * Scope guard: only itinerary-photos rows are manageable here.
 * Anything else (logo/brand, general, missing) is a 404 — the
 * phone surface must never become a back door to other folders.
 * Hidden rows stay loadable (restore + hidden-row edits).
 */
function loadPhotoTx(tx: Tx, id: number): MediaRow {
  const row = tx
    .select()
    .from(media)
    .where(and(eq(media.id, id), eq(media.folder, PHOTO_FOLDER)))
    .get();
  if (!row) {
    throw new MobileApiError(404, "media_not_found", "That photo is gone.");
  }
  return row;
}

export function getMediaDetailTx(tx: Tx, id: number): MobileMediaDetail {
  const row = loadPhotoTx(tx, id);
  return mediaDetailPayload(
    row,
    loadPhotoTagsTx(tx, id),
    loadFolderPathTx(tx, row.folderId)
  );
}

export function patchMediaComposite(
  tx: Tx,
  id: number,
  input: PatchMediaInput,
  userId: number
): { status: number; payload: unknown } {
  const row = loadPhotoTx(tx, id);
  const updates: Partial<typeof media.$inferInsert> = {};
  const changes: { field: string; from: unknown; to: unknown }[] = [];
  let actionType = "update";

  if (input.caption !== undefined && input.caption !== row.caption) {
    updates.caption = input.caption;
    changes.push({ field: "caption", from: row.caption, to: input.caption });
  }
  if (input.altText !== undefined && input.altText !== row.altText) {
    updates.altText = input.altText;
    changes.push({ field: "altText", from: row.altText, to: input.altText });
  }
  // Write the slug as sent (including explicit "other") so NULL
  // legacy rows become explicit on first edit.
  if (input.category !== undefined && input.category !== row.category) {
    updates.category = input.category;
    changes.push({ field: "category", from: row.category, to: input.category });
  }
  // Folder filing (parity fix slice F): the folder must be live —
  // a deleted/unknown id is a 400, never a silent unfile. null
  // unfiles the photo (it stays in the library).
  if (input.folderId !== undefined && input.folderId !== row.folderId) {
    if (input.folderId !== null) {
      const folder = tx
        .select()
        .from(folders)
        .where(and(eq(folders.id, input.folderId), isNull(folders.deletedAt)))
        .get();
      if (!folder) {
        throw new MobileApiError(
          400,
          "folder_not_found",
          "That folder is gone. Pick another one.",
          { folderId: "That folder is gone. Pick another one." }
        );
      }
    }
    updates.folderId = input.folderId;
    changes.push({ field: "folderId", from: row.folderId, to: input.folderId });
  }
  if (input.hidden !== undefined) {
    const isHidden = row.deletedAt != null;
    if (input.hidden && !isHidden) {
      updates.deletedAt = nowIso();
      actionType = "hide";
      changes.push({ field: "hidden", from: false, to: true });
    } else if (!input.hidden && isHidden) {
      updates.deletedAt = null;
      actionType = "restore";
      changes.push({ field: "hidden", from: true, to: false });
    }
  }

  // Whole-array hashtag replace (tags arrive normalized from
  // parsePatchMedia). Same scope guard as every other field:
  // loadPhotoTx already 404'd non-itinerary-photos rows.
  let nextTags: string[] | null = null;
  if (input.tags !== undefined) {
    const current = loadPhotoTagsTx(tx, id);
    const next = [...input.tags].sort();
    if (JSON.stringify(current) !== JSON.stringify(next)) {
      nextTags = next;
      changes.push({ field: "tags", from: current, to: next });
    }
  }

  if (changes.length > 0) {
    if (Object.keys(updates).length > 0) {
      tx.update(media).set(updates).where(eq(media.id, id)).run();
    }
    if (nextTags !== null) {
      tx.delete(mediaTags).where(eq(mediaTags.mediaId, id)).run();
      for (const tag of nextTags) {
        tx.insert(mediaTags)
          .values({ mediaId: id, tag, createdAt: nowIso() })
          .run();
      }
    }
    tx.insert(activityLog)
      .values({
        userId,
        actionType,
        entityType: "media",
        entityId: id,
        details: JSON.stringify({ via: "m", changes }),
      })
      .run();
  }

  const updated = tx.select().from(media).where(eq(media.id, id)).get()!;
  return {
    status: 200,
    payload: {
      media: mediaDetailPayload(
        updated,
        loadPhotoTagsTx(tx, id),
        loadFolderPathTx(tx, updated.folderId)
      ),
    },
  };
}

export { GENERIC as MEDIA_GENERIC };

export interface MobileMediaUsage {
  count: number;
  refs: MediaReference[];
}

/**
 * Detail + usage for the Photos sheet (v1.1). Read-only, so no
 * transaction: scope-guard the row, then run the full reference
 * graph. Usage counts every live reference (segments, stays,
 * posts, portal covers, …) — it answers "what still shows this
 * photo if I hide it?"
 */
export async function getMediaWithUsage(
  id: number
): Promise<{ media: MobileMediaDetail; usage: MobileMediaUsage }> {
  const row = await db
    .select()
    .from(media)
    .where(and(eq(media.id, id), eq(media.folder, PHOTO_FOLDER)))
    .get();
  if (!row) {
    throw new MobileApiError(404, "media_not_found", "That photo is gone.");
  }
  const refs = await findMediaReferences(row.filePath);
  const tags = await loadPhotoTags(id);
  return {
    media: mediaDetailPayload(row, tags, await loadFolderPath(row.folderId)),
    usage: { count: refs.length, refs },
  };
}

export interface PhotoTagCount {
  tag: string;
  count: number;
}

/**
 * Every hashtag on a visible (not hidden) library photo, with
 * how many photos carry it, most-used first. Hidden photos are
 * excluded so counts and suggestions never point at photos the
 * pickers can't show. Tags themselves survive hide/put-back.
 */
export async function listPhotoTagCounts(): Promise<PhotoTagCount[]> {
  const rows = await db
    .select({ tag: mediaTags.tag, count: sql<number>`count(*)` })
    .from(mediaTags)
    .innerJoin(media, eq(media.id, mediaTags.mediaId))
    .where(and(eq(media.folder, PHOTO_FOLDER), isNull(media.deletedAt)))
    .groupBy(mediaTags.tag)
    .orderBy(desc(sql`count(*)`), asc(mediaTags.tag));
  return rows.map((r) => ({ tag: r.tag, count: Number(r.count) }));
}
