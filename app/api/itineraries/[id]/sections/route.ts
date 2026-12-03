import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getSectionsForItinerary, createSection } from "@/lib/itineraries";
import { CreateSectionSchema } from "@/lib/validation/itinerary";
import { recordSectionSave } from "@/lib/suggestions/record";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const itineraryId = Number(params.id);
  if (!itineraryId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const sections = await getSectionsForItinerary(itineraryId);
  return NextResponse.json({ sections });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const itineraryId = Number(params.id);
  if (!itineraryId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  const parsed = CreateSectionSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.errors }, { status: 400 });

  const result = await createSection(itineraryId, parsed.data, actor);
  // Change-only, allowlisted recording (title/base city only).
  await recordSectionSave(null, {
    title: parsed.data.title,
    baseCity: parsed.data.baseCity ?? null,
  });
  return NextResponse.json({ success: true, section: result[0] });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
