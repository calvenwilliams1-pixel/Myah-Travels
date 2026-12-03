import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getSectionsForItinerary, reorderSections } from "@/lib/itineraries";

// Parity fix slice D: section reorder for the desktop editor
// (the phone got it in the same slice; one shared writer).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const itineraryId = Number(params.id);
  if (!itineraryId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const orderedIds = body?.orderedIds;
  if (!Array.isArray(orderedIds) || !orderedIds.every((n: unknown) => Number.isInteger(n))) {
    return NextResponse.json({ error: "orderedIds required" }, { status: 400 });
  }

  const result = await reorderSections(itineraryId, orderedIds as number[], actor);
  if (!result) {
    return NextResponse.json({ error: "Section list is stale — reload and try again." }, { status: 409 });
  }
  const sections = await getSectionsForItinerary(itineraryId);
  return NextResponse.json({ success: true, sections });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
