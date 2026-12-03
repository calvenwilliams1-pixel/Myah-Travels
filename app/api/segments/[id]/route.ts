import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateSegment, getSegmentById, getDayById, getSectionById } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { desktopPatchErrorBody, UpdateSegmentSchema } from "@/lib/validation/itinerary";
import { recordSegmentSave } from "@/lib/suggestions/record";
import { db } from "@/lib/db";
import { itinerarySegments } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import { snapshotSegmentTombstoneTx } from "@/lib/mobile-api";
import { logActivity } from "@/lib/logging";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 400 });
  }
  // Conflict guard (Risky fix #1): a save based on a stale revision is
  // rejected instead of silently overwriting a phone edit. Strips
  // expectedRevision from the body before it reaches the write.
  const guard = await guardDesktopItineraryWrite("segment", id, body as Record<string, unknown>);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Validation (Risky fix #7): strict schema mirroring /api/m — unknown
  // fields (incl. mass-assigned ids like dayId) are a 400, invalid
  // times/values a 422 with plain words, and nothing is written. Only
  // parsed data ever reaches .set() now.
  const parsed = UpdateSegmentSchema.safeParse(body);
  if (!parsed.success) {
    const failure = desktopPatchErrorBody(parsed.error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
  // Change-only recording (the /api/m rule): read pre-save values,
  // then record the effective title/location. Allowlist only —
  // never descriptions. recordSegmentSave swallows its failures.
  const before = await getSegmentById(id);
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Object.keys(parsed.data).length > 0) {
    try {
      await updateSegment(id, parsed.data, actor);
    } catch (err) {
      // A well-formed photo path that never came through the upload
      // pipeline is a validation failure, not a server error.
      if (err instanceof Error && err.message === "Invalid photo path") {
        return NextResponse.json(
          { error: "That photo could not be saved. Please try again." },
          { status: 422 }
        );
      }
      throw err;
    }
    await recordSegmentSave(
      { title: before.title, location: before.location },
      {
        title: parsed.data.title ?? before.title,
        location: parsed.data.location !== undefined ? parsed.data.location : before.location,
      }
    );
  }
  return NextResponse.json({
    success: true,
    itineraryRevision: guard.itineraryId
      ? await readItineraryRevision(guard.itineraryId)
      : undefined,
  });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  // Parity fix slice D: desktop deletes snapshot a tombstone first
  // (same 7-day restore as the phone). The snapshot and the delete
  // land in one transaction so a failure never loses the item.
  const segment = await getSegmentById(id);
  if (!segment) return NextResponse.json({ success: true, tombstoneId: null });
  const day = await getDayById(segment.dayId);
  const section = day ? await getSectionById(day.sectionId) : null;
  const tombstoneId = db.transaction((tx) => {
    const tid = section
      ? snapshotSegmentTombstoneTx(tx, section.itineraryId, segment)
      : null;
    tx.delete(itinerarySegments).where(eq(itinerarySegments.id, id)).run();
    return tid;
  });
  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "itinerary_segment",
    entityId: id,
    details: JSON.stringify({ via: "desktop", label: segment.title }),
  });
  return NextResponse.json({ success: true, tombstoneId });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
