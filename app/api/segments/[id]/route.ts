import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateSegment, getSegmentById, getDayById, getSectionById } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { recordSegmentSave } from "@/lib/suggestions/record";
import { db } from "@/lib/db";
import { itinerarySegments } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import { snapshotSegmentTombstoneTx } from "@/lib/mobile-api";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  // Conflict guard (Risky fix #1): a save based on a stale revision is
  // rejected instead of silently overwriting a phone edit. Strips
  // expectedRevision from the body before it reaches the write.
  const guard = await guardDesktopItineraryWrite("segment", id, body);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Change-only recording (the /api/m rule): read pre-save values,
  // then record the effective title/location. Allowlist only —
  // never descriptions. recordSegmentSave swallows its failures.
  const before = await getSegmentById(id);
  await updateSegment(id, body);
  await recordSegmentSave(
    before ? { title: before.title, location: before.location } : null,
    {
      title: body.title ?? before?.title,
      location: body.location !== undefined ? body.location : before?.location,
    }
  );
  return NextResponse.json({
    success: true,
    itineraryRevision: guard.itineraryId
      ? await readItineraryRevision(guard.itineraryId)
      : undefined,
  });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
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
  return NextResponse.json({ success: true, tombstoneId });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
