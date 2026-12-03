import fs from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import { portalItems, contentLibrary, itineraries } from "@/drizzle/schema";
import { eq, and, isNull } from "drizzle-orm";
import { ITINERARY_SOURCE_TYPES } from "@/types/portal-items";
import { defaultDisplayModeForType, type DisplayMode } from "./display-mode";
import { validateUploadsFilePath } from "@/lib/media/validate-file-path";

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

/**
 * Byte size of an uploads file for the offline precache caps
 * (per-portal offline PWA, 2026-12-01). Same traversal guard as the
 * uploads route: the resolved path must stay inside UPLOADS_DIR.
 * Any failure (missing file, bad path) reads as null — the wall
 * must never fail to render over a stat.
 */
async function uploadsFileSize(rel: string | null): Promise<number | null> {
  if (!rel || rel.includes("..") || rel.startsWith("/")) return null;
  const realRoot = path.resolve(UPLOADS_DIR);
  const realFile = path.resolve(path.join(UPLOADS_DIR, rel));
  if (!realFile.startsWith(realRoot + path.sep) && realFile !== realRoot) {
    return null;
  }
  try {
    const stat = await fs.stat(realFile);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

export interface PortalSpecificItemData {
  title: string;
  description?: string;
  type: "pdf" | "image" | "text";
  category?: string;
  filePath?: string;
  textContent?: string;
  displayMode?: DisplayMode;
}

export async function getPortalItems(portalId: number) {
  return db.select().from(portalItems)
    .where(eq(portalItems.portalId, portalId))
    .orderBy(portalItems.position);
}

export async function getPortalItemsWithContent(portalId: number) {
  const items = await getPortalItems(portalId);

  return Promise.all(
    items.map(async (item) => {
      if (item.sourceType === "library" && item.contentLibraryId) {
        const libraryId = item.contentLibraryId;
        // A soft-deleted library item is GONE: it must not keep
        // rendering (or serving its file) on client walls just
        // because it is still attached. isMissing lets the wall drop
        // it for clients while admin preview can flag it.
        const libItem = await db.select().from(contentLibrary)
          .where(and(eq(contentLibrary.id, libraryId), isNull(contentLibrary.deletedAt)))
          .limit(1);

        if (!libItem[0]) {
          return {
            ...item,
            isMissing: true,
            resolvedTitle: "Deleted item",
            resolvedDescription: null,
            resolvedType: "pdf",
            resolvedCategory: null,
            resolvedFilePath: null,
            resolvedTextContent: null,
            resolvedFileSize: null,
            itineraryRevision: null,
            itineraryUpdatedAt: null,
          };
        }

        const resolvedFilePath = libItem[0].filePath ?? null;
        return {
          ...item,
          isMissing: false,
          resolvedTitle: libItem[0].title,
          resolvedDescription: libItem[0].description ?? null,
          resolvedType: libItem[0].type,
          resolvedCategory: libItem[0].category ?? null,
          resolvedFilePath,
          resolvedTextContent: libItem[0].textContent ?? null,
          resolvedFileSize: await uploadsFileSize(resolvedFilePath),
          itineraryRevision: null,
          itineraryUpdatedAt: null,
        };
      }

      if (ITINERARY_SOURCE_TYPES.includes(item.sourceType as any) && item.itineraryId) {
        const itineraryId = item.itineraryId;
        const itinerary = await db.select().from(itineraries)
          .where(and(eq(itineraries.id, itineraryId), isNull(itineraries.deletedAt)))
          .limit(1);

        if (!itinerary[0]) {
          return {
            ...item,
            isMissing: true,
            resolvedTitle: "Deleted itinerary",
            resolvedDescription: null,
            resolvedType: "itinerary",
            resolvedCategory: null,
            resolvedFilePath: null,
            resolvedTextContent: null,
            resolvedFileSize: null,
            itineraryRevision: null,
            itineraryUpdatedAt: null,
          };
        }

        return {
          ...item,
          isMissing: false,
          resolvedTitle: itinerary[0].title,
          resolvedDescription: null,
          resolvedType: "itinerary",
          resolvedCategory: null,
          resolvedFilePath: null,
          resolvedTextContent: null,
          resolvedFileSize: null,
          // Offline PWA: revision drives the "Itinerary updated"
          // indicator; updatedAt is the best-effort display stamp.
          itineraryRevision: itinerary[0].revision,
          itineraryUpdatedAt: itinerary[0].updatedAt ?? null,
        };
      }

      const resolvedFilePath = item.filePath ?? null;
      return {
        ...item,
        isMissing: false,
        resolvedTitle: item.title ?? "",
        resolvedDescription: item.description ?? null,
        resolvedType: item.type ?? "pdf",
        resolvedCategory: item.category ?? null,
        resolvedFilePath,
        resolvedTextContent: item.textContent ?? null,
        resolvedFileSize: await uploadsFileSize(resolvedFilePath),
        itineraryRevision: null,
        itineraryUpdatedAt: null,
      };
    })
  );
}

export async function attachLibraryItemToPortal(portalId: number, libraryItemId: number) {
  const items = await getPortalItems(portalId);
  // Attaching the same library item twice would put two identical
  // cards on the wall — return the existing attachment instead.
  const existing = items.find((i) => i.sourceType === "library" && i.contentLibraryId === libraryItemId);
  if (existing) return [existing];

  const nextPosition = items.length > 0 ? Math.max(...items.map((i) => i.position ?? 0)) + 1 : 0;

  // New attachments carry an explicit display mode (per-type default);
  // only pre-0043 rows keep NULL.
  const [libraryItem] = await db
    .select({ type: contentLibrary.type })
    .from(contentLibrary)
    .where(eq(contentLibrary.id, libraryItemId))
    .limit(1);

  return db.insert(portalItems).values({
    portalId,
    sourceType: "library",
    contentLibraryId: libraryItemId ?? 0,
    position: nextPosition,
    displayMode: libraryItem ? defaultDisplayModeForType(libraryItem.type) : null,
  }).returning();
}

export async function addPortalSpecificItem(portalId: number, data: PortalSpecificItemData) {
  // R8: filePath must be an existing uploads file; another trip's
  // private document is refused (this trip's own documents are
  // fine). Throws FilePathValidationError before any insert.
  const filePath = data.filePath ?? null;
  const validatedFilePath =
    filePath === null
      ? null
      : await validateUploadsFilePath(filePath, { kind: "portal", portalId });

  const items = await getPortalItems(portalId);
  const nextPosition = items.length > 0 ? Math.max(...items.map((i) => i.position ?? 0)) + 1 : 0;

  return db.insert(portalItems).values({
    portalId,
    sourceType: "portal_specific",
    contentLibraryId: null,
    title: data.title,
    description: data.description ?? null,
    type: data.type,
    category: data.category ?? null,
    filePath: validatedFilePath,
    textContent: data.textContent ?? null,
    displayMode: data.displayMode ?? defaultDisplayModeForType(data.type),
    position: nextPosition,
  }).returning();
}

export async function removePortalItem(itemId: number) {
  return db.delete(portalItems).where(eq(portalItems.id, itemId));
}

export async function updatePortalItemVisibility(
  itemId: number,
  portalId: number,
  isVisible: boolean
) {
  const rows = await db
    .select()
    .from(portalItems)
    .where(and(eq(portalItems.id, itemId), eq(portalItems.portalId, portalId)))
    .limit(1);

  if (!rows[0]) return { ok: false, error: "not_found" as const };

  await db.update(portalItems).set({ isVisible }).where(eq(portalItems.id, itemId));
  return { ok: true as const };
}

/**
 * Is this itinerary hidden from the portal wall (consensus A,
 * 2026-12-03)? An itinerary can carry several wall rows (full /
 * glance / day-by-day views). It counts as hidden only when wall
 * rows exist and EVERY one is hidden — hiding one view while
 * another stays visible keeps the itinerary (and its photos)
 * reachable, and an itinerary with no wall rows at all keeps its
 * pre-A behaviour (served to members via itineraries.portal_id).
 * Used by the uploads route's itinerary tiers and the client
 * itinerary page so Hide closes every route consistently.
 */
export async function isItineraryHiddenFromWall(
  portalId: number,
  itineraryId: number
): Promise<boolean> {
  const rows = await db
    .select({ isVisible: portalItems.isVisible })
    .from(portalItems)
    .where(
      and(
        eq(portalItems.portalId, portalId),
        eq(portalItems.itineraryId, itineraryId)
      )
    );
  return rows.length > 0 && rows.every((r) => !r.isVisible);
}

export async function reorderPortalItems(portalId: number, orderedIds: number[]) {
  for (let i = 0; i < orderedIds.length; i++) {
    await db.update(portalItems)
      .set({ position: i })
      .where(and(eq(portalItems.id, orderedIds[i]), eq(portalItems.portalId, portalId)));
  }
}
