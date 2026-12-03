import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { mobileUndoTombstones, portalDocuments } from "@/drizzle/schema";
import { MobileApiError, TOMBSTONE_TTL_DAYS } from "./index";
import { addPortalDocument, getPortalById } from "@/lib/portal";
import { SAVE_FILE_FRIENDLY_ERRORS, saveFile } from "@/lib/media";

/**
 * Documents for /api/m (mobile full pass slice 4). Uploads reuse the
 * desktop saveFile() (magic-byte sniffing, size caps, image re-encode
 * which strips EXIF/GPS). Idempotency hash covers the file bytes, not
 * a JSON body. Deletes soft-delete the row and tombstone it; the file
 * is unlinked only when the tombstone expires.
 */

const ID_FILENAME_RE = /(passport|licen[cs]e|driver|health.?card|\bsin\b|\bid\b)/i;

export function looksLikeIdDocument(fileName: string): boolean {
  return ID_FILENAME_RE.test(fileName);
}

export function hashUpload(fileBytes: Buffer, portalId: number, fileName: string): string {
  return createHash("sha256")
    .update(fileBytes)
    .update(`|${portalId}|${fileName}`)
    .digest("hex");
}

export async function uploadDocumentComposite(args: {
  portalId: number;
  file: File;
  title?: string;
  acknowledgeNotId?: boolean;
}): Promise<{ status: number; payload: unknown }> {
  const portal = await getPortalById(args.portalId);
  if (!portal) {
    throw new MobileApiError(404, "portal_not_found", "This trip could not be found.");
  }
  if (!args.acknowledgeNotId && looksLikeIdDocument(args.file.name)) {
    throw new MobileApiError(
      422,
      "policy_blocked",
      "That looks like an ID document. Passports, licences, and health cards don't belong here — if it isn't one, tap Upload anyway."
    );
  }

  const saved = await saveFile(args.file, "portal-documents");
  if (!saved.success || !saved.filePath) {
    throw new MobileApiError(
      422,
      "upload_failed",
      saved.error === "File size exceeds limit"
        ? "That file is too big. Try a smaller photo."
        : saved.error && SAVE_FILE_FRIENDLY_ERRORS.has(saved.error)
          ? saved.error
          : "That file type isn't supported. Photos and PDFs work."
    );
  }

  const fallbackTitle = args.file.name.replace(/\.[^.]+$/, "").trim();
  const [doc] = await addPortalDocument(args.portalId, {
    title: args.title?.trim() || fallbackTitle || "Document",
    filePath: saved.filePath,
    fileName: args.file.name,
    fileType: saved.fileType ?? args.file.type,
  });

  return {
    status: 201,
    payload: {
      document: {
        id: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        fileType: doc.fileType,
        filePath: doc.filePath,
        uploadedAt: doc.uploadedAt,
      },
    },
  };
}

export async function deleteDocumentComposite(
  portalId: number,
  documentId: number
): Promise<{ status: number; payload: unknown }> {
  const rows = await db
    .select()
    .from(portalDocuments)
    .where(
      and(
        eq(portalDocuments.id, documentId),
        eq(portalDocuments.portalId, portalId),
        isNull(portalDocuments.deletedAt)
      )
    )
    .limit(1);
  const doc = rows[0];
  if (!doc) {
    return { status: 200, payload: { deleted: false, tombstoneId: null } };
  }
  const expiresAt = new Date(
    Date.now() + TOMBSTONE_TTL_DAYS * 24 * 3600 * 1000
  ).toISOString();
  const [tombstone] = await db
    .insert(mobileUndoTombstones)
    .values({
      kind: "document",
      portalId,
      label: doc.title,
      payloadJson: JSON.stringify({ documentId: doc.id, filePath: doc.filePath }),
      expiresAt,
    })
    .returning();
  await db
    .update(portalDocuments)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(portalDocuments.id, documentId));
  return { status: 200, payload: { deleted: true, tombstoneId: tombstone.id } };
}

export async function listRemovedDocumentsForPortal(portalId: number) {
  const now = new Date().toISOString();
  const rows = await db
    .select()
    .from(mobileUndoTombstones)
    .where(
      and(
        eq(mobileUndoTombstones.portalId, portalId),
        eq(mobileUndoTombstones.kind, "document")
      )
    );
  return rows
    .filter((r) => r.expiresAt >= now)
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .map((r) => ({ tombstoneId: r.id, label: r.label, removedAt: r.createdAt }));
}

/** Expired document tombstones: delete the row and unlink the file. */
export async function purgeExpiredDocumentTombstones(): Promise<void> {
  const now = new Date().toISOString();
  const rows = await db
    .select()
    .from(mobileUndoTombstones)
    .where(eq(mobileUndoTombstones.kind, "document"));
  const uploadsDir =
    process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");
  for (const row of rows) {
    if (row.expiresAt >= now) continue;
    try {
      const { documentId, filePath } = JSON.parse(row.payloadJson) as {
        documentId: number;
        filePath: string;
      };
      await db.delete(portalDocuments).where(eq(portalDocuments.id, documentId));
      const abs = path.join(uploadsDir, filePath);
      if (abs.startsWith(path.resolve(uploadsDir)) && fs.existsSync(abs)) {
        fs.unlinkSync(abs);
      }
    } catch {}
    await db
      .delete(mobileUndoTombstones)
      .where(eq(mobileUndoTombstones.id, row.id))
      .catch(() => {});
  }
}
