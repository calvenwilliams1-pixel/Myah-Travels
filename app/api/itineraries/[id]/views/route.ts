import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getItineraryById } from "@/lib/itineraries";
import { setItineraryView } from "@/lib/portal-items/itinerary-views";

/**
 * Desktop At a Glance / Day by Day toggle (parity fix slice C).
 * Body: { portalId, viewType: "glance" | "today", on: boolean }.
 * On = attach-or-unhide; off = hide. Idempotent (unlike the legacy
 * attach endpoint, which 409s on duplicates).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const itineraryId = Number(params.id);
  if (!itineraryId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const itinerary = await getItineraryById(itineraryId);
  if (!itinerary) return NextResponse.json({ error: "Itinerary not found" }, { status: 404 });

  const body = await req.json();
  const { portalId, viewType, on } = body ?? {};
  if (!portalId) return NextResponse.json({ error: "portalId required" }, { status: 400 });
  if (viewType !== "glance" && viewType !== "today") {
    return NextResponse.json(
      { error: 'viewType must be "glance" or "today"' },
      { status: 400 }
    );
  }
  if (typeof on !== "boolean") {
    return NextResponse.json({ error: "on must be true or false" }, { status: 400 });
  }

  const result = await setItineraryView(portalId, itineraryId, viewType, on);
  return NextResponse.json({ success: true, viewType, ...result });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
