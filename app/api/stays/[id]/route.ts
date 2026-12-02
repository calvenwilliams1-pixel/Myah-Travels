import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateStay, getStayById, getSectionById } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { recordStaySave } from "@/lib/suggestions/record";
import { db } from "@/lib/db";
import { itineraryStays } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import { snapshotStayTombstoneTx } from "@/lib/mobile-api";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  // Conflict guard (Risky fix #1): a save based on a stale revision is
  // rejected instead of silently overwriting a phone edit. Strips
  // expectedRevision from the body before it reaches the write.
  const guard = await guardDesktopItineraryWrite("stay", id, body);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Read the pre-save values first: recording is change-only (the
  // /api/m rule), so it needs the old name/address/kind to move the
  // counts. The editor saves one field at a time, so missing fields
  // fall back to the stored stay — a ship's name is never recorded
  // into the hotel memory. Allowlist: name/address only, never notes.
  const before = await getStayById(id);
  await updateStay(id, body);
  await recordStaySave(
    before
      ? { hotelName: before.hotelName, address: before.address, kind: before.kind }
      : null,
    {
      hotelName: body.hotelName ?? before?.hotelName,
      address: body.address !== undefined ? body.address : before?.address,
      kind: body.kind ?? before?.kind,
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

  // Parity fix slice D: snapshot a tombstone first (same 7-day
  // restore as the phone), atomically with the delete.
  const stay = await getStayById(id);
  if (!stay) return NextResponse.json({ success: true, tombstoneId: null });
  const section = await getSectionById(stay.sectionId);
  const tombstoneId = db.transaction((tx) => {
    const tid = section
      ? snapshotStayTombstoneTx(tx, section.itineraryId, stay)
      : null;
    tx.delete(itineraryStays).where(eq(itineraryStays.id, id)).run();
    return tid;
  });
  return NextResponse.json({ success: true, tombstoneId });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
