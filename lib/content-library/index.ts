import { db } from "@/lib/db";
import { contentLibrary, portalItems, portals } from "@/drizzle/schema";
import { eq, and, isNull, desc, like, inArray, or } from "drizzle-orm";
import { validateUploadsFilePath } from "@/lib/media/validate-file-path";
import {
  normalizeMediaPath,
  unlinkUploadFileIfUnreferenced,
} from "@/lib/media";

export type LibraryItemType = "pdf" | "image" | "text";
export type LibraryCategory = "guide" | "checklist" | "faq" | "alert" | "document" | "other";

export interface LibraryItemData {
  title: string;
  description?: string;
  type: LibraryItemType;
  category?: LibraryCategory;
  filePath?: string;
  textContent?: string;
}

export async function getLibraryItems(options?: { category?: string; search?: string }) {
  const conditions = [isNull(contentLibrary.deletedAt)];

  if (options?.category) {
    conditions.push(eq(contentLibrary.category, options.category));
  }

  if (options?.search) {
    // Title + description, like the phone's client-side search
    // (parity pass, 2026-12-01).
    conditions.push(
      or(
        like(contentLibrary.title, `%${options.search}%`),
        like(contentLibrary.description, `%${options.search}%`)
      )!
    );
  }

  return db.select().from(contentLibrary).where(and(...conditions)).orderBy(desc(contentLibrary.createdAt));
}

export async function getLibraryItemById(id: number) {
  const result = await db.select().from(contentLibrary)
    .where(and(eq(contentLibrary.id, id), isNull(contentLibrary.deletedAt)))
    .limit(1);
  return result[0] ?? null;
}

export async function addLibraryItem(data: LibraryItemData) {
  // R8: filePath must be an existing uploads file and never a
  // trip's private document (the library is global). Throws
  // FilePathValidationError before anything is inserted.
  const filePath = data.filePath ?? null;
  const validatedFilePath =
    filePath === null
      ? null
      : await validateUploadsFilePath(filePath, { kind: "library" });
  return db.insert(contentLibrary).values({
    title: data.title,
    description: data.description ?? null,
    type: data.type,
    category: data.category ?? null,
    filePath: validatedFilePath,
    textContent: data.textContent ?? null,
  }).returning();
}

export async function updateLibraryItem(id: number, data: Partial<LibraryItemData>) {
  const updates: Partial<LibraryItemData> = { ...data };
  // Capture the outgoing file before the write so it can leave
  // disk when nothing references it any more (Risky fix #64).
  let oldFilePath: string | null = null;
  if (data.filePath !== undefined) {
    const [current] = await db
      .select({ filePath: contentLibrary.filePath })
      .from(contentLibrary)
      .where(eq(contentLibrary.id, id))
      .limit(1);
    oldFilePath = current?.filePath ?? null;
  }
  if (updates.filePath != null) {
    updates.filePath = await validateUploadsFilePath(updates.filePath, {
      kind: "library",
    });
  }
  const updated = await db
    .update(contentLibrary)
    .set(updates)
    .where(eq(contentLibrary.id, id))
    .returning();
  if (
    oldFilePath &&
    normalizeMediaPath(oldFilePath) !==
      normalizeMediaPath(updates.filePath ?? "")
  ) {
    await unlinkUploadFileIfUnreferenced(oldFilePath).catch((err) =>
      console.error("library update: old file cleanup failed", err)
    );
  }
  return updated;
}

export async function softDeleteLibraryItem(id: number) {
  return db.update(contentLibrary)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(contentLibrary.id, id));
}

/** Undo a soft delete (desktop parity with the phone's Undo toast).
 * Wall attachments were never removed — the wall hides soft-deleted
 * library items at read time — so restoring brings them back. */
export async function restoreLibraryItem(id: number) {
  return db.update(contentLibrary)
    .set({ deletedAt: null })
    .where(eq(contentLibrary.id, id));
}

/**
 * How many trips each library item is attached to (2026-11-30,
 * phone library screen; desktop can adopt). Counts DISTINCT
 * portals per item, excluding soft-deleted portals — purged
 * portals have no portal_items rows left, so they never count.
 * Archived portals still count: the item is still on that wall.
 * Returns the portal ids too (the phone's "Add to a trip" picker
 * disables trips that already have the item).
 */
export async function getLibraryUsageCounts(
  ids: number[]
): Promise<Map<number, { count: number; portalIds: number[] }>> {
  const usage = new Map<number, { count: number; portalIds: number[] }>();
  if (ids.length === 0) return usage;
  const rows = await db
    .select({
      contentLibraryId: portalItems.contentLibraryId,
      portalId: portalItems.portalId,
    })
    .from(portalItems)
    .innerJoin(portals, eq(portals.id, portalItems.portalId))
    .where(
      and(
        inArray(portalItems.contentLibraryId, ids),
        eq(portalItems.sourceType, "library"),
        isNull(portals.deletedAt)
      )
    );
  for (const row of rows) {
    if (row.contentLibraryId == null) continue;
    const entry = usage.get(row.contentLibraryId) ?? { count: 0, portalIds: [] };
    if (!entry.portalIds.includes(row.portalId)) {
      entry.portalIds.push(row.portalId);
      entry.count = entry.portalIds.length;
    }
    usage.set(row.contentLibraryId, entry);
  }
  return usage;
}
