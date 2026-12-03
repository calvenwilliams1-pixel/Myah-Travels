import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { isPublicCertificationFile, isPublicSettingsFile } from "@/lib/welcome-server";
import { validatePortalSession, isPortalSessionCookieName } from "@/lib/portal";
import { isItineraryHiddenFromWall } from "@/lib/portal-items";
import { recordView } from "@/lib/tracking";
import { db } from "@/lib/db";
import { portalItems, contentLibrary, media, portalMembers, posts, guides, reviews, portals, itineraries, itinerarySections, itineraryDays, itinerarySegments, itineraryStays, itineraryBlocks } from "@/drizzle/schema";
import { eq, and, or, isNull, sql, inArray } from "drizzle-orm";
import fs from "fs/promises";
import path from "path";

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain",
};

/**
 * Normalize a stored file reference (portals.hero_image,
 * itinerary_blocks.image_url) to the uploads-relative base path:
 * strip the /api/uploads/ prefix and any derived-variant suffix
 * (-2400/-1100/-320), exactly as the segment/stay tier matches
 * on base path. Returns null for values that cannot be an
 * uploads file (external URLs, static /images assets, traversal)
 * — those never reach this route, so the check fails closed.
 */
function normalizeStoredRef(stored: string | null | undefined): string | null {
  if (!stored) return null;
  let value = stored.trim();
  if (value.startsWith("/api/uploads/")) {
    value = value.slice("/api/uploads/".length);
  }
  if (
    value === "" ||
    value.includes("..") ||
    value.includes("\\") ||
    value.startsWith("/") ||
    value.includes("://")
  ) {
    return null;
  }
  return value.replace(/-(2400|1100|320)\.webp$/, ".webp");
}

/**
 * Every stored form a reference to this file may take: bare
 * relative path and /api/uploads/-prefixed, base path and each
 * derived variant. Block image_url is stored prefixed by the
 * desktop editor (buildPublicUrl) but a pasted or library-picked
 * value can be bare or carry the -1100 form — match them all
 * exactly (no LIKE: suffix/wildcard widening is R4, not a
 * pattern to copy into new tiers).
 */
function storedFormsFor(rel: string): string[] {
  const base = rel.replace(/-(2400|1100|320)\.webp$/, ".webp");
  const rels = new Set<string>([rel, base]);
  if (base.endsWith(".webp")) {
    for (const suffix of ["-2400", "-1100", "-320"]) {
      rels.add(base.replace(/\.webp$/, `${suffix}.webp`));
    }
  }
  const forms: string[] = [];
  for (const r of rels) forms.push(r, `/api/uploads/${r}`);
  return forms;
}

/**
 * Denial response for the portal tiers. A traveller who navigates
 * straight to a hidden or paused file (Download link, old shared
 * URL) gets a friendly page instead of a bare "Forbidden"
 * (consensus A, 2026-12-03). Subresource fetches (img tags, SW
 * precache) keep the plain 403 — the portal SW only caches 200s,
 * so a denial is never stored over a cached copy. Static HTML,
 * nothing interpolated.
 */
function deniedResponse(req: NextRequest, status: 401 | 403 = 403): NextResponse {
  const dest = req.headers.get("sec-fetch-dest");
  const accept = req.headers.get("accept") ?? "";
  const isNavigation =
    dest === "document" ||
    dest === "iframe" ||
    (!dest && accept.includes("text/html"));
  if (!isNavigation) {
    return new NextResponse(status === 401 ? "Unauthorized" : "Forbidden", { status });
  }
  return new NextResponse(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>Not available</title></head>" +
      "<body style=\"font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1rem;text-align:center\">" +
      "<main><h1 style=\"font-size:1.25rem;margin:0 0 .5rem\">This isn't available right now</h1>" +
      "<p style=\"color:#555;margin:0\">Your travel agent may have moved it. Head back to your trip page, or ask them for a fresh link.</p></main>" +
      "</body></html>",
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    }
  );
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { path: string[] } }
) {
  const rel = params.path.join("/");

  // Reject traversal
  if (rel.includes("..") || rel.startsWith("/")) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const abs = path.join(UPLOADS_DIR, rel);

  // Ensure resolved path stays inside UPLOADS_DIR
  const realRoot = path.resolve(UPLOADS_DIR);
  const realFile = path.resolve(abs);
  if (!realFile.startsWith(realRoot + path.sep) && realFile !== realRoot) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // Auth 1 — admin
  const admin = await getCurrentUser();
  const isAdmin = !!admin;

  // Auth 2 — portal sessions (may be needed for portal docs). A
  // browser can hold one session per portal; any of them may be the
  // one that owns the requested file.
  const portalSessions: { portalId: number; memberId: number }[] = [];
  if (!isAdmin) {
    const cookieStore = await cookies();
    for (const cookie of cookieStore.getAll()) {
      if (!isPortalSessionCookieName(cookie.name) || !cookie.value) continue;
      const session = await validatePortalSession(cookie.value);
      if (session) {
        portalSessions.push({
          portalId: session.portalId,
          memberId: session.memberId,
        });
      }
    }
  }

  // Auth 3 — public content. Files referenced by published, non-deleted
  // posts/guides/reviews (block image URLs in the content JSON, featured and
  // header images) are public by definition: the pages that embed them are
  // served to anonymous visitors, so the files must be too. Everything else
  // (portal documents, unreferenced uploads) stays gated behind Auth 1/2.
  // This runs for every non-admin — portal members included. A client
  // signed into their trip portal who browses the public blog must see
  // its photos too; before this, the public tier was skipped whenever a
  // portal cookie was present and members got 403s (wiring audit B2,
  // 2026-11-30).
  let isPublicContent = false;
  if (!isAdmin) {
    const needle = `/api/uploads/${rel}`;
    // Variants (-2400/-1100/-320) are derived from the stored base
    // path, and public post markup references the BASE path in its
    // srcSet — so a variant request must also match on the base
    // needle, exactly as the portal tier below matches on base
    // path. Without this, anonymous visitors got 401s for the
    // -1100 variant of every public post photo (media build,
    // 2026-11-30).
    const baseRel = rel.replace(/-(2400|1100|320)\.webp$/, ".webp");
    const baseNeedle = `/api/uploads/${baseRel}`;
    const referenced = (col: unknown) =>
      sql`(instr(${col}, ${needle}) > 0 OR instr(${col}, ${baseNeedle}) > 0)`;
    const [inPosts, inGuides, inReviews] = await Promise.all([
      db
        .select({ id: posts.id })
        .from(posts)
        .where(
          and(
            eq(posts.status, "published"),
            isNull(posts.deletedAt),
            or(referenced(posts.content), referenced(posts.featuredImage))
          )
        )
        .limit(1),
      db
        .select({ id: guides.id })
        .from(guides)
        .where(
          and(
            eq(guides.status, "published"),
            isNull(guides.deletedAt),
            or(
              referenced(guides.content),
              referenced(guides.featuredImage),
              referenced(guides.headerImage)
            )
          )
        )
        .limit(1),
      db
        .select({ id: reviews.id })
        .from(reviews)
        .where(
          and(
            eq(reviews.status, "published"),
            isNull(reviews.deletedAt),
            or(referenced(reviews.content), referenced(reviews.featuredImage))
          )
        )
        .limit(1),
    ]);
    // Public settings files (the homepage hero photo) are public
    // by definition — the page embedding them is anonymous
    // (welcome editor, 2026-11-30).
    isPublicContent =
      inPosts.length > 0 ||
      inGuides.length > 0 ||
      inReviews.length > 0 ||
      (await isPublicSettingsFile(rel)) ||
      // Certification images render in the public footer.
      (await isPublicCertificationFile(rel));
    // Anonymous visitors get nothing beyond public content.
    // Portal members fall through to the attachment check below,
    // which also allows public content (B2).
    if (portalSessions.length === 0 && !isPublicContent) {
      return deniedResponse(_req, 401);
    }
  }

  // If portal session (not admin), verify this file is attached to
  // one of the portals this browser is signed into.
  let matchedItem: { portalId: number; memberId: number; itemId: number } | null =
    null;
  if (!isAdmin && portalSessions.length > 0) {
    let attached = false;

    for (const session of portalSessions) {
      // Does any VISIBLE portal_items row for this portal reference
      // this exact file? Stored file_path is bare relative
      // ("posts/foo.pdf") from the upload pipelines, or
      // /api/uploads/-prefixed in older/pasted rows — match those
      // stored forms exactly, like the block tier below. (Was LIKE
      // '%<rel>' until bug-hunt pass1-r1 R4: suffix + _/% wildcard
      // widening served unattached files whose names collided with
      // an attached path.) Hide = private (consensus A, 2026-12-03):
      // ALL referencing rows are checked — the same file can be
      // attached by a hidden row and a visible row, and the visible
      // one still grants access (never LIMIT 1 + first-row check).
      const candidates = await db
        .select({ id: portalItems.id, isVisible: portalItems.isVisible })
        .from(portalItems)
        .where(
          and(
            eq(portalItems.portalId, session.portalId),
            inArray(portalItems.filePath, storedFormsFor(rel))
          )
        );
      const visibleCandidate = candidates.find((c) => c.isVisible);
      if (visibleCandidate) {
        attached = true;
        matchedItem = { ...session, itemId: visibleCandidate.id };
        break;
      }

      // Library documents live on the content_library row, not on
      // portal_items — a file Myah uploaded once and attached to this
      // portal must open for its clients too. Exact stored-form match
      // as above (R4 — no LIKE suffix/wildcard widening). Hide =
      // private (consensus A): the attaching portal_items row must
      // be visible; all referencing rows are checked, as above.
      const libraryCandidates = await db
        .select({ id: portalItems.id, isVisible: portalItems.isVisible })
        .from(portalItems)
        .innerJoin(contentLibrary, eq(portalItems.contentLibraryId, contentLibrary.id))
        .where(
          and(
            eq(portalItems.portalId, session.portalId),
            inArray(contentLibrary.filePath, storedFormsFor(rel)),
            // A deleted library document stops being served, even
            // while it is still attached to the portal.
            isNull(contentLibrary.deletedAt)
          )
        );
      const visibleLibraryCandidate = libraryCandidates.find((c) => c.isVisible);
      if (visibleLibraryCandidate) {
        attached = true;
        matchedItem = { ...session, itemId: visibleLibraryCandidate.id };
        break;
      }

      // The portal's hero photo lives on the portals row, not
      // portal_items — the wall renders it for the portal's own
      // clients (HeroBanner), so a member of this portal may
      // fetch it (bug hunt B1, 2026-12-02: custom hero photos
      // 403'd for their own clients). Stored forms vary (bare
      // relative path from desktop/phone, /api/uploads/-prefixed
      // when pasted) — normalize both sides to base path and
      // compare exactly. No isActive check needed here: paused
      // portals never reach this tier — validatePortalSession
      // rejects their sessions outright (consensus A).
      const requestedBase = rel.replace(/-(2400|1100|320)\.webp$/, ".webp");
      const heroRow = await db
        .select({ heroImage: portals.heroImage })
        .from(portals)
        .where(eq(portals.id, session.portalId))
        .limit(1);
      if (heroRow.length > 0) {
        const heroRel = normalizeStoredRef(heroRow[0].heroImage);
        if (heroRel !== null && heroRel === requestedBase) {
          attached = true;
          break;
        }
      }

      // Itinerary card photos live on segment/stay rows, not
      // portal_items. The -1100/-320 variants are derived from the
      // stored 1600 path, so match on the base path. Note: this
      // deliberately never consults media.deleted_at — hiding a
      // photo from the library picker must not break live portals.
      // A soft-deleted itinerary, though, stops serving its photos
      // (bug-hunt pass1-r1 R3: the join matched on portal_id only,
      // so a deleted trip's photos kept serving by direct URL even
      // though the wall already renders the item as missing).
      // Restoring the itinerary (deletedAt cleared) serves again.
      // Hide = private (consensus A): an itinerary whose wall rows
      // are ALL hidden stops serving its photos too — the wall
      // Hide must close every tier, not just portal_items.
      if (rel.startsWith("itinerary-photos/")) {
        const baseRel = rel.replace(/-(2400|1100|320)\.webp$/, ".webp");
        // All hits, no LIMIT 1: the same photo can sit on segments
        // of two itineraries on this portal, one wall-hidden and
        // one visible — the visible reference must still grant.
        const segHits = await db
          .select({ itineraryId: itineraries.id })
          .from(itinerarySegments)
          .innerJoin(itineraryDays, eq(itinerarySegments.dayId, itineraryDays.id))
          .innerJoin(itinerarySections, eq(itineraryDays.sectionId, itinerarySections.id))
          .innerJoin(itineraries, eq(itinerarySections.itineraryId, itineraries.id))
          .where(
            and(
              eq(itineraries.portalId, session.portalId),
              isNull(itineraries.deletedAt),
              eq(itinerarySegments.imagePath, baseRel)
            )
          );
        for (const hit of segHits) {
          if (!(await isItineraryHiddenFromWall(session.portalId, hit.itineraryId))) {
            attached = true;
            break;
          }
        }
        if (attached) break;
        const stayHits = await db
          .select({ itineraryId: itineraries.id })
          .from(itineraryStays)
          .innerJoin(itinerarySections, eq(itineraryStays.sectionId, itinerarySections.id))
          .innerJoin(itineraries, eq(itinerarySections.itineraryId, itineraries.id))
          .where(
            and(
              eq(itineraries.portalId, session.portalId),
              isNull(itineraries.deletedAt),
              eq(itineraryStays.imagePath, baseRel)
            )
          );
        for (const hit of stayHits) {
          if (!(await isItineraryHiddenFromWall(session.portalId, hit.itineraryId))) {
            attached = true;
            break;
          }
        }
        if (attached) break;
      }

      // Itinerary image-block photos live on itinerary_blocks
      // rows (image_url, stored as /api/uploads/<rel> by the
      // desktop block editor; the files land under itinerary/,
      // not itinerary-photos/, so this tier is not prefix-gated
      // like the segment/stay one above). Ownership runs through
      // the itinerary's portal_id — the same rule as segment/
      // stay photos (bug hunt pass 4 B1, 2026-12-02: block
      // photos 403'd for the portal's own clients). Match every
      // stored form exactly. Like the segment/stay tier above, a
      // soft-deleted itinerary stops serving its block photos
      // (pass1-r1 R3, same root); restoring it serves again. Only
      // image blocks carry an image_url, so matching on the
      // reference is the check. Hide = private (consensus A): a
      // wall-hidden itinerary's block photos stop serving too —
      // all hits checked, as in the segment/stay tier above.
      const blockHits = await db
        .select({ itineraryId: itineraries.id })
        .from(itineraryBlocks)
        .innerJoin(itineraries, eq(itineraryBlocks.itineraryId, itineraries.id))
        .where(
          and(
            eq(itineraries.portalId, session.portalId),
            isNull(itineraries.deletedAt),
            inArray(itineraryBlocks.imageUrl, storedFormsFor(rel))
          )
        );
      for (const hit of blockHits) {
        if (!(await isItineraryHiddenFromWall(session.portalId, hit.itineraryId))) {
          attached = true;
          break;
        }
      }
      if (attached) break;
    }

    if (!attached && !isPublicContent) {
      // Not attached to any portal this browser is signed into,
      // and not public content either — denied. Public files
      // (published-post photos, homepage hero) serve to members
      // too (B2); portal-wall privacy is untouched.
      return deniedResponse(_req);
    }
  }

  // Read file
  let data: Buffer;
  try {
    data = await fs.readFile(abs);
  } catch {
    return new NextResponse("Not Found", { status: 404 });
  }

  // Read-tracking fallback: a direct navigation to the file (the
  // Download links) counts as opening the document. Viewer embeds
  // (iframe/image fetches) are covered by the viewer's own beacon
  // and must not double-stamp here, so only document-destination
  // requests stamp. Best-effort: never break file serving.
  if (
    matchedItem &&
    _req.headers.get("sec-fetch-dest") === "document"
  ) {
    try {
      await recordView({
        portalId: matchedItem.portalId,
        memberId: matchedItem.memberId,
        itemKind: "document",
        itemId: matchedItem.itemId,
      });
    } catch {
      // Tracking must never break a download.
    }
  }

  const ext = path.extname(abs).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";

  // Uploaded files are untrusted content served same-origin under
  // admin/portal cookies (clients-on-phone build, 2026-11-30).
  // nosniff stops a browser re-interpreting a file as HTML; only
  // images, PDFs and plain text render inline (the portal document
  // viewer embeds those); everything else downloads. `?download=1`
  // forces a download for inline types too (the phone inquiry
  // detail uses it for PDFs — Android Chrome won't embed them).
  // A sandbox CSP rides along on text and download-bound types;
  // images/PDFs skip it so the shipped PDF viewer keeps working —
  // nosniff + the explicit type map carry those.
  const INLINE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf", ".txt"]);
  const SANDBOX_SKIP = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf"]);
  const forceDownload = _req.nextUrl.searchParams.get("download") === "1";
  const disposition =
    forceDownload || !INLINE_EXTS.has(ext)
      ? `attachment; filename="${path.basename(abs).replace(/["\r\n]/g, "")}"`
      : "inline";

  return new NextResponse(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(data.length),
      "Content-Disposition": disposition,
      "X-Content-Type-Options": "nosniff",
      ...(SANDBOX_SKIP.has(ext)
        ? {}
        : { "Content-Security-Policy": "sandbox" }),
      // Public content keeps its long cache (anyone may fetch it
      // online anyway). Auth-gated files get no-store (bugfix
      // slice E): the portal service worker's Cache Storage must
      // be the only offline copy, or a banned member keeps trip
      // photos in the browser HTTP cache after the SW purge —
      // the SW cannot reach the HTTP cache. Portal members still
      // get fast offline photos via the SW cache; online loads
      // re-fetch.
      "Cache-Control": isPublicContent
        ? rel.startsWith("itinerary-photos/")
          ? "private, max-age=31536000, immutable"
          : "private, max-age=300"
        : "private, no-store",
    },
  });
}
