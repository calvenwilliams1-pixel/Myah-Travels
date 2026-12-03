import { z } from "zod";

/**
 * Segment/stay photo paths — pure helpers shared by server and
 * client code (no fs/sharp here; the processor lives in
 * lib/itinerary-photos.ts).
 *
 * Stored form is the RELATIVE uploads path, same convention as
 * portals.hero_image and media.file_path:
 *   itinerary-photos/<random>.webp          (1600px variant)
 *   itinerary-photos/<random>-2400.webp     (2400px hero variant, derived)
 *   itinerary-photos/<random>-1100.webp     (1100px variant, derived)
 *   itinerary-photos/<random>-320.webp      (320px grid thumb, derived)
 * Served at /api/uploads/<relative path>.
 */

export const PHOTO_FOLDER = "itinerary-photos";

/**
 * Input pixel ceiling for server-side image decoding (risky fix #53,
 * pass4-uploads R3): one consistent cap for every sharp pipeline that
 * decodes an uploaded image, so a small file declaring hundreds of
 * megapixels cannot force a ~1 GB decode. The itinerary-photo pipeline
 * and saveFile (general uploads) both use this; the logo pipeline keeps
 * its own stricter 25 Mpx cap.
 */
export const MAX_INPUT_PIXELS = 60_000_000;

export const PHOTO_PATH_RE =
  /^itinerary-photos\/[A-Za-z0-9_-]{16,}(-1100)?\.webp$/;

export function isValidPhotoPath(value: unknown): value is string {
  return typeof value === "string" && PHOTO_PATH_RE.test(value);
}

/** The 1100px variant path for a stored 1600px path. */
export function photoVariantPath(path: string): string {
  return path.replace(/\.webp$/, "-1100.webp");
}

/** The 2400px hero variant path for a stored 1600px path. */
export function photoLargePath(path: string): string {
  return path.replace(/\.webp$/, "-2400.webp");
}

/** The 320px grid-thumb variant path for a stored 1600px path. */
export function photoThumbPath(path: string): string {
  return path.replace(/\.webp$/, "-320.webp");
}

/**
 * The stored 1600px base path for any variant path (1600/1100/320).
 * Used by the uploads route to match segment/stay references.
 */
export function photoBasePath(path: string): string {
  return path.replace(/-(2400|1100|320)\.webp$/, ".webp");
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

// ============================================
// PHOTO LIBRARY CATEGORIES (migration 0041)
// ============================================

/**
 * Flat, fixed category set for the saved-photo library. Stored as a
 * slug on media.category; NULL reads as "other". Validated in app
 * code (no DB CHECK) so the set can evolve without a table rebuild.
 * Categories are filters, never chores — every upload is auto-filed
 * from its editor context.
 */
export const PHOTO_CATEGORIES = [
  { slug: "stays", label: "Stays" },
  { slug: "food-drink", label: "Food & Drink" },
  { slug: "sights-activities", label: "Sights & Activities" },
  { slug: "transport", label: "Transport" },
  { slug: "destinations", label: "Destinations" },
  { slug: "homepage", label: "Homepage" },
  { slug: "other", label: "Other" },
] as const;

export type PhotoCategory = (typeof PHOTO_CATEGORIES)[number]["slug"];

export const PHOTO_CATEGORY_SLUGS: readonly string[] = PHOTO_CATEGORIES.map(
  (c) => c.slug
);

export function isPhotoCategory(value: unknown): value is PhotoCategory {
  return typeof value === "string" && PHOTO_CATEGORY_SLUGS.includes(value);
}

/** Display label for a stored category (NULL/unknown → Other). */
export function photoCategoryLabel(category: string | null | undefined): string {
  const found = PHOTO_CATEGORIES.find((c) => c.slug === category);
  return found ? found.label : "Other";
}

/** Normalize a stored category for queries (NULL/unknown → "other"). */
export function normalizePhotoCategory(
  category: string | null | undefined
): PhotoCategory {
  return isPhotoCategory(category) ? category : "other";
}

/**
 * Upload context kinds. The client sends ONLY a kind (never a raw
 * category string); the server maps kind → category. Invalid or
 * missing kinds fall back to "other" — an upload never fails over
 * its category.
 */
export const PHOTO_KINDS = [
  "welcome",
  "stay",
  "cover",
  "segment:flight",
  "segment:meal",
  "segment:activity",
  "segment:transfer",
  "segment:other",
] as const;

export type PhotoKind = (typeof PHOTO_KINDS)[number];

export function isPhotoKind(value: unknown): value is PhotoKind {
  return typeof value === "string" && (PHOTO_KINDS as readonly string[]).includes(value);
}

const KIND_CATEGORY: Record<PhotoKind, PhotoCategory> = {
  welcome: "homepage",
  stay: "stays",
  // A portal cover IS destination imagery (media build P1, 2026-11-30).
  cover: "destinations",
  "segment:meal": "food-drink",
  "segment:activity": "sights-activities",
  "segment:flight": "transport",
  "segment:transfer": "transport",
  "segment:other": "other",
};

export function categoryForKind(kind: unknown): PhotoCategory {
  return isPhotoKind(kind) ? KIND_CATEGORY[kind] : "other";
}

/**
 * Kinds whose editor label (stay name / venue title) is safe to keep
 * as the auto-captured caption. Flight/transfer titles can contain
 * client names — never label those.
 */
export function kindKeepsLabel(kind: unknown): boolean {
  return kind === "stay" || kind === "segment:meal" || kind === "segment:activity";
}

/** Derive the upload kind from a segment's type (+ flight details). */
export function kindForSegmentType(
  type: string | null | undefined,
  hasFlightDetails?: boolean
): PhotoKind {
  switch (type) {
    case "meal":
      return "segment:meal";
    case "activity":
      return "segment:activity";
    case "travel":
      return hasFlightDetails ? "segment:flight" : "segment:transfer";
    default:
      return "segment:other";
  }
}

/** Clean an auto-label for storage: trim, collapse space, cap length. */
export function cleanPhotoLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const cleaned = label.trim().replace(/\s+/g, " ").slice(0, 200);
  return cleaned || null;
}

/**
 * Normalize a property/venue name for "used before" matching:
 * lowercase, trim, collapse internal whitespace.
 */
export function normalizePropertyName(name: string | null | undefined): string {
  if (!name) return "";
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}
