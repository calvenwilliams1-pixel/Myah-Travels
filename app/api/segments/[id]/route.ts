import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateSegment, deleteSegment, getSegmentById } from "@/lib/itineraries";
import { recordSegmentSave } from "@/lib/suggestions/record";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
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
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  await deleteSegment(id);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
