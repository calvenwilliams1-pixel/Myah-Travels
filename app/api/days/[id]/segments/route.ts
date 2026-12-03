import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getSegmentsForDay, createSegment } from "@/lib/itineraries";
import { CreateSegmentSchema } from "@/lib/validation/itinerary";
import { recordSegmentSave } from "@/lib/suggestions/record";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const dayId = Number(params.id);
  if (!dayId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const segments = await getSegmentsForDay(dayId);
  return NextResponse.json({ segments });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const dayId = Number(params.id);
  if (!dayId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  const parsed = CreateSegmentSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.errors }, { status: 400 });

  const result = await createSegment(dayId, parsed.data, actor);
  // Suggestion memory: same change-only, allowlisted recording as
  // /api/m (segment title/location only). Never fails the save.
  await recordSegmentSave(null, {
    title: parsed.data.title,
    location: parsed.data.location ?? null,
  });
  return NextResponse.json({ success: true, segment: result[0] });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
