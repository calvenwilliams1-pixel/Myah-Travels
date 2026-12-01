import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { listRemovedForItinerary } from "@/lib/mobile-api";

// Parity fix slice D: desktop mirror of the phone's "Recently
// removed" list (same tombstones, same 7-day window).
export async function GET(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const itineraryId = Number(params.id);
  if (!itineraryId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const removed = await listRemovedForItinerary(itineraryId);
  return NextResponse.json({ removed });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
