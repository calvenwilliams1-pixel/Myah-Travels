import { db } from "@/lib/db";
import {
  media,
  mediaTags,
  posts,
  guides,
  reviews,
  settings,
  certifications,
  itinerarySegments,
  itineraryStays,
  portals,
  portalItems,
  contentLibrary,
  portalDocuments,
  clientAttachments,
  assets,
  itineraryBlocks,
  pages,
  templates,
  postVersions,
  revisions,
  mobileUndoTombstones,
  videos,
} from "@/drizzle/schema";
import { eq, isNull, like, desc, and, or, lt, sql, isNotNull, notInArray, inArray } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import {
  MAX_INPUT_PIXELS,
  PHOTO_CATEGORIES,
  PHOTO_CATEGORY_SLUGS,
  PHOTO_FOLDER,
  isPhotoCategory,
  normalizePhotoCategory,
  normalizePropertyName,
  photoLargePath,
  photoThumbPath,
  photoVariantPath,
  type PhotoCategory,
} from "@/lib/itinerary-photos-shared";
import {
  flattenFolderTree,
  folderPathMap,
  getFolderTreeScoped,
} from "@/lib/folders";
import sharp from "sharp";
import fs from "fs";
import path from "path";
import { fileTypeFromBuffer } from "file-type";
import { cfbOfficeKinds } from "@/lib/media/cfb";

const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");
const ALLOWED_DOC_EXTENSIONS = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt"];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_DOC_SIZE = 20 * 1024 * 1024;

// Friendly, plain-words upload failures (Risky fix #54,
// pass4-uploads R4). saveFile never returns raw exception text:
// sharp/libvips internals and absolute server paths stay in the
// server log (console.error), and only these messages reach the
// client. Wording mirrors the itinerary-photo pipeline. The
// /api/m composites pass these through instead of masking them
// as "isn't supported". The size-limit strings below are matched
// on by those composites and stay as they are.
export const SAVE_FILE_IMAGE_UNREADABLE =
  "That photo could not be read. Please try a different one.";
export const SAVE_FILE_IMAGE_TOO_LARGE =
  "That photo is too large. Please try a smaller one.";
export const SAVE_FILE_UNREADABLE =
  "That file could not be read. Please try a different one.";
export const SAVE_FILE_FAILED =
  "That file could not be saved. Please try again.";
export const SAVE_FILE_NOT_OFFICE =
  "That file doesn't look like a Word or Excel file. Please try a different one.";
export const SAVE_FILE_FRIENDLY_ERRORS: ReadonlySet<string> = new Set([
  SAVE_FILE_IMAGE_UNREADABLE,
  SAVE_FILE_IMAGE_TOO_LARGE,
  SAVE_FILE_UNREADABLE,
  SAVE_FILE_FAILED,
  SAVE_FILE_NOT_OFFICE,
]);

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
      return { success: false, error: "That file type isn't supported." };
    }

    if (!validateFileSize(file.name, file.size)) {
      return { success: false, error: "File size exceeds limit" };
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // new Uint8Array(...) matches processItineraryPhoto: file-type's
    // instanceof check rejects cross-realm Buffers (vitest/jsdom).
    const detectedType = await fileTypeFromBuffer(new Uint8Array(buffer));

    if (!detectedType) {
      return { success: false, error: SAVE_FILE_UNREADABLE };
    }

    // Allow only content whose actual detected type is in the supported list.
    // The claimed filename extension is ignored — browsers, Google, and phones
    // routinely save WebP or PNG files with .jpg names.
    const ALLOWED_IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];
    // "cfb" = legacy Office container (.doc/.xls) when file-type
    // can't further classify it (parity pass, 2026-12-01). file-type
    // reports cfb for ANY Compound File Binary (MSI installers,
    // Outlook .msg, a bare OLE header), so the container's directory
    // is checked below before a cfb upload is accepted (fix #55).
    const ALLOWED_DOC_EXTS = ["pdf", "doc", "docx", "xls", "xlsx", "txt", "cfb"];

    const isImage = ALLOWED_IMAGE_EXTS.includes(detectedType.ext);
    const isDoc = ALLOWED_DOC_EXTS.includes(detectedType.ext);

    if (!isImage && !isDoc) {
      return { success: false, error: "That file type isn't supported." };
    }

    if (detectedType.ext === "cfb") {
      // Legacy Office only: a WordDocument stream backs .doc, a
      // Workbook/Book stream backs .xls, and the stream must agree
      // with the claimed extension. Anything else (installer, .msg,
      // bare header, mismatched name) is refused in plain words.
      const claimedExt = path.extname(file.name).toLowerCase();
      const kinds = cfbOfficeKinds(buffer);
      const matches =
        kinds !== null &&
        ((claimedExt === ".doc" && kinds.word) ||
          (claimedExt === ".xls" && kinds.excel));
      if (!matches) {
        return { success: false, error: SAVE_FILE_NOT_OFFICE };
      }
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
    const rawBaseName = safeName.replace(/\.[^.]+$/, "");
    // Cap the stored name at the 255-byte filename-component limit
    // (Risky fix #54): prefix + base + extension must fit, or the
    // write fails with ENAMETOOLONG. safeName is ASCII-only after
    // sanitization, so characters == bytes. The extension is
    // preserved; existing stored files are untouched.
    const outExt = detectedType.mime.startsWith("image/")
      ? ".webp"
      : path.extname(file.name).toLowerCase();
    const prefix = `${timestamp}-`;
    const maxBaseLength = Math.max(1, 255 - prefix.length - outExt.length);
    const baseName = rawBaseName.slice(0, maxBaseLength) || "file";
    const fileName = `${prefix}${baseName}`;

    if (detectedType.mime.startsWith("image/")) {
      // .rotate() bakes EXIF orientation in (portrait phone photos
      // would otherwise render sideways) and, with no
      // withMetadata(), the re-encode strips EXIF/GPS entirely.
      let optimized: Buffer;
      try {
        optimized = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
          .rotate()
          .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
      } catch (error) {
        // Keep the raw sharp/libvips error server-side only.
        console.error("Failed to process image:", error);
        const tooLarge =
          error instanceof Error && /exceeds pixel limit/i.test(error.message);
        return {
          success: false,
          error: tooLarge ? SAVE_FILE_IMAGE_TOO_LARGE : SAVE_FILE_IMAGE_UNREADABLE,
        };
      }

      const webpFileName = `${fileName}.webp`;
      const webpPath = path.join(folderPath, webpFileName);
      await fs.promises.writeFile(webpPath, optimized);

      const relativePath = path.join(safeFolder, webpFileName).replace(/\\/g, "/");
      return { success: true, filePath: relativePath, fileType: "image/webp" };
    }

    const docFileName = `${fileName}${outExt}`;
    const docPath = path.join(folderPath, docFileName);
    await fs.promises.writeFile(docPath, buffer);

    const relativePath = path.join(safeFolder, docFileName).replace(/\\/g, "/");
    return { success: true, filePath: relativePath, fileType: detectedType.mime };
  } catch (error) {
    console.error("Failed to save file:", error);
    return { success: false, error: SAVE_FILE_FAILED };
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

/**
 * Hidden photos for the desktop Hidden view (parity pass,
 * 2026-12-01): itinerary photos hidden from the library picker
 * (deletedAt set). Same scope as the phone's hidden state —
 * desktop-deleted general files stay out of sight, as before.
 */
export async function getHiddenMedia() {
  return db
    .select()
    .from(media)
    .where(and(eq(media.folder, PHOTO_FOLDER), isNotNull(media.deletedAt)))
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

export interface MediaReference {
  kind:
    | "post"
    | "guide"
    | "review"
    | "setting"
    | "certification"
    | "segment"
    | "stay"
    | "portal-cover"
    | "portal-item"
    | "library-item"
    | "portal-document"
    | "client-attachment";
  id: number | null;
  label: string;
}

/**
 * Normalize any stored form of an uploads path to the relative
 * base path: strips a leading `/api/uploads/` (or `/`) and any
 * derived-variant suffix (`-2400`/`-1600`/`-1100`/`-320`).
 */
export function normalizeMediaPath(input: string): string {
  let p = input.trim();
  p = p.replace(/^\/api\/uploads\//, "");
  p = p.replace(/^\//, "");
  p = p.replace(/-(2400|1600|1100|320)(\.webp)$/, "$2");
  return p;
}

/**
 * Full reference graph for an uploads path (media build P1,
 * 2026-11-30). Everything references media by path string, in
 * several forms: relative base path, `/api/uploads/<path>`, and
 * derived variants (`-1100` etc. — PHOTO_PATH_RE allows storing
 * the -1100 form). Exact-match columns are checked against all
 * forms; JSON/text columns (post content, settings values) get a
 * substring match on the extension-less stem so any variant form
 * matches. Soft-deleted posts/guides/reviews/certs/portals don't
 * count (same rule isMediaInUse always had); restorable rows
 * (library items, documents, attachments) count regardless of
 * deletedAt — a hidden-but-restorable reference is still live.
 */
export async function findMediaReferences(filePath: string): Promise<MediaReference[]> {
  const base = normalizeMediaPath(filePath);
  const forms = [base, `/api/uploads/${base}`];
  const variantForms = [
    base,
    photoVariantPath(base),
    photoThumbPath(base),
    photoLargePath(base),
  ];
  const stem = base.replace(/\.[^.]+$/, "");
  const stemPattern = `%${escapeLikePattern(stem)}%`;

  const refs: MediaReference[] = [];

  const postsWithMedia = await db
    .select({ id: posts.id, title: posts.title, featuredImage: posts.featuredImage })
    .from(posts)
    .where(
      and(
        isNull(posts.deletedAt),
        or(likeEscaped(posts.content, stemPattern), inArray(posts.featuredImage, forms))
      )
    );
  for (const post of postsWithMedia) {
    const featured =
      post.featuredImage != null && normalizeMediaPath(post.featuredImage) === base;
    refs.push({
      kind: "post",
      id: post.id,
      label: featured ? `Post (featured): ${post.title}` : `Post: ${post.title}`,
    });
  }

  const guidesWithMedia = await db
    .select({
      id: guides.id,
      title: guides.title,
      headerImage: guides.headerImage,
      featuredImage: guides.featuredImage,
    })
    .from(guides)
    .where(
      and(
        isNull(guides.deletedAt),
        or(
          likeEscaped(guides.content, stemPattern),
          inArray(guides.headerImage, forms),
          inArray(guides.featuredImage, forms)
        )
      )
    );
  for (const guide of guidesWithMedia) {
    const isImage =
      (guide.headerImage != null && normalizeMediaPath(guide.headerImage) === base) ||
      (guide.featuredImage != null && normalizeMediaPath(guide.featuredImage) === base);
    refs.push({
      kind: "guide",
      id: guide.id,
      label: isImage ? `Guide (image): ${guide.title}` : `Guide: ${guide.title}`,
    });
  }

  const reviewsWithMedia = await db
    .select({ id: reviews.id, title: reviews.title, featuredImage: reviews.featuredImage })
    .from(reviews)
    .where(
      and(
        isNull(reviews.deletedAt),
        or(likeEscaped(reviews.content, stemPattern), inArray(reviews.featuredImage, forms))
      )
    );
  for (const review of reviewsWithMedia) {
    const featured =
      review.featuredImage != null && normalizeMediaPath(review.featuredImage) === base;
    refs.push({
      kind: "review",
      id: review.id,
      label: featured ? `Review (featured): ${review.title}` : `Review: ${review.title}`,
    });
  }

  const settingsWithMedia = await db
    .select()
    .from(settings)
    .where(likeEscaped(settings.value, stemPattern));
  for (const setting of settingsWithMedia) {
    refs.push({ kind: "setting", id: null, label: `Setting: ${setting.key}` });
  }

  const certsWithMedia = await db
    .select()
    .from(certifications)
    .where(
      and(isNull(certifications.deletedAt), inArray(certifications.imagePath, forms))
    );
  for (const cert of certsWithMedia) {
    refs.push({ kind: "certification", id: cert.id, label: `Certification: ${cert.title}` });
  }

  const segmentsWithMedia = await db
    .select({ id: itinerarySegments.id, title: itinerarySegments.title })
    .from(itinerarySegments)
    .where(inArray(itinerarySegments.imagePath, variantForms));
  for (const segment of segmentsWithMedia) {
    refs.push({ kind: "segment", id: segment.id, label: `Trip segment: ${segment.title}` });
  }

  const staysWithMedia = await db
    .select({ id: itineraryStays.id, hotelName: itineraryStays.hotelName })
    .from(itineraryStays)
    .where(inArray(itineraryStays.imagePath, variantForms));
  for (const stay of staysWithMedia) {
    refs.push({ kind: "stay", id: stay.id, label: `Stay: ${stay.hotelName}` });
  }

  const portalsWithMedia = await db
    .select({ id: portals.id, name: portals.name })
    .from(portals)
    .where(and(isNull(portals.deletedAt), inArray(portals.heroImage, [...forms, ...variantForms])));
  for (const portal of portalsWithMedia) {
    refs.push({ kind: "portal-cover", id: portal.id, label: `Portal cover: ${portal.name}` });
  }

  const itemsWithMedia = await db
    .select({ id: portalItems.id, title: portalItems.title })
    .from(portalItems)
    .where(inArray(portalItems.filePath, forms));
  for (const item of itemsWithMedia) {
    refs.push({
      kind: "portal-item",
      id: item.id,
      label: `Portal wall item: ${item.title ?? `#${item.id}`}`,
    });
  }

  const libraryWithMedia = await db
    .select({ id: contentLibrary.id, title: contentLibrary.title })
    .from(contentLibrary)
    .where(inArray(contentLibrary.filePath, forms));
  for (const item of libraryWithMedia) {
    refs.push({ kind: "library-item", id: item.id, label: `Saved item: ${item.title}` });
  }

  const docsWithMedia = await db
    .select({ id: portalDocuments.id, title: portalDocuments.title })
    .from(portalDocuments)
    .where(inArray(portalDocuments.filePath, forms));
  for (const doc of docsWithMedia) {
    refs.push({ kind: "portal-document", id: doc.id, label: `Portal document: ${doc.title}` });
  }

  const attachmentsWithMedia = await db
    .select({ id: clientAttachments.id })
    .from(clientAttachments)
    .where(inArray(clientAttachments.filePath, forms));
  for (const attachment of attachmentsWithMedia) {
    refs.push({
      kind: "client-attachment",
      id: attachment.id,
      label: `Client attachment #${attachment.id}`,
    });
  }

  return refs;
}

export async function isMediaInUse(mediaId: number): Promise<{ used: boolean; locations: string[] }> {
  const mediaRecord = await getMediaById(mediaId);
  if (!mediaRecord) return { used: false, locations: [] };

  const refs = await findMediaReferences(mediaRecord.filePath);
  return { used: refs.length > 0, locations: refs.map((r) => r.label) };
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

  // INVARIANT (media build P1, 2026-11-30): hidden ≠ deletable
  // file. Itinerary photos are referenced by live trips by path
  // string and keep rendering after a hide — unlinking one would
  // silently break client portals. Refuse outright.
  if (mediaRecord.folder === PHOTO_FOLDER) {
    throw new Error(
      "Refusing to hard-delete an itinerary photo: hidden photos keep serving live trips."
    );
  }

  const fullPath = path.join(UPLOADS_DIR, mediaRecord.filePath);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }

  await db.delete(media).where(eq(media.id, id));
}

const UPLOAD_VARIANT_SUFFIXES = ["-2400", "-1600", "-1100", "-320"];

/**
 * Every stored form a reference to this file may take: bare
 * relative path and /api/uploads/-prefixed, base path and each
 * derived variant. Mirrors storedFormsFor in
 * lib/jobs/portal-purge (Risky fix #63) — keep the two in sync.
 */
function uploadStoredFormsFor(base: string): string[] {
  const rels = new Set<string>([base]);
  if (base.endsWith(".webp")) {
    for (const suffix of UPLOAD_VARIANT_SUFFIXES) {
      rels.add(base.replace(/\.webp$/, `${suffix}.webp`));
    }
  }
  const forms: string[] = [];
  for (const r of rels) forms.push(r, `/api/uploads/${r}`);
  return forms;
}

/**
 * Is any row still referencing this uploads path? (Risky fix
 * #64, pass4-uploads R2.)
 *
 * Deliberately MORE exhaustive than findMediaReferences (the
 * usage display): removing a file from disk is irreversible, so
 * this mirrors isPathReferenced in lib/jobs/portal-purge (Risky
 * fix #63) — every column that can hold an uploads path gets an
 * exact match against every stored form; JSON/text stores get a
 * substring match on the extension-less stem, so any variant
 * form matches. Soft-deleted rows count too (they are
 * restorable), and a media row counts as a reference: a file
 * with a media row is a library asset (Media page / Photos
 * library), never an orphan. The substring direction is
 * conservative — it may keep a file whose stem merely appears
 * in some text, which is the safe way to be wrong.
 *
 * Not consulted, by design (same as #63): itineraries.themeArt
 * (fixed art-asset ids, never uploads paths), note/email prose,
 * and external-URL columns. Keep in sync with portal-purge.
 */
export async function isUploadPathReferenced(filePath: string): Promise<boolean> {
  const base = normalizeMediaPath(filePath);
  if (!base) return true; // unparseable -> keep (safe direction)
  const forms = uploadStoredFormsFor(base);
  const stem = base.replace(/\.[^.]+$/, "");
  const stemPattern = `%${escapeLikePattern(stem)}%`;

  const exactChecks = [
    db.select({ id: portalDocuments.id }).from(portalDocuments).where(inArray(portalDocuments.filePath, forms)).limit(1),
    db.select({ id: portalItems.id }).from(portalItems).where(inArray(portalItems.filePath, forms)).limit(1),
    db.select({ id: contentLibrary.id }).from(contentLibrary).where(inArray(contentLibrary.filePath, forms)).limit(1),
    db.select({ id: clientAttachments.id }).from(clientAttachments).where(inArray(clientAttachments.filePath, forms)).limit(1),
    db.select({ id: media.id }).from(media).where(inArray(media.filePath, forms)).limit(1),
    db.select({ id: assets.id }).from(assets).where(inArray(assets.filePath, forms)).limit(1),
    db.select({ id: certifications.id }).from(certifications).where(inArray(certifications.imagePath, forms)).limit(1),
    db.select({ id: itinerarySegments.id }).from(itinerarySegments).where(inArray(itinerarySegments.imagePath, forms)).limit(1),
    db.select({ id: itineraryStays.id }).from(itineraryStays).where(inArray(itineraryStays.imagePath, forms)).limit(1),
    db.select({ id: itineraryBlocks.id }).from(itineraryBlocks).where(inArray(itineraryBlocks.imageUrl, forms)).limit(1),
    db.select({ id: portals.id }).from(portals).where(inArray(portals.heroImage, forms)).limit(1),
    db.select({ id: posts.id }).from(posts).where(inArray(posts.featuredImage, forms)).limit(1),
    db.select({ id: guides.id }).from(guides).where(inArray(guides.featuredImage, forms)).limit(1),
    db.select({ id: guides.id }).from(guides).where(inArray(guides.headerImage, forms)).limit(1),
    db.select({ id: reviews.id }).from(reviews).where(inArray(reviews.featuredImage, forms)).limit(1),
  ];
  for (const check of exactChecks) {
    if ((await check).length > 0) return true;
  }

  const textChecks = [
    db.select({ id: posts.id }).from(posts).where(likeEscaped(posts.content, stemPattern)).limit(1),
    db.select({ id: guides.id }).from(guides).where(likeEscaped(guides.content, stemPattern)).limit(1),
    db.select({ id: reviews.id }).from(reviews).where(likeEscaped(reviews.content, stemPattern)).limit(1),
    db.select({ id: pages.id }).from(pages).where(likeEscaped(pages.content, stemPattern)).limit(1),
    db.select({ key: settings.key }).from(settings).where(likeEscaped(settings.value, stemPattern)).limit(1),
    db.select({ id: templates.id }).from(templates).where(likeEscaped(templates.layoutData, stemPattern)).limit(1),
    db.select({ id: postVersions.id }).from(postVersions).where(likeEscaped(postVersions.content, stemPattern)).limit(1),
    db.select({ id: revisions.id }).from(revisions).where(likeEscaped(revisions.revisionData, stemPattern)).limit(1),
    db.select({ id: mobileUndoTombstones.id }).from(mobileUndoTombstones).where(likeEscaped(mobileUndoTombstones.payloadJson, stemPattern)).limit(1),
    db.select({ id: videos.id }).from(videos).where(likeEscaped(videos.thumbnailUrl, stemPattern)).limit(1),
  ];
  for (const check of textChecks) {
    if ((await check).length > 0) return true;
  }

  return false;
}

/**
 * Remove an uploads file (base + derived .webp variants) from
 * disk when — and only when — nothing references it any more
 * (Risky fix #64). Returns true when at least one file was
 * removed. Best-effort per file: a failed removal leaves the
 * file for the orphan sweep (scripts/sweep-orphan-uploads.ts)
 * rather than failing the caller's write.
 *
 * Callers: library file replace (phone + desktop). Segment/stay
 * photos are deliberately NOT removed on replace — they are
 * Photos-library assets with media rows (see invariant.test.ts),
 * so the reference check above keeps them regardless; whether
 * replaced photos should ever leave the library is
 * HELD-FOR-CONSENSUS (fix log #64).
 */
export async function unlinkUploadFileIfUnreferenced(
  filePath: string | null | undefined
): Promise<boolean> {
  if (!filePath) return false;
  const base = normalizeMediaPath(filePath);
  if (!base) return false;
  if (await isUploadPathReferenced(base)) return false;

  const root = path.resolve(UPLOADS_DIR);
  const rels = [base];
  if (base.endsWith(".webp")) {
    for (const suffix of UPLOAD_VARIANT_SUFFIXES) {
      rels.push(base.replace(/\.webp$/, `${suffix}.webp`));
    }
  }
  let removed = false;
  for (const rel of rels) {
    const abs = path.resolve(path.join(root, rel));
    if (!abs.startsWith(root + path.sep)) continue;
    try {
      await fs.promises.unlink(abs);
      removed = true;
    } catch {
      // Missing or locked — the sweep reports what remains.
    }
  }
  return removed;
}

/**
 * Disk usage of everything media rows own (bug-hunt pass4-seams R8):
 * every row counts, soft-deleted included (their files stay on disk),
 * and each photo counts all of its variant files (base 1600 +
 * -2400/-1100/-320, named by the itinerary-photo pipeline), not just
 * the base. Files missing from disk contribute nothing — neither
 * bytes nor file count — so the Storage card approximates the real
 * uploads-dir footprint instead of undercounting by ~1/3.
 *
 * `mediaRows` is the library-size signal from consensus E2
 * (2026-12-03): replaced segment/stay photos stay in the library
 * by design (no auto-unlink — see the E2-a note in
 * lib/media/invariant.test.ts), so the row count is how disk
 * growth gets watched. Revisit trigger lives there too.
 */
export async function getStorageUsage(): Promise<{
  totalFiles: number;
  totalSize: number;
  mediaRows: number;
}> {
  const allMedia = await db.select().from(media);

  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const item of allMedia) {
    // A row may store a variant form (-1100); normalize to the base
    // so the variant set is derived once, the pipeline's way.
    const base = normalizeMediaPath(item.filePath);
    const forms = base.endsWith(".webp")
      ? [base, photoLargePath(base), photoVariantPath(base), photoThumbPath(base)]
      : [base];
    for (const rel of forms) {
      const fullPath = path.join(UPLOADS_DIR, rel);
      if (!seen.has(fullPath)) {
        seen.add(fullPath);
        candidates.push(fullPath);
      }
    }
  }

  const sizes = await Promise.all(
    candidates.map(async (fullPath) => {
      try {
        const stats = await fs.promises.stat(fullPath);
        return stats.isFile() ? stats.size : null;
      } catch {
        return null;
      }
    })
  );

  let totalFiles = 0;
  let totalSize = 0;
  for (const size of sizes) {
    if (size !== null) {
      totalFiles += 1;
      totalSize += size;
    }
  }

  return { totalFiles, totalSize, mediaRows: allMedia.length };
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
  /** Hashtags as bare slugs (display adds #). Additive — pickers
   *  ignore it; the /m/photos detail sheet reads it. */
  tags: string[];
  /** Folder filing (parity fix slice F): the one shared
   *  organization system. folderName is the full path label
   *  ("Japan › Tokyo"); null folderId = unfiled. Additive. */
  folderId: number | null;
  folderName: string | null;
}

export interface LibraryPhotoList {
  items: LibraryPhotoItem[];
  nextCursor: number | null;
  categories: { slug: PhotoCategory; label: string; count: number }[];
  total: number;
  propertyItems: LibraryPhotoItem[];
  /** Hidden (soft-deleted) itinerary photos — drives the phone's
   *  conditional "Hidden (N)" link. Additive; pickers ignore it. */
  hiddenTotal: number;
  /** Every live folder (flat, parents first) with counts scoped
   *  to this library — the phone's folder chips + manage sheet.
   *  Additive; pickers ignore it. */
  folders: {
    id: number;
    name: string;
    parentId: number | null;
    pathLabel: string;
    count: number;
  }[];
  /** Live library photos in no folder. Additive. */
  unfiledCount: number;
}

/**
 * LIKE with the backslash escape character named. escapeLikePattern
 * backslash-escapes %, _ and \, but SQLite has no default escape
 * character, so a bare `LIKE ?` treats those backslashes as literal
 * characters and never matches (pass4-uploads R1). Every pattern
 * built from escapeLikePattern must go through here — the tag
 * branch in listItineraryPhotos already names its escape char.
 */
export function likeEscaped(column: AnySQLiteColumn, pattern: string) {
  return sql`${column} LIKE ${pattern} ESCAPE '\\'`;
}

function escapeLikePattern(q: string): string {
  return q.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/** Grid thumb for a library photo: -320 variant, -1100 fallback. */
export function libraryThumbPath(filePath: string): string {
  const thumbRel = photoThumbPath(filePath);
  // Fall back to the 1100px variant when a 320 thumb is missing
  // (pre-0041 uploads before the backfill script runs).
  return fs.existsSync(path.join(UPLOADS_DIR, thumbRel))
    ? thumbRel
    : photoVariantPath(filePath);
}

function toLibraryItem(
  row: {
    id: number;
    filePath: string;
    fileName: string | null;
    altText: string | null;
    caption: string | null;
    category: string | null;
    folderId: number | null;
  },
  tags: string[] = [],
  folderPaths: Map<number, string> = new Map()
): LibraryPhotoItem {
  return {
    id: row.id,
    path: row.filePath,
    thumbPath: libraryThumbPath(row.filePath),
    // Alt is explicit-only (pass4-uploads R6): the picker's alt
    // flows into segment/stay imageAlt and reaches client views,
    // so the admin-side label and the original file name must
    // never stand in for it. No explicit alt -> null, which every
    // renderer shows as decorative (empty alt).
    alt: row.altText || null,
    category: normalizePhotoCategory(row.category),
    label: row.caption,
    tags: [...tags].sort(),
    folderId: row.folderId,
    folderName:
      row.folderId !== null ? folderPaths.get(row.folderId) ?? null : null,
  };
}

/** One batch query for the hashtags of a page of photos. */
async function loadTagsFor(ids: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  if (ids.length === 0) return map;
  const rows = await db
    .select({ mediaId: mediaTags.mediaId, tag: mediaTags.tag })
    .from(mediaTags)
    .where(inArray(mediaTags.mediaId, ids));
  for (const r of rows) {
    const list = map.get(r.mediaId) ?? [];
    list.push(r.tag);
    map.set(r.mediaId, list);
  }
  return map;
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
  /**
   * Exact hashtag filter (bare slug, already normalized by the
   * caller). Applied as EXISTS — never a raw JOIN, which would
   * duplicate multi-tag photos and break keyset pagination.
   */
  tag?: string | null;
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
  /**
   * List hidden (soft-deleted) photos instead of live ones — the
   * phone Photos screen's Hidden view. Default listing (pickers)
   * is unchanged.
   */
  hiddenOnly?: boolean;
  /**
   * Folder filing filter (parity fix slice F): a folder id, or
   * "unfiled" for photos in no folder. Absent/null = every photo.
   */
  folderId?: number | "unfiled" | null;
}): Promise<LibraryPhotoList> {
  const limit = Math.min(Math.max(1, opts.limit ?? 24), 48);
  const base = [
    eq(media.folder, PHOTO_FOLDER),
    opts.hiddenOnly ? isNotNull(media.deletedAt) : isNull(media.deletedAt),
  ];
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

  // Folder filing (parity fix slice F): the shared folder system,
  // counts scoped to this library so the phone's chips match its
  // grid. Path labels resolve each item's folder context.
  const folderTree = await getFolderTreeScoped(PHOTO_FOLDER);
  const folderPaths = folderPathMap(folderTree);
  const folders = flattenFolderTree(folderTree).map((f) => ({
    id: f.id,
    name: f.name,
    parentId: f.parentId,
    pathLabel: f.pathLabel,
    count: f.fileCount,
  }));
  const [unfiledRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(media)
    .where(and(...base, isNull(media.folderId)));
  const unfiledCount = Number(unfiledRow?.count ?? 0);

  const conditions = [...base];
  if (opts.folderId === "unfiled") {
    conditions.push(isNull(media.folderId));
  } else if (typeof opts.folderId === "number") {
    conditions.push(eq(media.folderId, opts.folderId));
  }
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
  if (opts.tag != null) {
    conditions.push(
      sql`exists (select 1 from media_tags mt where mt.media_id = ${media.id} and mt.tag = ${opts.tag})`
    );
  }
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    // Hashtag search: a leading # is display-only, so strip it;
    // the tag branch escapes %/_ and names the escape char.
    const tagPattern = `%${escapeLikePattern(q.replace(/^#/, ""))}%`;
    conditions.push(
      or(
        likeEscaped(media.caption, pattern),
        likeEscaped(media.fileName, pattern),
        sql`exists (select 1 from media_tags mt where mt.media_id = ${media.id} and mt.tag like ${tagPattern} escape '\\')`
      )!
    );
  }
  if (opts.cursor != null && Number.isFinite(opts.cursor)) {
    conditions.push(lt(media.id, opts.cursor));
  }

  const rows = await db
    .select({
      id: media.id,
      filePath: media.filePath,
      fileName: media.fileName,
      altText: media.altText,
      caption: media.caption,
      category: media.category,
      folderId: media.folderId,
    })
    .from(media)
    .where(and(...conditions))
    .orderBy(desc(media.id))
    .limit(limit);

  const tagsById = await loadTagsFor(rows.map((r) => r.id));
  const items = rows.map((r) =>
    toLibraryItem(r, tagsById.get(r.id) ?? [], folderPaths)
  );
  const nextCursor = items.length === limit ? items[items.length - 1].id : null;

  const [hiddenCountRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(media)
    .where(and(eq(media.folder, PHOTO_FOLDER), isNotNull(media.deletedAt)));
  const hiddenTotal = Number(hiddenCountRow?.count ?? 0);

  // "Used before for this property": stays-category photos whose
  // auto-label matches the property name (normalized). Broad LIKE on
  // the longest word, exact normalized match in JS.
  let propertyItems: LibraryPhotoItem[] = [];
  const normalizedProperty = normalizePropertyName(opts.property);
  if (normalizedProperty && !opts.hiddenOnly) {
    const words = normalizedProperty.split(" ").filter((w) => w.length >= 3);
    const needle = words.sort((a, b) => b.length - a.length)[0] ?? normalizedProperty;
    const candidates = await db
      .select({
        id: media.id,
        filePath: media.filePath,
        fileName: media.fileName,
        altText: media.altText,
        caption: media.caption,
        category: media.category,
        folderId: media.folderId,
      })
      .from(media)
      .where(
        and(
          ...base,
          eq(media.category, "stays"),
          isNotNull(media.caption),
          sql`lower(${media.caption}) LIKE ${`%${escapeLikePattern(needle)}%`} ESCAPE '\\'`
        )
      )
      .orderBy(desc(media.id))
      .limit(100);
    const matched = candidates
      .filter((r) => normalizePropertyName(r.caption) === normalizedProperty)
      .slice(0, 8);
    const propTags = await loadTagsFor(matched.map((r) => r.id));
    propertyItems = matched.map((r) =>
      toLibraryItem(r, propTags.get(r.id) ?? [], folderPaths)
    );
  }

  return {
    items,
    nextCursor,
    categories,
    total,
    propertyItems,
    hiddenTotal,
    folders,
    unfiledCount,
  };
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
