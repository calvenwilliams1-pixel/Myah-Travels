import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getSegmentById, duplicateSegment } from "@/lib/itineraries";
import { recordOperation, OPERATION_TYPES } from "@/lib/operations/record";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const original = await getSegmentById(id);
  if (!original) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const copy = await duplicateSegment(id, actor);
  if (!copy) return NextResponse.json({ error: "Duplicate failed" }, { status: 500 });

  recordOperation(OPERATION_TYPES.DUPLICATE_SEGMENT, [copy.id], { sourceId: id });
  return NextResponse.json({ success: true, segment: copy });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
