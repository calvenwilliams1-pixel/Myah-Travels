import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateStay, deleteStay, getStayById } from "@/lib/itineraries";
import { recordStaySave } from "@/lib/suggestions/record";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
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
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  await deleteStay(id);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
