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

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { activityLog, media } from "@/drizzle/schema";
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

function cleanAltText(value: string | null): string | null {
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
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });
export type PatchMediaInput = z.infer<typeof patchMediaSchema>;

export function parsePatchMedia(body: unknown): PatchMediaInput {
  return parseStrict(patchMediaSchema, body);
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
}

export function mediaDetailPayload(row: MediaRow): MobileMediaDetail {
  return {
    id: row.id,
    path: row.filePath,
    thumbPath: libraryThumbPath(row.filePath),
    previewPath: photoVariantPath(row.filePath),
    // Same derivation as the picker payload: alt reaches client
    // views, so fill from label, then file name, when unset.
    alt: row.altText || row.caption || row.fileName || null,
    label: row.caption,
    category: normalizePhotoCategory(row.category),
    hidden: row.deletedAt != null,
    uploadedAt: row.uploadedAt,
    fileName: row.fileName,
  };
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
  return mediaDetailPayload(loadPhotoTx(tx, id));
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

  if (changes.length > 0) {
    tx.update(media).set(updates).where(eq(media.id, id)).run();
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
  return { status: 200, payload: { media: mediaDetailPayload(updated) } };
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
  return { media: mediaDetailPayload(row), usage: { count: refs.length, refs } };
}
