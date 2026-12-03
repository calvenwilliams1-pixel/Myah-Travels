import { db } from "@/lib/db";
import {
  portals,
  portalMembers,
  portalMagicLinks,
  portalSessions,
  portalItems,
  itineraries,
  notepadEntries,
  portalNotices,
  portalDocuments,
  portalFaqs,
  portalChecklistStates,
  contentLibrary,
  clientAttachments,
  media,
  assets,
  certifications,
  itinerarySegments,
  itineraryStays,
  itineraryBlocks,
  posts,
  guides,
  reviews,
  pages,
  settings,
  templates,
  postVersions,
  revisions,
  mobileUndoTombstones,
  videos,
} from "@/drizzle/schema";
import { eq, and, inArray, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import fs from "fs/promises";
import path from "path";

/**
 * LIKE with the backslash escape character named, and the
 * matching pattern escaper — duplicated from lib/media
 * (Risky fix #52) on purpose: this module is loaded by the
 * daily cron via `tsx scripts/purge-portals.ts`, and
 * lib/media's file-type import is ESM-only, which tsx's CJS
 * loader cannot resolve. Keep the two copies in sync.
 */
function likeEscaped(column: AnySQLiteColumn, pattern: string) {
  return sql`${column} LIKE ${pattern} ESCAPE '\\'`;
}

function escapeLikePattern(q: string): string {
  return q.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

export const VARIANT_SUFFIXES = ["-2400", "-1600", "-1100", "-320"];

/**
 * Normalize any stored form of an uploads path to the relative
 * base path: strips a leading `/api/uploads/` (or `/`) and any
 * derived-variant suffix. Mirrors normalizeMediaPath in lib/media.
 */
export function normalizeRel(input: string): string {
  let p = input.trim();
  p = p.replace(/^\/api\/uploads\//, "");
  p = p.replace(/^\//, "");
  p = p.replace(/-(2400|1600|1100|320)(\.webp)$/, "$2");
  return p;
}

/**
 * Every stored form a reference to this file may take: bare
 * relative path and /api/uploads/-prefixed, base path and each
 * derived variant. Mirrors storedFormsFor in the uploads route
 * and lib/media/validate-file-path.
 */
export function storedFormsFor(base: string): string[] {
  const rels = new Set<string>([base]);
  if (base.endsWith(".webp")) {
    for (const suffix of VARIANT_SUFFIXES) {
      rels.add(base.replace(/\.webp$/, `${suffix}.webp`));
    }
  }
  const forms: string[] = [];
  for (const r of rels) forms.push(r, `/api/uploads/${r}`);
  return forms;
}

/**
 * Is any surviving row still referencing this uploads path?
 *
 * Unlinking is irreversible, so this check is deliberately
 * exhaustive (Risky fix #63, pass4-jobs R7): every column in the
 * schema that can hold an uploads path is consulted. Columns
 * that store a path as the whole value get an exact match
 * against every stored form; JSON/text columns that embed paths
 * (post/guide/review/page content, settings values, template
 * layouts, version/revision snapshots, undo tombstone payloads)
 * get a substring match on the extension-less stem, so any
 * variant form matches. Soft-deleted rows count too — they are
 * restorable, and a restored row pointing at an unlinked file
 * would be broken. The substring direction is conservative:
 * it may keep a file whose stem merely appears in some text,
 * which is the safe way to be wrong.
 *
 * Not consulted, by design: itineraries.themeArt (fixed
 * art-asset ids, never uploads paths), activity-log details
 * and note/email text (prose, not file references), and
 * external-URL columns (instagram/youtube links).
 */
export async function isPathReferenced(base: string): Promise<boolean> {
  const forms = storedFormsFor(base);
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
 * Delete a purged portal's own uploaded files. A file is only
 * unlinked when nothing else references its path — library items
 * are shared across portals and are never touched here.
 */
async function deleteOrphanedPortalFiles(filePaths: string[]): Promise<void> {
  const root = path.resolve(UPLOADS_DIR);
  const seen = new Set<string>();
  for (const raw of filePaths) {
    if (!raw) continue;
    const base = normalizeRel(raw);
    if (!base || seen.has(base)) continue;
    seen.add(base);

    if (await isPathReferenced(base)) continue;

    const rels = [base];
    if (base.endsWith(".webp")) {
      for (const suffix of VARIANT_SUFFIXES) {
        rels.push(base.replace(/\.webp$/, `${suffix}.webp`));
      }
    }
    for (const rel of rels) {
      const abs = path.resolve(path.join(root, rel));
      if (!abs.startsWith(root + path.sep)) continue;
      await fs.unlink(abs).catch(() => {});
    }
  }
}

const DEFAULT_GRACE_DAYS = 90;

interface PurgeResult {
  purged: number;
  keptItineraries: number;
}

/**
 * Computes the effective purge date for a portal.
 * Priority: keep_until (overrides in both directions), else return_date + grace days.
 * Returns null when the portal has no return_date and no keep_until — those
 * are treated as "not eligible for purge" (indefinite retention).
 */
export function computePurgeDate(portal: {
  returnDate: string | null;
  keepUntil: string | null;
}): Date | null {
  if (portal.keepUntil) {
    const d = new Date(portal.keepUntil + "T00:00:00");
    return isNaN(d.getTime()) ? null : d;
  }
  if (portal.returnDate) {
    const d = new Date(portal.returnDate + "T00:00:00");
    if (isNaN(d.getTime())) return null;
    d.setDate(d.getDate() + DEFAULT_GRACE_DAYS);
    return d;
  }
  return null;
}

/**
 * Run the purge job. Finds all soft-deleted-or-expired portals whose
 * effective purge date has passed, and removes them + their dependent
 * portal data while preserving itineraries (detached + archived) and
 * people/notes/trip history.
 */
export async function runPortalPurge(): Promise<PurgeResult> {
  const now = new Date();
  const result: PurgeResult = { purged: 0, keptItineraries: 0 };

  // Fetch all portals that aren't already soft-deleted (we can choose to
  // also purge soft-deleted ones on the same schedule — they're dead anyway).
  const candidates = await db.select().from(portals);

  const toPurge: number[] = [];
  for (const p of candidates) {
    // The promo portal is permanent — never purge it, whatever dates
    // or keep-until it may carry.
    if (p.isPromo) continue;
    const purgeDate = computePurgeDate({
      returnDate: p.returnDate,
      keepUntil: p.keepUntil ?? null,
    });
    if (!purgeDate) continue;
    if (purgeDate <= now) {
      toPurge.push(p.id);
    }
  }

  if (toPurge.length === 0) return result;

  for (const portalId of toPurge) {
    // This portal's own uploaded files: portal-specific items
    // (library files are shared and stay) and its uploaded
    // documents. Documents land flat in portal-documents/ with
    // ownership only in the row, so their paths must be
    // collected here, before the rows go. Unlinked after the
    // transaction, only if nothing else references them.
    const ownItems = await db
      .select({ filePath: portalItems.filePath })
      .from(portalItems)
      .where(and(eq(portalItems.portalId, portalId), eq(portalItems.sourceType, "portal_specific")));
    const ownDocs = await db
      .select({ filePath: portalDocuments.filePath })
      .from(portalDocuments)
      .where(eq(portalDocuments.portalId, portalId));
    const ownFiles = [...ownItems, ...ownDocs]
      .map((i) => i.filePath)
      .filter((p): p is string => !!p);

    // Everything in one transaction: delete, detach itineraries, keep people.
    db.transaction((tx) => {
      // 1. Detach + archive itineraries before deleting the portal
      const itinerariesForPortal = tx
        .select({ id: itineraries.id })
        .from(itineraries)
        .where(eq(itineraries.portalId, portalId))
        .all();

      for (const it of itinerariesForPortal) {
        tx.update(itineraries)
          .set({ portalId: null, isArchived: true })
          .where(eq(itineraries.id, it.id))
          .run();
        result.keptItineraries++;
      }

      // 2. Delete portal-level content that doesn't cascade
      tx.delete(portalItems).where(eq(portalItems.portalId, portalId)).run();
      tx.delete(portalNotices).where(eq(portalNotices.portalId, portalId)).run();
      tx.delete(portalDocuments).where(eq(portalDocuments.portalId, portalId)).run();
      tx.delete(portalFaqs).where(eq(portalFaqs.portalId, portalId)).run();
      tx.delete(portalChecklistStates).where(eq(portalChecklistStates.portalId, portalId)).run();
      tx.delete(notepadEntries).where(eq(notepadEntries.portalId, portalId)).run();
      tx.delete(portalSessions).where(eq(portalSessions.portalId, portalId)).run();
      tx.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId)).run();

      // 3. Delete portal members — but preserve person_id relationships.
      //    portal_members are portal-scoped; the person record survives.
      tx.delete(portalMembers).where(eq(portalMembers.portalId, portalId)).run();

      // 4. Delete the portal itself
      tx.delete(portals).where(eq(portals.id, portalId)).run();

      result.purged++;
    });

    await deleteOrphanedPortalFiles(ownFiles);
  }

  return result;
}

/**
 * Preview which portals would purge on the next run. Doesn't mutate.
 */
export async function previewPurge(): Promise<
  Array<{ id: number; name: string; returnDate: string | null; keepUntil: string | null; purgeDate: string }>
> {
  const now = new Date();
  const all = await db.select().from(portals);
  const result: Array<{ id: number; name: string; returnDate: string | null; keepUntil: string | null; purgeDate: string }> = [];

  for (const p of all) {
    // Match the real purge: the promo portal is never purged.
    if (p.isPromo) continue;
    const purgeDate = computePurgeDate({ returnDate: p.returnDate, keepUntil: p.keepUntil ?? null });
    if (!purgeDate) continue;
    if (purgeDate <= now) {
      result.push({
        id: p.id,
        name: p.name,
        returnDate: p.returnDate ?? null,
        keepUntil: p.keepUntil ?? null,
        purgeDate: purgeDate.toISOString().slice(0, 10),
      });
    }
  }
  return result;
}
