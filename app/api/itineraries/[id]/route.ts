import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getFullItinerary, updateItinerary, softDeleteItinerary } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { getPortalById } from "@/lib/portal";
import { UpdateItinerarySchema } from "@/lib/validation/itinerary";
import { themePacksEnabled } from "@/lib/theme/packs";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const itinerary = await getFullItinerary(id);
  if (!itinerary) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const portal = itinerary.portalId ? await getPortalById(itinerary.portalId) : null;

  return NextResponse.json({
    itinerary,
    themePacksEnabled: themePacksEnabled(),
    portal: portal
      ? {
          id: portal.id,
          name: portal.name,
          slug: portal.slug,
          departureDate: portal.departureDate,
          returnDate: portal.returnDate,
        }
      : null,
  });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  // Conflict guard (Risky fix #1): a save based on a stale revision is
  // rejected instead of silently overwriting a phone edit. Runs before
  // schema parsing so expectedRevision is stripped from the body.
  const guard = await guardDesktopItineraryWrite("itinerary", id, body);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  const parsed = UpdateItinerarySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.errors }, { status: 400 });

  await updateItinerary(id, parsed.data);
  return NextResponse.json({
    success: true,
    itineraryRevision: guard.itineraryId
      ? await readItineraryRevision(guard.itineraryId)
      : undefined,
  });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  await softDeleteItinerary(id);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
