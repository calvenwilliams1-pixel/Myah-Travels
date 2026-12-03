import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getStaysForSection, createStay } from "@/lib/itineraries";
import { CreateStaySchema } from "@/lib/validation/itinerary";
import { recordStaySave } from "@/lib/suggestions/record";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const sectionId = Number(params.id);
  if (!sectionId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const stays = await getStaysForSection(sectionId);
  return NextResponse.json({ stays });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const sectionId = Number(params.id);
  if (!sectionId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  const parsed = CreateStaySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.errors }, { status: 400 });

  const result = await createStay(sectionId, parsed.data, actor);
  // Suggestion memory: same change-only, allowlisted recording as
  // /api/m (stay name/address + catalog cruise line/resort brand,
  // never notes). recordStaySave swallows its own failures, so it
  // can never fail the save.
  await recordStaySave(null, {
    hotelName: parsed.data.hotelName,
    address: parsed.data.address ?? null,
    kind: parsed.data.kind ?? null,
    cruiseLine: parsed.data.cruiseLine ?? null,
    resortBrand: parsed.data.resortBrand ?? null,
  });
  return NextResponse.json({ success: true, stay: result[0] });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
