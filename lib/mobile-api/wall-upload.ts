import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { fileTypeFromBuffer } from "file-type";
import { db } from "@/lib/db";
import { contentLibrary, mobileUndoTombstones, portalItems } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { looksLikeIdDocument } from "./documents";
import { getPortalById } from "@/lib/portal";
import { addPortalSpecificItem } from "@/lib/portal-items";
import { defaultDisplayModeForType, type DisplayMode } from "@/lib/portal-items/display-mode";
import { SAVE_FILE_FRIENDLY_ERRORS, saveFile } from "@/lib/media";

/**
 * "Add to wall" uploads for /api/m (2026-11-30). Files land as
 * portal_specific wall items — visible to everyone on the trip,
 * unlike private portal documents. PDFs and photos go through the
 * desktop saveFile() pipeline (magic-byte sniffing, size caps,
 * image re-encode which strips EXIF/GPS).
 *
 * Plain-text files are the exception: saveFile() rejects them
 * (file-type can't sniff text), so a .txt is stored as the item's
 * textContent instead — it renders inline on the wall and gets
 * card/full modes for free.
 *
 * Office files are refused here: they can't render in a browser
 * and a download-only card would be a dead end for travellers.
 * (Desktop library attachments of office files still render as
 * download cards — unchanged.)
 */

const MAX_TEXT_CHARS = 100_000;
const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];
const OFFICE_EXTS = ["doc", "docx", "xls", "xlsx"];

export function hashWallUpload(fileBytes: Buffer, portalId: number, title: string): string {
  return createHash("sha256")
    .update(fileBytes)
    .update(`|${portalId}|${title}`)
    .digest("hex");
}

/** "IMG_2041-beach_day.pdf" → "IMG 2041 beach day" */
export function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || "Wall item";
}

export async function uploadWallItemComposite(args: {
  portalId: number;
  file: File;
  bytes: Buffer;
  title?: string;
  description?: string;
  displayMode?: DisplayMode;
  acknowledgeNotId?: boolean;
}): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(args.portalId);
  if (!portal || portal.deletedAt) {
    throw new MobileApiError(404, "portal_not_found", "That trip portal is gone.");
  }
  if (portal.isActive === false) {
    throw new MobileApiError(
      409,
      "portal_archived",
      "This portal is archived. Restore it on the computer first."
    );
  }
  if (!args.acknowledgeNotId && looksLikeIdDocument(args.file.name)) {
    throw new MobileApiError(
      422,
      "policy_blocked",
      "This looks like an ID document. Everyone on this trip will see it on the wall."
    );
  }

  const title = args.title?.trim() || titleFromFileName(args.file.name);
  const description = args.description?.trim() ? args.description.trim() : undefined;
  const detected = await fileTypeFromBuffer(args.bytes);
  const ext = args.file.name.split(".").pop()?.toLowerCase() ?? "";

  let type: "pdf" | "image" | "text";
  let filePath: string | undefined;
  let textContent: string | undefined;

  if (detected && IMAGE_EXTS.includes(detected.ext)) {
    type = "image";
    const saved = await saveFile(args.file, "portal-wall");
    if (!saved.success || !saved.filePath) {
      throw new MobileApiError(
        422,
        "upload_failed",
        saved.error === "File size exceeds limit" || saved.error === "Image file size exceeds limit"
          ? "That photo is too big. Try a smaller one."
          : saved.error && SAVE_FILE_FRIENDLY_ERRORS.has(saved.error)
            ? saved.error
            : "That file type isn't supported. Photos, PDFs and text files work."
      );
    }
    filePath = saved.filePath;
  } else if (detected?.ext === "pdf") {
    type = "pdf";
    const saved = await saveFile(args.file, "portal-wall");
    if (!saved.success || !saved.filePath) {
      throw new MobileApiError(
        422,
        "upload_failed",
        saved.error === "File size exceeds limit" || saved.error === "Document file size exceeds limit"
          ? "That file is too big."
          : saved.error && SAVE_FILE_FRIENDLY_ERRORS.has(saved.error)
            ? saved.error
            : "That file type isn't supported. Photos, PDFs and text files work."
      );
    }
    filePath = saved.filePath;
  } else if (detected && OFFICE_EXTS.includes(detected.ext)) {
    throw new MobileApiError(
      422,
      "upload_failed",
      "Word and Excel files can't go on the wall yet — PDFs and photos work."
    );
  } else if (!detected && ext === "txt") {
    // Plain text: no magic bytes to sniff. Require valid UTF-8.
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(args.bytes);
    } catch {
      throw new MobileApiError(
        422,
        "upload_failed",
        "That file type isn't supported. Photos, PDFs and text files work."
      );
    }
    if (text.length > MAX_TEXT_CHARS) {
      throw new MobileApiError(422, "upload_failed", "That text file is too long for the wall.");
    }
    type = "text";
    textContent = text;
  } else {
    throw new MobileApiError(
      422,
      "upload_failed",
      "That file type isn't supported. Photos, PDFs and text files work."
    );
  }

  if (type === "pdf" && args.displayMode === "full") {
    throw new MobileApiError(
      400,
      "invalid_display_mode",
      "PDFs open in the document viewer — they always show as a card."
    );
  }
  const displayMode = args.displayMode ?? defaultDisplayModeForType(type);

  const [item] = await addPortalSpecificItem(args.portalId, {
    title,
    description,
    type,
    category: undefined,
    filePath,
    textContent,
    displayMode,
  });

  return {
    status: 201,
    payload: {
      item: { id: item.id, title: item.title, type: item.type, displayMode: item.displayMode },
    },
  };
}

/**
 * Expired portal_item tombstones: unlink the uploaded file, but
 * only for portal_specific items and only when nothing else
 * references the path (a library item could share an upload path).
 * The row itself is already hard-deleted by deleteItemComposite;
 * the tombstone only guards the file.
 */
export async function purgeExpiredPortalItemTombstones(): Promise<void> {
  const now = new Date().toISOString();
  const rows = await db
    .select()
    .from(mobileUndoTombstones)
    .where(eq(mobileUndoTombstones.kind, "portal_item"));
  const uploadsDir =
    process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");
  for (const row of rows) {
    if (row.expiresAt >= now) continue;
    try {
      const { item } = JSON.parse(row.payloadJson) as {
        item: { sourceType: string; filePath: string | null };
      };
      if (item.sourceType === "portal_specific" && item.filePath) {
        const [stillUsedByItem, stillUsedByLibrary] = await Promise.all([
          db
            .select({ id: portalItems.id })
            .from(portalItems)
            .where(eq(portalItems.filePath, item.filePath))
            .limit(1),
          db
            .select({ id: contentLibrary.id })
            .from(contentLibrary)
            .where(eq(contentLibrary.filePath, item.filePath))
            .limit(1),
        ]);
        if (stillUsedByItem.length === 0 && stillUsedByLibrary.length === 0) {
          const abs = path.join(uploadsDir, item.filePath);
          if (abs.startsWith(path.resolve(uploadsDir)) && fs.existsSync(abs)) {
            fs.unlinkSync(abs);
          }
        }
      }
    } catch {}
    await db
      .delete(mobileUndoTombstones)
      .where(eq(mobileUndoTombstones.id, row.id))
      .catch(() => {});
  }
}
