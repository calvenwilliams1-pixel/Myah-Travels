import { z } from "zod";

/**
 * Segment/stay photo paths — pure helpers shared by server and
 * client code (no fs/sharp here; the processor lives in
 * lib/itinerary-photos.ts).
 *
 * Stored form is the RELATIVE uploads path, same convention as
 * portals.hero_image and media.file_path:
 *   itinerary-photos/<random>.webp          (1600px variant)
 *   itinerary-photos/<random>-1100.webp     (1100px variant, derived)
 * Served at /api/uploads/<relative path>.
 */

export const PHOTO_FOLDER = "itinerary-photos";

export const PHOTO_PATH_RE =
  /^itinerary-photos\/[A-Za-z0-9_-]{16,}(-1100)?\.webp$/;

export function isValidPhotoPath(value: unknown): value is string {
  return typeof value === "string" && PHOTO_PATH_RE.test(value);
}

/** The 1100px variant path for a stored 1600px path. */
export function photoVariantPath(path: string): string {
  return path.replace(/\.webp$/, "-1100.webp");
}

/** Browser URL for a stored relative photo path. */
export function photoUrl(path: string): string {
  return `/api/uploads/${path}`;
}

export interface PhotoUrls {
  src: string;
  srcSet: string;
}

/** src/srcSet pair for a stored path (both variants assumed present). */
export function photoUrls(path: string): PhotoUrls {
  const full = photoUrl(path);
  const small = photoUrl(photoVariantPath(path));
  return { src: full, srcSet: `${small} 1100w, ${full} 1600w` };
}

/** Zod: undefined = keep, null = clear, string = must be a stored photo path. */
export const PhotoPathSchema = z
  .string()
  .regex(PHOTO_PATH_RE, "That photo could not be saved. Please try again.")
  .nullable()
  .optional();

export const PhotoAltSchema = z.string().trim().max(200).nullable().optional();
