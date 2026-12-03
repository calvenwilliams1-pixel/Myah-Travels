import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { and, isNull, like, desc, eq, sql } from "drizzle-orm";
import { likeEscaped, listItineraryPhotos, listLogoCandidates } from "@/lib/media";

function escapeLike(q: string): string {
  return q.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export async function GET(req: NextRequest) { try {
  try {
    await requireAuth();

    const url = new URL(req.url);

    // Logo candidates for the settings logo picker (parity pass,
    // 2026-12-01): same allowlist as the phone's ?logo=1.
    if (url.searchParams.get("logo") === "1") {
      const items = await listLogoCandidates();
      return NextResponse.json({ items });
    }

    // Saved-photo library for itinerary editors (migration 0041):
    // category chips + caption search + keyset pagination. Separate
    // response shape from the post-editor scopes below, which are
    // unchanged.
    if (url.searchParams.get("scope") === "itinerary") {
      const limitRaw = parseInt(url.searchParams.get("limit") || "24", 10);
      const cursorRaw = url.searchParams.get("cursor");
      const cursor = cursorRaw ? parseInt(cursorRaw, 10) : null;
      const result = await listItineraryPhotos({
        category: url.searchParams.get("category"),
        q: url.searchParams.get("q"),
        limit: isNaN(limitRaw) ? 24 : limitRaw,
        cursor: cursor !== null && !isNaN(cursor) ? cursor : null,
        property: url.searchParams.get("property"),
      });
      return NextResponse.json(result);
    }

    const scope = url.searchParams.get("scope") === "all" ? "all" : "library";
    const q = url.searchParams.get("q") || "";
    const limitRaw = parseInt(url.searchParams.get("limit") || "24", 10);
    const limit = Math.min(Math.max(1, isNaN(limitRaw) ? 24 : limitRaw), 48);
    const offsetRaw = parseInt(url.searchParams.get("offset") || "0", 10);
    const offset = Math.max(0, isNaN(offsetRaw) ? 0 : offsetRaw);

    const conditions = [
      isNull(media.deletedAt),
      like(media.fileType, "image/%"),
    ];
    if (scope === "library") {
      conditions.push(eq(media.isLibrary, true));
    }
    if (q) {
      conditions.push(likeEscaped(media.fileName, `%${escapeLike(q)}%`));
    }
    const where = and(...conditions);

    const items = await db
      .select({
        id: media.id,
        filePath: media.filePath,
        fileName: media.fileName,
        fileType: media.fileType,
        fileSize: media.fileSize,
        altText: media.altText,
        caption: media.caption,
        isLibrary: media.isLibrary,
        uploadedAt: media.uploadedAt,
      })
      .from(media)
      .where(where)
      .orderBy(desc(media.uploadedAt))
      .limit(limit)
      .offset(offset);

    const totalResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(media)
      .where(where);
    const total = Number(totalResult[0]?.count ?? 0);

    return NextResponse.json({ items, total });
  } catch (error) { if (error instanceof AuthError) { return NextResponse.json({ error: error.message }, { status: error.status }); } 
    console.error("GET /api/media failed:", error);
    return NextResponse.json({ error: "Failed to list media" }, { status: 500 });
  }
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
