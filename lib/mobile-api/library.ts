// Mobile content-library surface (/api/m/library, 2026-11-30).
//
// "Saved guides & files": the reusable pool Myah attaches to trip
// walls, manageable from the phone. Same write discipline as the
// other /api/m surfaces — routes wrap the sync composites in
// withIdempotency; file creates follow the wall-upload carve-out
// (idempotency hash over the file bytes, checked before the async
// saveFile call, stored after).
//
// Deliberate deviations from the generic /api/m pattern (liaised
// plan, 2026-11-30): no migration and no 409 stale_edit —
// content_library has no updatedAt and the library is single-user;
// field-level PATCH is last-write-wins. Word/Excel files are not
// accepted on the phone in v1 (PDF + photos only, like the wall).

import { createHash } from "crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { fileTypeFromBuffer } from "file-type";
import { db } from "@/lib/db";
import { contentLibrary } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { parseStrict } from "./portals";
import {
  getLibraryUsageCounts,
  type LibraryCategory,
} from "@/lib/content-library";
import {
  htmlToPlainText,
  isPlainEditable,
  plainTextToHtml,
} from "@/lib/content-library/text";
import {
  SAVE_FILE_FRIENDLY_ERRORS,
  saveFile,
  unlinkUploadFileIfUnreferenced,
} from "@/lib/media";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LibraryRow = typeof contentLibrary.$inferSelect;

const GENERIC = "Something went wrong. Please try again.";
const MAX_TEXT_CHARS = 100_000;
const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];

export const LIBRARY_CATEGORIES = [
  "guide",
  "checklist",
  "faq",
  "alert",
  "document",
  "other",
] as const;

function nowIso(): string {
  return new Date().toISOString();
}

/** NULL categories (desktop legacy) read as "Other" on the phone. */
function displayCategory(row: LibraryRow): LibraryCategory {
  return (LIBRARY_CATEGORIES as readonly string[]).includes(row.category ?? "")
    ? (row.category as LibraryCategory)
    : "other";
}

export interface MobileLibraryItem {
  id: number;
  title: string;
  description: string | null;
  type: string;
  category: LibraryCategory;
  filePath: string | null;
  createdAt: string | null;
  usageCount: number;
  portalIds: number[];
}

export interface MobileLibraryItemDetail extends MobileLibraryItem {
  textContent: string | null;
  /** Stored text round-trips to plain text (phone-editable). */
  textEditable: boolean;
  /** Plain-text form when textEditable, else null. */
  textPlain: string | null;
}

function itemPayload(
  row: LibraryRow,
  usage: Map<number, { count: number; portalIds: number[] }>
): MobileLibraryItem {
  const u = usage.get(row.id);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: row.type,
    category: displayCategory(row),
    filePath: row.filePath,
    createdAt: row.createdAt,
    usageCount: u?.count ?? 0,
    portalIds: u?.portalIds ?? [],
  };
}

function detailPayload(
  row: LibraryRow,
  usage: Map<number, { count: number; portalIds: number[] }>
): MobileLibraryItemDetail {
  const editable = row.type === "text" && isPlainEditable(row.textContent);
  return {
    ...itemPayload(row, usage),
    textContent: row.textContent,
    textEditable: editable,
    textPlain: editable && row.textContent ? htmlToPlainText(row.textContent) : null,
  };
}

// ---------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------

export async function listLibraryForMobile(): Promise<{ items: MobileLibraryItem[] }> {
  const rows = await db
    .select()
    .from(contentLibrary)
    .where(isNull(contentLibrary.deletedAt))
    .orderBy(desc(contentLibrary.createdAt), desc(contentLibrary.id))
    .limit(300);
  const usage = await getLibraryUsageCounts(rows.map((r) => r.id));
  return { items: rows.map((r) => itemPayload(r, usage)) };
}

export async function getLibraryItemForMobile(
  id: number
): Promise<{ item: MobileLibraryItemDetail }> {
  const [row] = await db
    .select()
    .from(contentLibrary)
    .where(and(eq(contentLibrary.id, id), isNull(contentLibrary.deletedAt)))
    .limit(1);
  if (!row) {
    throw new MobileApiError(404, "item_not_found", "That saved item is gone.");
  }
  const usage = await getLibraryUsageCounts([row.id]);
  return { item: detailPayload(row, usage) };
}

// ---------------------------------------------------------------------
// Create — text (JSON, inside withIdempotency)
// ---------------------------------------------------------------------

const categorySchema = z.enum(LIBRARY_CATEGORIES);

export const createLibraryTextSchema = z
  .object({
    title: z.string().trim().min(1, "Give it a title.").max(200),
    description: z.string().trim().max(2000).nullable().optional(),
    category: categorySchema.optional(),
    textContent: z
      .string()
      .min(1, "Write something first.")
      .max(MAX_TEXT_CHARS, "That note is too long."),
  })
  .strict();
export type CreateLibraryTextInput = z.infer<typeof createLibraryTextSchema>;

export function parseCreateLibraryText(body: unknown): CreateLibraryTextInput {
  return parseStrict(createLibraryTextSchema, body);
}

export function createLibraryTextItemComposite(
  tx: Tx,
  input: CreateLibraryTextInput
): { status: number; payload: unknown } {
  const row = tx
    .insert(contentLibrary)
    .values({
      title: input.title,
      description: input.description?.trim() ? input.description.trim() : null,
      type: "text",
      // Phone creates always write an explicit category (never NULL).
      category: input.category ?? "guide",
      filePath: null,
      textContent: plainTextToHtml(input.textContent),
    })
    .returning()
    .get();
  return {
    status: 201,
    payload: { item: detailPayload(row, new Map()) },
  };
}

// ---------------------------------------------------------------------
// Create — file (multipart; route does the idempotency dance)
// ---------------------------------------------------------------------

export function hashLibraryUpload(
  fileBytes: Buffer,
  title: string,
  category: string
): string {
  return createHash("sha256")
    .update(fileBytes)
    .update(`|${title}|${category}`)
    .digest("hex");
}

/** Office files ride as type "pdf" (download cards), like desktop.
 * "cfb" is the legacy Office container file-type reports when it
 * can't further classify a .doc/.xls. */
const OFFICE_EXTS = ["doc", "docx", "xls", "xlsx", "cfb"];

async function detectLibraryFileType(
  bytes: Buffer
): Promise<"pdf" | "image"> {
  const detected = await fileTypeFromBuffer(bytes);
  if (detected && IMAGE_EXTS.includes(detected.ext)) return "image";
  if (detected?.ext === "pdf") return "pdf";
  // Word/Excel parity (parity pass, 2026-12-01): the desktop
  // library accepts them as download cards; the phone now does too.
  if (detected && OFFICE_EXTS.includes(detected.ext)) return "pdf";
  throw new MobileApiError(
    422,
    "upload_failed",
    "That file type isn't supported. PDFs, Word and Excel files, and photos work."
  );
}

async function saveLibraryFile(file: File, type: "pdf" | "image"): Promise<string> {
  // Same folder the desktop library uploads use.
  const saved = await saveFile(file, "library");
  if (!saved.success || !saved.filePath) {
    throw new MobileApiError(
      422,
      "upload_failed",
      saved.error === "File size exceeds limit" ||
        saved.error === "Image file size exceeds limit" ||
        saved.error === "Document file size exceeds limit"
        ? type === "image"
          ? "That photo is too big. Try a smaller one."
          : "That file is too big."
        : saved.error && SAVE_FILE_FRIENDLY_ERRORS.has(saved.error)
          ? saved.error
          : "That file type isn't supported. PDFs, Word and Excel files, and photos work."
    );
  }
  return saved.filePath;
}

export async function createLibraryFileItem(args: {
  file: File;
  bytes: Buffer;
  title: string;
  description?: string;
  category?: LibraryCategory;
}): Promise<{ status: number; payload: unknown }> {
  const title = args.title.trim();
  if (!title) {
    throw new MobileApiError(422, "validation_failed", "Give it a title.");
  }
  const type = await detectLibraryFileType(args.bytes);
  const filePath = await saveLibraryFile(args.file, type);
  const [row] = await db
    .insert(contentLibrary)
    .values({
      title,
      description: args.description?.trim() ? args.description.trim() : null,
      type,
      category: args.category ?? "guide",
      filePath,
      textContent: null,
    })
    .returning();
  return { status: 201, payload: { item: detailPayload(row, new Map()) } };
}

// ---------------------------------------------------------------------
// Patch (field-level; last-write-wins by design — see header)
// ---------------------------------------------------------------------

export const patchLibraryItemSchema = z
  .object({
    title: z.string().trim().min(1, "Give it a title.").max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    category: categorySchema.optional(),
    // Plain text from the phone textarea; converted server-side.
    // Only accepted when the stored text round-trips (see composite).
    textContent: z
      .string()
      .min(1, "Write something first.")
      .max(MAX_TEXT_CHARS, "That note is too long.")
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });
export type PatchLibraryItemInput = z.infer<typeof patchLibraryItemSchema>;

export function parsePatchLibraryItem(body: unknown): PatchLibraryItemInput {
  return parseStrict(patchLibraryItemSchema, body);
}

function loadItemTx(tx: Tx, id: number, opts?: { includeDeleted?: boolean }): LibraryRow {
  const row = tx
    .select()
    .from(contentLibrary)
    .where(eq(contentLibrary.id, id))
    .get();
  if (!row || (!opts?.includeDeleted && row.deletedAt)) {
    throw new MobileApiError(404, "item_not_found", "That saved item is gone.");
  }
  return row;
}

export function patchLibraryItemComposite(
  tx: Tx,
  id: number,
  input: PatchLibraryItemInput
): { status: number; payload: unknown } {
  const row = loadItemTx(tx, id);
  const updates: Partial<typeof contentLibrary.$inferInsert> = {};
  if (input.title !== undefined) updates.title = input.title;
  if (input.description !== undefined) {
    updates.description = input.description?.trim() ? input.description.trim() : null;
  }
  if (input.category !== undefined) updates.category = input.category;
  if (input.textContent !== undefined) {
    if (row.type !== "text") {
      throw new MobileApiError(422, "validation_failed", GENERIC);
    }
    if (!isPlainEditable(row.textContent)) {
      throw new MobileApiError(
        422,
        "validation_failed",
        "This one has formatting. Edit the text on the computer to keep it."
      );
    }
    updates.textContent = plainTextToHtml(input.textContent);
  }
  const updated = tx
    .update(contentLibrary)
    .set(updates)
    .where(eq(contentLibrary.id, id))
    .returning()
    .get();
  return { status: 200, payload: { item: detailPayload(updated, new Map()) } };
}

// ---------------------------------------------------------------------
// Delete / restore (soft; wall hides via query-time filter, so
// restore brings attachments back — verified Slice 0)
// ---------------------------------------------------------------------

export function deleteLibraryItemComposite(
  tx: Tx,
  id: number
): { status: number; payload: unknown } {
  const row = loadItemTx(tx, id, { includeDeleted: true });
  if (!row.deletedAt) {
    tx.update(contentLibrary)
      .set({ deletedAt: nowIso() })
      .where(eq(contentLibrary.id, id))
      .run();
  }
  return { status: 200, payload: { deleted: true, itemId: id } };
}

export function restoreLibraryItemComposite(
  tx: Tx,
  id: number
): { status: number; payload: unknown } {
  const row = loadItemTx(tx, id, { includeDeleted: true });
  if (row.deletedAt) {
    tx.update(contentLibrary)
      .set({ deletedAt: null })
      .where(eq(contentLibrary.id, id))
      .run();
  }
  const updated = tx
    .select()
    .from(contentLibrary)
    .where(eq(contentLibrary.id, id))
    .get()!;
  return {
    status: 200,
    payload: { item: detailPayload(updated, new Map()), restored: true },
  };
}

// ---------------------------------------------------------------------
// Replace file (multipart; same kind only; the replaced file
// leaves disk when nothing references it — Risky fix #64)
// ---------------------------------------------------------------------

export async function replaceLibraryFileItem(args: {
  id: number;
  file: File;
  bytes: Buffer;
}): Promise<{ status: number; payload: unknown }> {
  const [row] = await db
    .select()
    .from(contentLibrary)
    .where(and(eq(contentLibrary.id, args.id), isNull(contentLibrary.deletedAt)))
    .limit(1);
  if (!row) {
    throw new MobileApiError(404, "item_not_found", "That saved item is gone.");
  }
  if (row.type !== "pdf" && row.type !== "image") {
    throw new MobileApiError(422, "validation_failed", GENERIC);
  }
  const type = await detectLibraryFileType(args.bytes);
  if (type !== row.type) {
    throw new MobileApiError(
      422,
      "validation_failed",
      row.type === "pdf"
        ? "Pick a PDF to replace this PDF."
        : "Pick a photo to replace this photo."
    );
  }
  const oldFilePath = row.filePath;
  const filePath = await saveLibraryFile(args.file, type);
  const [updated] = await db
    .update(contentLibrary)
    .set({ filePath })
    .where(eq(contentLibrary.id, args.id))
    .returning();
  // The replaced file leaves disk when nothing else references
  // it (Risky fix #64). Best-effort: a leftover is reported by
  // the orphan sweep, never a failed replace.
  if (oldFilePath && oldFilePath !== filePath) {
    await unlinkUploadFileIfUnreferenced(oldFilePath).catch((err) =>
      console.error("library replace: old file cleanup failed", err)
    );
  }
  return { status: 200, payload: { item: detailPayload(updated, new Map()) } };
}
