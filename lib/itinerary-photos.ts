import fs from "fs";
import path from "path";
import { randomBytes } from "crypto";
import sharp from "sharp";
import { fileTypeFromBuffer } from "file-type";
import { addMediaRecord } from "@/lib/media";
import {
  MAX_INPUT_PIXELS,
  PHOTO_FOLDER,
  categoryForKind,
  cleanPhotoLabel,
  isPhotoCategory,
  isValidPhotoPath,
  kindKeepsLabel,
  photoLargePath,
  photoUrl,
  photoVariantPath,
  type PhotoUrls,
} from "@/lib/itinerary-photos-shared";

/**
 * Server-side processing for segment/stay photos (consensus
 * 2026-11-30). One upload → four WebP variants (2400 hero + 1600 +
 * 1100 + 320 grid thumb) under data/uploads/itinerary-photos/,
 * EXIF orientation
 * baked in then stripped, random immutable filenames, a media row
 * for library reuse/GC. Files are NEVER deleted here — removal only
 * nulls the row, and the photo stays a Photos-library asset. True
 * orphans (no media row, no reference) are reported by
 * scripts/sweep-orphan-uploads.ts (dry-run by default); whether
 * replaced photos should ever leave the library is
 * HELD-FOR-CONSENSUS (fix log #64).
 *
 * Library filing (migration 0041): the caller passes the editor
 * context `kind` (+ current `label` text); the media row gets the
 * mapped category and — for stay/meal/activity kinds only — the
 * label as its caption. Flight/transfer titles can contain client
 * names and are never stored as labels.
 */

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

export class PhotoError extends Error {
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

const ACCEPTED = new Set(["jpg", "jpeg", "png", "webp"]);

export interface ProcessedPhoto {
  /** Media row id (Photos screen opens the detail sheet on it). */
  id: number;
  /** Relative stored path of the 1600px variant. */
  path: string;
  width: number;
  height: number;
  bytes: number;
}

export interface PhotoUploadContext {
  /** Editor context kind (see PHOTO_KINDS); unknown → "other". */
  kind?: unknown;
  /** Current stay name / segment title text, for the auto-label. */
  label?: unknown;
  /**
   * Explicit library category (media build v1.2). When valid it
   * wins over the kind mapping — the Photos screen's "Add photo"
   * has no editor kind, and other callers may file directly.
   * The route validates it; anything invalid falls back to kind.
   */
  category?: unknown;
}

export async function processItineraryPhoto(
  buffer: Buffer,
  originalName: string,
  context?: PhotoUploadContext
): Promise<ProcessedPhoto> {
  if (buffer.length === 0) {
    throw new PhotoError("Pick a photo first.");
  }
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw new PhotoError("That photo is too large. Please choose one under 20 MB.");
  }

  let detected;
  try {
    // Fresh Uint8Array in this realm — file-type's instanceof check
    // rejects cross-realm Buffers (jsdom test env).
    detected = await fileTypeFromBuffer(new Uint8Array(buffer));
  } catch {
    detected = undefined;
  }
  if (!detected || !ACCEPTED.has(detected.ext)) {
    throw new PhotoError(
      "That photo format isn't supported yet. Please choose a JPG or PNG."
    );
  }

  const folderPath = path.join(UPLOADS_DIR, PHOTO_FOLDER);
  fs.mkdirSync(folderPath, { recursive: true });

  const id = randomBytes(12).toString("base64url"); // 16 chars
  const fullName = `${id}.webp`;
  const largeName = `${id}-2400.webp`;
  const smallName = `${id}-1100.webp`;
  const thumbName = `${id}-320.webp`;
  const fullPath = path.join(folderPath, fullName);
  const largePath = path.join(folderPath, largeName);
  const smallPath = path.join(folderPath, smallName);
  const thumbPath = path.join(folderPath, thumbName);

  let meta: sharp.Metadata;
  try {
    meta = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw new PhotoError("That photo could not be read. Please try a different one.");
  }
  if (!meta.width || !meta.height) {
    throw new PhotoError("That photo could not be read. Please try a different one.");
  }

  const base = sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate() // bake EXIF orientation into pixels before metadata is dropped
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb");

  const fullTmp = `${fullPath}.tmp`;
  const largeTmp = `${largePath}.tmp`;
  const smallTmp = `${smallPath}.tmp`;
  const thumbTmp = `${thumbPath}.tmp`;
  try {
    // 2400px hero variant (welcome editor): fresh pipeline from the
    // original bytes so it never upscales from the 1600 base.
    const large = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
    const full = await base.clone().webp({ quality: 80, effort: 4 }).toBuffer();
    const small = await base
      .clone()
      .resize({ width: 1100, withoutEnlargement: true })
      .webp({ quality: 78, effort: 4 })
      .toBuffer();
    const thumb = await base
      .clone()
      .resize({ width: 320, withoutEnlargement: true })
      .webp({ quality: 70, effort: 4 })
      .toBuffer();
    await fs.promises.writeFile(fullTmp, full);
    await fs.promises.writeFile(largeTmp, large);
    await fs.promises.writeFile(smallTmp, small);
    await fs.promises.writeFile(thumbTmp, thumb);
    await fs.promises.rename(fullTmp, fullPath);
    await fs.promises.rename(largeTmp, largePath);
    await fs.promises.rename(smallTmp, smallPath);
    await fs.promises.rename(thumbTmp, thumbPath);

    const relPath = `${PHOTO_FOLDER}/${fullName}`;
    const category = isPhotoCategory(context?.category)
      ? context.category
      : categoryForKind(context?.kind);
    const caption = kindKeepsLabel(context?.kind)
      ? cleanPhotoLabel(context?.label)
      : null;
    const [record] = await addMediaRecord({
      filePath: relPath,
      fileName: originalName || fullName,
      fileType: "image/webp",
      fileSize: full.length,
      folder: PHOTO_FOLDER,
      isLibrary: false,
      category,
      caption: caption ?? undefined,
    });

    const outMeta = await sharp(full).metadata();
    return {
      id: record?.id ?? 0,
      path: relPath,
      width: outMeta.width ?? 0,
      height: outMeta.height ?? 0,
      bytes: full.length,
    };
  } catch (err) {
    // Roll back partial writes so a failed upload leaves nothing behind.
    for (const p of [fullTmp, largeTmp, smallTmp, thumbTmp, fullPath, largePath, smallPath, thumbPath]) {
      await fs.promises.unlink(p).catch(() => {});
    }
    if (err instanceof PhotoError) throw err;
    console.error("[itinerary-photos] processing failed", err);
    throw new PhotoError("That photo could not be saved. Please try again.", 500);
  }
}

/**
 * Resolve a stored photo path to browser URLs, or null when the path
 * is invalid or the file is gone (render then shows no strip —
 * never a broken-image icon).
 */
export function resolvePhoto(imagePath: string | null | undefined): PhotoUrls | null {
  if (!isValidPhotoPath(imagePath)) return null;
  const fullAbs = path.join(UPLOADS_DIR, imagePath);
  if (!fs.existsSync(fullAbs)) return null;
  const smallRel = photoVariantPath(imagePath);
  const smallAbs = path.join(UPLOADS_DIR, smallRel);
  const largeRel = photoLargePath(imagePath);
  const largeAbs = path.join(UPLOADS_DIR, largeRel);
  const full = photoUrl(imagePath);
  const entries: string[] = [];
  if (fs.existsSync(smallAbs)) entries.push(`${photoUrl(smallRel)} 1100w`);
  entries.push(`${full} 1600w`);
  if (fs.existsSync(largeAbs)) entries.push(`${photoUrl(largeRel)} 2400w`);
  return { src: full, srcSet: entries.join(", ") };
}
