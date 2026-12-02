import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getItineraryById } from "@/lib/itineraries";
import { getPortalById } from "@/lib/portal";
import {
  ItineraryViewNotFoundError,
  setItineraryView,
} from "@/lib/portal-items/itinerary-views";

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
  const portalIdNum = Number(portalId);
  if (!Number.isInteger(portalIdNum) || portalIdNum <= 0) {
    return NextResponse.json({ error: "portalId required" }, { status: 400 });
  }
  if (viewType !== "glance" && viewType !== "today") {
    return NextResponse.json(
      { error: 'viewType must be "glance" or "today"' },
      { status: 400 }
    );
  }
  if (typeof on !== "boolean") {
    return NextResponse.json({ error: "on must be true or false" }, { status: 400 });
  }

  // Portal-ownership guard (bug-hunt pass1-itinerary R1+R2):
  // mirror /m — the portal must exist and the itinerary must
  // belong to it. Cross-portal or bogus ids are a plain 404 and
  // nothing is written (a bogus portalId used to 500 on the FK).
  const portal = await getPortalById(portalIdNum);
  if (!portal || portal.deletedAt) {
    return NextResponse.json({ error: "Portal not found" }, { status: 404 });
  }
  if (itinerary.portalId !== portalIdNum) {
    return NextResponse.json({ error: "Itinerary not found" }, { status: 404 });
  }

  const result = await setItineraryView(portalIdNum, itineraryId, viewType, on);
  return NextResponse.json({ success: true, viewType, ...result });
 } catch (e) { if (e instanceof ItineraryViewNotFoundError) { return NextResponse.json({ error: e.message }, { status: 404 }); } if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
