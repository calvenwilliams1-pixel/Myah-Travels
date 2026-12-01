import { db } from "@/lib/db";
import { media, posts, guides, reviews, settings, certifications } from "@/drizzle/schema";
import { eq, isNull, like, desc, and, or, lt, sql, isNotNull, notInArray, inArray } from "drizzle-orm";
import {
  PHOTO_CATEGORIES,
  PHOTO_CATEGORY_SLUGS,
  PHOTO_FOLDER,
  isPhotoCategory,
  normalizePhotoCategory,
  normalizePropertyName,
  photoThumbPath,
  photoVariantPath,
  type PhotoCategory,
} from "@/lib/itinerary-photos-shared";
import sharp from "sharp";
import fs from "fs";
import path from "path";
import { fileTypeFromBuffer } from "file-type";

const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");
const ALLOWED_DOC_EXTENSIONS = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt"];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_DOC_SIZE = 20 * 1024 * 1024;

export function sanitizeFolderName(folder: string): string {
  const sanitized = folder.replace(/[^a-zA-Z0-9_-]/g, "");
  return sanitized || "general";
}

export function isAllowedExtension(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".webp"].includes(ext)) return true;
  return ALLOWED_DOC_EXTENSIONS.includes(ext);
}

export function validateFileSize(fileName: string, fileSize: number): boolean {
  const ext = path.extname(fileName).toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
    return fileSize <= MAX_IMAGE_SIZE;
  }
  return fileSize <= MAX_DOC_SIZE;
}

export async function saveFile(
  file: File,
  folder: string = "general"
): Promise<{ success: boolean; filePath?: string; fileType?: string; error?: string }> {
  try {
    const safeFolder = sanitizeFolderName(folder);
    
    if (!isAllowedExtension(file.name)) {
      return { success: false, error: "File type not allowed" };
    }

    if (!validateFileSize(file.name, file.size)) {
      return { success: false, error: "File size exceeds limit" };
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const detectedType = await fileTypeFromBuffer(buffer);

    if (!detectedType) {
      return { success: false, error: "Unrecognized file format" };
    }

    // Allow only content whose actual detected type is in the supported list.
    // The claimed filename extension is ignored — browsers, Google, and phones
    // routinely save WebP or PNG files with .jpg names.
    const ALLOWED_IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];
    const ALLOWED_DOC_EXTS = ["pdf", "doc", "docx", "xls", "xlsx", "txt"];

    const isImage = ALLOWED_IMAGE_EXTS.includes(detectedType.ext);
    const isDoc = ALLOWED_DOC_EXTS.includes(detectedType.ext);

    if (!isImage && !isDoc) {
      return { success: false, error: `Unsupported file type: ${detectedType.ext}` };
    }

    // Size limit based on detected type, not claimed extension
    if (isImage && buffer.length > MAX_IMAGE_SIZE) {
      return { success: false, error: "Image file size exceeds limit" };
    }
    if (isDoc && buffer.length > MAX_DOC_SIZE) {
      return { success: false, error: "Document file size exceeds limit" };
    }

    const folderPath = path.join(UPLOADS_DIR, safeFolder);
    if (!fs.existsSync(folderPath)) {
      fs.mkdirSync(folderPath, { recursive: true });
    }

    const timestamp = Date.now();
    const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, "-");
    const baseName = safeName.replace(/\.[^.]+$/, "");
    const fileName = `${timestamp}-${baseName}`;

    if (detectedType.mime.startsWith("image/")) {
      const optimized = await sharp(buffer)
        .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();

      const webpFileName = `${fileName}.webp`;
      const webpPath = path.join(folderPath, webpFileName);
      await fs.promises.writeFile(webpPath, optimized);

      const relativePath = path.join(safeFolder, webpFileName).replace(/\\/g, "/");
      return { success: true, filePath: relativePath, fileType: "image/webp" };
    }

    const docFileName = `${fileName}${path.extname(file.name).toLowerCase()}`;
    const docPath = path.join(folderPath, docFileName);
    await fs.promises.writeFile(docPath, buffer);

    const relativePath = path.join(safeFolder, docFileName).replace(/\\/g, "/");
    return { success: true, filePath: relativePath, fileType: detectedType.mime };
  } catch (error) {
    console.error("Failed to save file:", error);
    return { success: false, error: String(error) };
  }
}

export async function addMediaRecord(data: {
  filePath: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  folder: string;
  altText?: string;
  caption?: string;
  isLibrary?: boolean;
  category?: string;
}) {
  return db.insert(media).values({
    filePath: data.filePath,
    fileName: data.fileName,
    fileType: data.fileType,
    fileSize: data.fileSize,
    folder: sanitizeFolderName(data.folder),
    isLibrary: data.isLibrary ?? false,
    altText: data.altText ?? null,
    caption: data.caption ?? null,
    category: data.category ?? null,
  }).returning();
}

export async function getAllMedia() {
  return db
    .select()
    .from(media)
    .where(isNull(media.deletedAt))
    .orderBy(desc(media.uploadedAt));
}

export async function getUnfiledMedia() {
  return db
    .select()
    .from(media)
    .where(and(isNull(media.deletedAt), isNull(media.folderId)))
    .orderBy(desc(media.uploadedAt));
}

export async function getMediaByFolderId(folderId: number) {
  return db
    .select()
    .from(media)
    .where(and(isNull(media.deletedAt), eq(media.folderId, folderId)))
    .orderBy(desc(media.uploadedAt));
}

export async function getMediaByFolder(folder?: string) {
  const conditions = [isNull(media.deletedAt)];
  
  if (folder) {
    conditions.push(eq(media.folder, sanitizeFolderName(folder)));
  }
  
  return db.select().from(media).where(and(...conditions)).orderBy(desc(media.uploadedAt));
}

export async function getMediaById(id: number) {
  const result = await db.select().from(media).where(eq(media.id, id)).limit(1);
  return result[0] ?? null;
}

export async function getMediaFolders() {
  const result = await db.select({ folder: media.folder }).from(media).where(isNull(media.deletedAt));
  const folders = new Set<string>();
  for (const row of result) {
    if (row.folder) {
      folders.add(row.folder);
    }
  }
  return Array.from(folders).sort();
}

export async function updateMediaRecord(
  id: number,
  data: Partial<{
    altText: string;
    caption: string;
    folder: string;
  }>
) {
  const updateData: any = { ...data };
  if (data.folder) {
    updateData.folder = sanitizeFolderName(data.folder);
  }
  return db.update(media).set(updateData).where(eq(media.id, id)).returning();
}

export async function isMediaInUse(mediaId: number): Promise<{ used: boolean; locations: string[] }> {
  const mediaRecord = await getMediaById(mediaId);
  if (!mediaRecord) return { used: false, locations: [] };

  const locations: string[] = [];
  const filePath = mediaRecord.filePath;

  const postsWithMedia = await db
    .select({ title: posts.title, featuredImage: posts.featuredImage })
    .from(posts)
    .where(and(isNull(posts.deletedAt), or(like(posts.content, `%${filePath}%`), eq(posts.featuredImage, filePath))));
  
  for (const post of postsWithMedia) {
    locations.push(post.featuredImage === filePath ? `Post (featured): ${post.title}` : `Post: ${post.title}`);
  }

  const guidesWithMedia = await db
    .select({ title: guides.title, headerImage: guides.headerImage })
    .from(guides)
    .where(and(isNull(guides.deletedAt), or(like(guides.content, `%${filePath}%`), eq(guides.headerImage, filePath))));
  
  for (const guide of guidesWithMedia) {
    locations.push(guide.headerImage === filePath ? `Guide (image): ${guide.title}` : `Guide: ${guide.title}`);
  }

  const reviewsWithMedia = await db
    .select({ title: reviews.title, featuredImage: reviews.featuredImage })
    .from(reviews)
    .where(and(isNull(reviews.deletedAt), or(like(reviews.content, `%${filePath}%`), eq(reviews.featuredImage, filePath))));
  
  for (const review of reviewsWithMedia) {
    locations.push(review.featuredImage === filePath ? `Review (featured): ${review.title}` : `Review: ${review.title}`);
  }

  const settingsWithMedia = await db
    .select()
    .from(settings)
    .where(like(settings.value, `%${filePath}%`));
  
  for (const setting of settingsWithMedia) {
    locations.push(`Setting: ${setting.key}`);
  }

  const certsWithMedia = await db
    .select()
    .from(certifications)
    .where(and(isNull(certifications.deletedAt), eq(certifications.imagePath, filePath)));
  
  for (const cert of certsWithMedia) {
    locations.push(`Certification: ${cert.title}`);
  }

  return { used: locations.length > 0, locations };
}

export async function softDeleteMedia(id: number): Promise<{ success: boolean; error?: string }> {
  const { used, locations } = await isMediaInUse(id);

  if (used) {
    return {
      success: false,
      error: `This media is used in ${locations.length} location(s): ${locations.slice(0, 3).join(", ")}`,
    };
  }

  await db.update(media)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(media.id, id));

  return { success: true };
}

export async function hardDeleteMedia(id: number) {
  const mediaRecord = await getMediaById(id);
  if (!mediaRecord) return;

  const fullPath = path.join(UPLOADS_DIR, mediaRecord.filePath);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }

  await db.delete(media).where(eq(media.id, id));
}

export async function getStorageUsage(): Promise<{
  totalFiles: number;
  totalSize: number;
}> {
  const allMedia = await db.select().from(media).where(isNull(media.deletedAt));
  
  const filePromises = allMedia.map(async (item) => {
    const fullPath = path.join(UPLOADS_DIR, item.filePath);
    try {
      const stats = await fs.promises.stat(fullPath);
      return stats.size;
    } catch {
      return 0;
    }
  });
  
  const sizes = await Promise.all(filePromises);
  const totalSize = sizes.reduce((sum, size) => sum + size, 0);

  return {
    totalFiles: allMedia.length,
    totalSize,
  };
}

// ============================================
// ITINERARY PHOTO LIBRARY (migration 0041)
// ============================================

/** Media row for a stored file path (any deleted state), or null. */
export async function findMediaByPath(filePath: string) {
  const result = await db
    .select()
    .from(media)
    .where(eq(media.filePath, filePath))
    .limit(1);
  return result[0] ?? null;
}

/**
 * Fill in a photo's auto-label if it doesn't have one yet. Called
 * from segment/stay saves when the name wasn't known at upload time
 * (unsaved stay). Never overwrites an existing caption, and never
 * touches alt_text (alt reaches client views; captions don't).
 */
export async function backfillMediaCaption(
  filePath: string | null | undefined,
  caption: string | null | undefined
) {
  if (!filePath || !caption) return;
  await db
    .update(media)
    .set({ caption })
    .where(
      and(
        eq(media.filePath, filePath),
        eq(media.folder, PHOTO_FOLDER),
        or(isNull(media.caption), eq(media.caption, ""))
      )
    );
}

export interface LibraryPhotoItem {
  id: number;
  path: string;
  thumbPath: string;
  alt: string | null;
  category: PhotoCategory;
  label: string | null;
}

export interface LibraryPhotoList {
  items: LibraryPhotoItem[];
  nextCursor: number | null;
  categories: { slug: PhotoCategory; label: string; count: number }[];
  total: number;
  propertyItems: LibraryPhotoItem[];
}

function escapeLikePattern(q: string): string {
  return q.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function toLibraryItem(row: {
  id: number;
  filePath: string;
  altText: string | null;
  caption: string | null;
  category: string | null;
}): LibraryPhotoItem {
  const thumbRel = photoThumbPath(row.filePath);
  const thumbAbs = path.join(UPLOADS_DIR, thumbRel);
  return {
    id: row.id,
    path: row.filePath,
    // Fall back to the 1100px variant when a 320 thumb is missing
    // (pre-0041 uploads before the backfill script runs).
    thumbPath: fs.existsSync(thumbAbs) ? thumbRel : photoVariantPath(row.filePath),
    alt: row.altText,
    category: normalizePhotoCategory(row.category),
    label: row.caption,
  };
}

/**
 * The saved-photo library listing behind both pickers (desktop
 * GET /api/media?scope=itinerary and GET /api/m/media). Scope is
 * fixed: itinerary-photos folder, not hidden. Newest first, keyset
 * pagination on id DESC. Category NULL/unknown reads as "other".
 */
export async function listItineraryPhotos(opts: {
  category?: string | null;
  q?: string | null;
  limit?: number;
  cursor?: number | null;
  property?: string | null;
  /**
   * Hide photos referenced by client-trip content (segments,
   * stays, portal wall items, library documents). The welcome
   * picker uses this: the homepage photo becomes public, so a
   * portal-private photo must never be offered.
   */
  excludeReferenced?: boolean;
}): Promise<LibraryPhotoList> {
  const limit = Math.min(Math.max(1, opts.limit ?? 24), 48);
  const base = [eq(media.folder, PHOTO_FOLDER), isNull(media.deletedAt)];
  if (opts.excludeReferenced) {
    base.push(
      sql`not exists (select 1 from itinerary_segments where image_path = ${media.filePath})`,
      sql`not exists (select 1 from itinerary_stays where image_path = ${media.filePath})`,
      sql`not exists (select 1 from portal_items where file_path = ${media.filePath} or file_path = '/api/uploads/' || ${media.filePath})`,
      sql`not exists (select 1 from content_library where file_path = ${media.filePath} or file_path = '/api/uploads/' || ${media.filePath})`
    );
  }

  // Category counts across the whole library (for the chip row) +
  // total (for progressive disclosure).
  const countRows = await db
    .select({ category: media.category, count: sql<number>`count(*)` })
    .from(media)
    .where(and(...base))
    .groupBy(media.category);
  const counts = new Map<PhotoCategory, number>();
  let total = 0;
  for (const row of countRows) {
    const slug = normalizePhotoCategory(row.category);
    counts.set(slug, (counts.get(slug) ?? 0) + Number(row.count));
    total += Number(row.count);
  }
  const categories = PHOTO_CATEGORIES.filter((c) => (counts.get(c.slug) ?? 0) > 0).map(
    (c) => ({ slug: c.slug, label: c.label, count: counts.get(c.slug) ?? 0 })
  );

  const conditions = [...base];
  if (opts.category && opts.category !== "all") {
    if (opts.category === "other") {
      conditions.push(
        or(
          isNull(media.category),
          eq(media.category, "other"),
          notInArray(media.category, [...PHOTO_CATEGORY_SLUGS])
        )!
      );
    } else if (isPhotoCategory(opts.category)) {
      conditions.push(eq(media.category, opts.category));
    }
  }
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(like(media.caption, pattern), like(media.fileName, pattern))!
    );
  }
  if (opts.cursor != null && Number.isFinite(opts.cursor)) {
    conditions.push(lt(media.id, opts.cursor));
  }

  const rows = await db
    .select({
      id: media.id,
      filePath: media.filePath,
      altText: media.altText,
      caption: media.caption,
      category: media.category,
    })
    .from(media)
    .where(and(...conditions))
    .orderBy(desc(media.id))
    .limit(limit);

  const items = rows.map(toLibraryItem);
  const nextCursor = items.length === limit ? items[items.length - 1].id : null;

  // "Used before for this property": stays-category photos whose
  // auto-label matches the property name (normalized). Broad LIKE on
  // the longest word, exact normalized match in JS.
  let propertyItems: LibraryPhotoItem[] = [];
  const normalizedProperty = normalizePropertyName(opts.property);
  if (normalizedProperty) {
    const words = normalizedProperty.split(" ").filter((w) => w.length >= 3);
    const needle = words.sort((a, b) => b.length - a.length)[0] ?? normalizedProperty;
    const candidates = await db
      .select({
        id: media.id,
        filePath: media.filePath,
        altText: media.altText,
        caption: media.caption,
        category: media.category,
      })
      .from(media)
      .where(
        and(
          ...base,
          eq(media.category, "stays"),
          isNotNull(media.caption),
          sql`lower(${media.caption}) LIKE ${`%${escapeLikePattern(needle)}%`}`
        )
      )
      .orderBy(desc(media.id))
      .limit(100);
    propertyItems = candidates
      .filter((r) => normalizePropertyName(r.caption) === normalizedProperty)
      .slice(0, 8)
      .map(toLibraryItem);
  }

  return { items, nextCursor, categories, total, propertyItems };
}

/**
 * Hide an itinerary photo from the library picker (soft-delete the
 * media row only). The file is never unlinked and segment/stay
 * references keep rendering — the uploads route authorizes by
 * reference, not by media row. Deliberately NOT softDeleteMedia:
 * that refuses when in use, which is exactly the case here.
 */
export async function hideItineraryPhoto(id: number) {
  return db
    .update(media)
    .set({ deletedAt: new Date().toISOString() })
    .where(and(eq(media.id, id), eq(media.folder, PHOTO_FOLDER)))
    .returning();
}

/** Move an itinerary photo to another library category. */
export async function setItineraryPhotoCategory(id: number, category: PhotoCategory) {
  return db
    .update(media)
    .set({ category })
    .where(and(eq(media.id, id), eq(media.folder, PHOTO_FOLDER)))
    .returning();
}

/**
 * Logo picker candidates (settings surface v1.2, 2026-11-30):
 * live image rows from brand/ + general/ + itinerary-photos/,
 * brand first then newest. Anything referenced by client-trip
 * content is excluded with the same anti-joins as the welcome
 * picker — a logo becomes public, so a portal-private photo
 * must never be offered.
 */
export interface LogoCandidate {
  id: number;
  path: string;
  thumbPath: string;
}

export async function listLogoCandidates(limit = 48): Promise<LogoCandidate[]> {
  const rows = await db
    .select({ id: media.id, filePath: media.filePath, folder: media.folder })
    .from(media)
    .where(
      and(
        inArray(media.folder, ["brand", "general", PHOTO_FOLDER]),
        isNull(media.deletedAt),
        like(media.fileType, "image/%"),
        sql`not exists (select 1 from itinerary_segments where image_path = ${media.filePath})`,
        sql`not exists (select 1 from itinerary_stays where image_path = ${media.filePath})`,
        sql`not exists (select 1 from portal_items where file_path = ${media.filePath} or file_path = '/api/uploads/' || ${media.filePath})`,
        sql`not exists (select 1 from content_library where file_path = ${media.filePath} or file_path = '/api/uploads/' || ${media.filePath})`
      )
    )
    .orderBy(
      sql`case when ${media.folder} = 'brand' then 0 else 1 end`,
      desc(media.id)
    )
    .limit(Math.min(Math.max(1, limit), 96));

  return rows.map((row) => {
    let thumbPath = row.filePath;
    if (row.folder === PHOTO_FOLDER) {
      const thumbRel = photoThumbPath(row.filePath);
      thumbPath = fs.existsSync(path.join(UPLOADS_DIR, thumbRel))
        ? thumbRel
        : photoVariantPath(row.filePath);
    }
    return { id: row.id, path: row.filePath, thumbPath };
  });
}
