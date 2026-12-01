import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import { PHOTO_FOLDER } from "@/lib/itinerary-photos-shared";
import { portalApiError } from "@/lib/portal/api-errors";
import { MobileApiError } from "@/lib/mobile-api";
import {
  MAX_ALT_POINTS,
  MAX_CAPTION_POINTS,
  cleanAltText,
  cleanCaption,
  parsePatchMedia,
  patchMediaComposite,
} from "@/lib/mobile-api/media";
import { codePointLength } from "@/lib/welcome";
import { logActivity } from "@/lib/logging";

/**
 * Update one media row (parity pass, 2026-12-01). Itinerary photos
 * delegate to the phone's patchMediaComposite — caption (label),
 * altText, category, hidden (hide AND bring back), hashtags — so
 * desktop and phone share one rulebook. Other files accept
 * caption/altText with the same cleaning and caps. isLibrary (the
 * retired star) is still accepted so old clients don't break.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const id = parseInt(params.id, 10);
  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const existing = await db
    .select({ id: media.id, folder: media.folder })
    .from(media)
    .where(eq(media.id, id))
    .limit(1);
  if (existing.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const result: Record<string, unknown> = { id };

  if (typeof body?.isLibrary === "boolean") {
    await db.update(media).set({ isLibrary: body.isLibrary }).where(eq(media.id, id));
    result.isLibrary = body.isLibrary;
  }

  const { isLibrary: _ignored, ...patch } = body ?? {};
  if (Object.keys(patch).length === 0) {
    if (result.isLibrary === undefined) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }
    return NextResponse.json(result);
  }

  try {
    if (existing[0].folder === PHOTO_FOLDER) {
      const input = parsePatchMedia(patch);
      const out = db.transaction((tx) =>
        patchMediaComposite(tx, id, input, Number(user.id))
      );
      return NextResponse.json({ ...result, ...(out.payload as object) }, { status: out.status });
    }

    // Non-photo-library files: label + description only.
    const allowed = ["caption", "altText"];
    const extra = Object.keys(patch).filter((k) => !allowed.includes(k));
    if (extra.length > 0) {
      return NextResponse.json(
        { error: "Categories, hiding and hashtags only apply to itinerary photos" },
        { status: 400 }
      );
    }
    const updates: { caption?: string | null; altText?: string | null } = {};
    if (patch.caption !== undefined) {
      if (patch.caption !== null && typeof patch.caption !== "string") {
        return NextResponse.json({ error: "That doesn't look right." }, { status: 400 });
      }
      const cleaned = cleanCaption(patch.caption);
      if (cleaned !== null && codePointLength(cleaned) > MAX_CAPTION_POINTS) {
        return NextResponse.json(
          { error: "That label is too long. Keep it short." },
          { status: 400 }
        );
      }
      updates.caption = cleaned;
    }
    if (patch.altText !== undefined) {
      if (patch.altText !== null && typeof patch.altText !== "string") {
        return NextResponse.json({ error: "That doesn't look right." }, { status: 400 });
      }
      const cleaned = cleanAltText(patch.altText);
      if (cleaned !== null && codePointLength(cleaned) > MAX_ALT_POINTS) {
        return NextResponse.json(
          { error: "That description is too long." },
          { status: 400 }
        );
      }
      updates.altText = cleaned;
    }
    if (Object.keys(updates).length > 0) {
      await db.update(media).set(updates).where(eq(media.id, id));
      await logActivity({
        userId: Number(user.id),
        actionType: "update",
        entityType: "media",
        entityId: id,
        details: JSON.stringify({ via: "desktop", changes: Object.keys(updates) }),
      });
    }
    return NextResponse.json({ ...result, ...updates });
  } catch (error) {
    if (error instanceof MobileApiError) return portalApiError(error);
    console.error("PATCH /api/media/[id] failed:", error);
    return NextResponse.json({ error: "Failed to update media" }, { status: 500 });
  }
}
