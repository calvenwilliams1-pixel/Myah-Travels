import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateStay, getStayById, getSectionById } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { desktopPatchErrorBody, UpdateStaySchema } from "@/lib/validation/itinerary";
import { recordStaySave } from "@/lib/suggestions/record";
import { db } from "@/lib/db";
import { itineraryStays } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import { snapshotStayTombstoneTx } from "@/lib/mobile-api";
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
  const guard = await guardDesktopItineraryWrite("stay", id, body as Record<string, unknown>);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Validation (Risky fix #7): strict schema mirroring /api/m — unknown
  // fields (incl. mass-assigned ids like sectionId) are a 400, invalid
  // dates/values a 422 with plain words, and nothing is written. Only
  // parsed data ever reaches .set() now.
  const parsed = UpdateStaySchema.safeParse(body);
  if (!parsed.success) {
    const failure = desktopPatchErrorBody(parsed.error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
  // Read the pre-save values first: recording is change-only (the
  // /api/m rule), so it needs the old name/address/kind to move the
  // counts. The editor saves one field at a time, so missing fields
  // fall back to the stored stay — a ship's name is never recorded
  // into the hotel memory. Allowlist: name/address only, never notes.
  const before = await getStayById(id);
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Object.keys(parsed.data).length > 0) {
    try {
      await updateStay(id, parsed.data, actor);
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
    await recordStaySave(
      {
        hotelName: before.hotelName,
        address: before.address,
        kind: before.kind,
        cruiseLine: before.cruiseLine,
        resortBrand: before.resortBrand,
      },
      {
        hotelName: parsed.data.hotelName ?? before.hotelName,
        address: parsed.data.address !== undefined ? parsed.data.address : before.address,
        kind: parsed.data.kind ?? before.kind,
        cruiseLine: parsed.data.cruiseLine !== undefined ? parsed.data.cruiseLine : before.cruiseLine,
        resortBrand: parsed.data.resortBrand !== undefined ? parsed.data.resortBrand : before.resortBrand,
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
  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "itinerary_stay",
    entityId: id,
    details: JSON.stringify({ via: "desktop", label: stay.hotelName }),
  });
  return NextResponse.json({ success: true, tombstoneId });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
