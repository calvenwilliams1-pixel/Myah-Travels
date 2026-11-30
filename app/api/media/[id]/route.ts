import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { and, eq, isNull } from "drizzle-orm";
import {
  PHOTO_FOLDER,
  isPhotoCategory,
} from "@/lib/itinerary-photos-shared";
import { hideItineraryPhoto, setItineraryPhotoCategory } from "@/lib/media";

/**
 * Update one media row. Accepted fields (any combination):
 * - isLibrary: boolean — post-editor library star (unchanged).
 * - category: photo-library category slug (itinerary photos only).
 * - hidden: true — hide an itinerary photo from the library picker
 *   (soft-delete; the file and any segment/stay references keep
 *   working). Itinerary photos only.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) { try {
  try {
    await requireAuth();

    const id = parseInt(params.id, 10);
    if (isNaN(id)) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch (authErr) { if (authErr instanceof AuthError) { return NextResponse.json({ error: authErr.message }, { status: authErr.status }); } 
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const hasIsLibrary = typeof body?.isLibrary === "boolean";
    const hasCategory = body?.category !== undefined;
    const hasHidden = body?.hidden !== undefined;
    if (!hasIsLibrary && !hasCategory && !hasHidden) {
      return NextResponse.json(
        { error: "Nothing to update" },
        { status: 400 }
      );
    }
    if (hasCategory && !isPhotoCategory(body.category)) {
      return NextResponse.json(
        { error: "Unknown category" },
        { status: 400 }
      );
    }
    if (hasHidden && body.hidden !== true) {
      return NextResponse.json(
        { error: "hidden must be true" },
        { status: 400 }
      );
    }

    const existing = await db
      .select({ id: media.id, folder: media.folder })
      .from(media)
      .where(and(eq(media.id, id), isNull(media.deletedAt)))
      .limit(1);

    if (existing.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const isItineraryPhoto = existing[0].folder === PHOTO_FOLDER;
    if ((hasCategory || hasHidden) && !isItineraryPhoto) {
      return NextResponse.json(
        { error: "Categories only apply to itinerary photos" },
        { status: 400 }
      );
    }

    const result: Record<string, unknown> = { id };

    if (hasIsLibrary) {
      await db
        .update(media)
        .set({ isLibrary: body.isLibrary })
        .where(eq(media.id, id));
      result.isLibrary = body.isLibrary;
    }
    if (hasCategory) {
      await setItineraryPhotoCategory(id, body.category);
      result.category = body.category;
    }
    if (hasHidden) {
      await hideItineraryPhoto(id);
      result.hidden = true;
    }

    return NextResponse.json(result);
  } catch (error) { if (error instanceof AuthError) { return NextResponse.json({ error: error.message }, { status: error.status }); } 
    console.error("PATCH /api/media/[id] failed:", error);
    return NextResponse.json({ error: "Failed to update media" }, { status: 500 });
  }
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
