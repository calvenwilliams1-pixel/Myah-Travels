import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { isPublicCertificationFile, isPublicSettingsFile } from "@/lib/welcome-server";
import { validatePortalSession, isPortalSessionCookieName } from "@/lib/portal";
import { recordView } from "@/lib/tracking";
import { db } from "@/lib/db";
import { portalItems, contentLibrary, media, portalMembers, posts, guides, reviews, itineraries, itinerarySections, itineraryDays, itinerarySegments, itineraryStays } from "@/drizzle/schema";
import { eq, and, like, or, isNull, sql } from "drizzle-orm";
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
      return new NextResponse("Unauthorized", { status: 401 });
    }
  }

  // If portal session (not admin), verify this file is attached to
  // one of the portals this browser is signed into.
  let matchedItem: { portalId: number; memberId: number; itemId: number } | null =
    null;
  if (!isAdmin && portalSessions.length > 0) {
    let attached = false;

    for (const session of portalSessions) {
      // Does any portal_items row for this portal reference this file path?
      // Stored file_path is relative (e.g. "posts/foo.pdf") — match flexibly.
      const candidates = await db
        .select({ id: portalItems.id })
        .from(portalItems)
        .where(
          and(
            eq(portalItems.portalId, session.portalId),
            like(portalItems.filePath, `%${rel}`)
          )
        )
        .limit(1);
      if (candidates.length > 0) {
        attached = true;
        matchedItem = { ...session, itemId: candidates[0].id };
        break;
      }

      // Library documents live on the content_library row, not on
      // portal_items — a file Myah uploaded once and attached to this
      // portal must open for its clients too.
      const libraryCandidates = await db
        .select({ id: portalItems.id })
        .from(portalItems)
        .innerJoin(contentLibrary, eq(portalItems.contentLibraryId, contentLibrary.id))
        .where(
          and(
            eq(portalItems.portalId, session.portalId),
            like(contentLibrary.filePath, `%${rel}`),
            // A deleted library document stops being served, even
            // while it is still attached to the portal.
            isNull(contentLibrary.deletedAt)
          )
        )
        .limit(1);
      if (libraryCandidates.length > 0) {
        attached = true;
        matchedItem = { ...session, itemId: libraryCandidates[0].id };
        break;
      }

      // Itinerary card photos live on segment/stay rows, not
      // portal_items. The -1100/-320 variants are derived from the
      // stored 1600 path, so match on the base path. Note: this
      // deliberately never consults media.deleted_at — hiding a
      // photo from the library picker must not break live portals.
      if (rel.startsWith("itinerary-photos/")) {
        const baseRel = rel.replace(/-(2400|1100|320)\.webp$/, ".webp");
        const segHit = await db
          .select({ id: itinerarySegments.id })
          .from(itinerarySegments)
          .innerJoin(itineraryDays, eq(itinerarySegments.dayId, itineraryDays.id))
          .innerJoin(itinerarySections, eq(itineraryDays.sectionId, itinerarySections.id))
          .innerJoin(itineraries, eq(itinerarySections.itineraryId, itineraries.id))
          .where(
            and(
              eq(itineraries.portalId, session.portalId),
              eq(itinerarySegments.imagePath, baseRel)
            )
          )
          .limit(1);
        if (segHit.length > 0) {
          attached = true;
          break;
        }
        const stayHit = await db
          .select({ id: itineraryStays.id })
          .from(itineraryStays)
          .innerJoin(itinerarySections, eq(itineraryStays.sectionId, itinerarySections.id))
          .innerJoin(itineraries, eq(itinerarySections.itineraryId, itineraries.id))
          .where(
            and(
              eq(itineraries.portalId, session.portalId),
              eq(itineraryStays.imagePath, baseRel)
            )
          )
          .limit(1);
        if (stayHit.length > 0) {
          attached = true;
          break;
        }
      }
    }

    if (!attached && !isPublicContent) {
      // Not attached to any portal this browser is signed into,
      // and not public content either — denied. Public files
      // (published-post photos, homepage hero) serve to members
      // too (B2); portal-wall privacy is untouched.
      return new NextResponse("Forbidden", { status: 403 });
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
      // Itinerary photos have random immutable filenames — cache
      // them hard (still private: the route is auth-gated).
      "Cache-Control": rel.startsWith("itinerary-photos/")
        ? "private, max-age=31536000, immutable"
        : "private, max-age=300",
    },
  });
}
