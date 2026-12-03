import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getFullItinerary, getItineraryById, updateItinerary, softDeleteItinerary } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { getPortalById } from "@/lib/portal";
import { desktopPatchErrorBody, UpdateItinerarySchema } from "@/lib/validation/itinerary";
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
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 400 });
  }
  // Conflict guard (Risky fix #1): a save based on a stale revision is
  // rejected instead of silently overwriting a phone edit. Runs before
  // schema parsing so expectedRevision is stripped from the body.
  const guard = await guardDesktopItineraryWrite("itinerary", id, body as Record<string, unknown>);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Validation (Risky fix #7): strict schema mirroring /api/m — unknown
  // fields (incl. portalId/revision) are a 400, invalid values a 422.
  const parsed = UpdateItinerarySchema.safeParse(body);
  if (!parsed.success) {
    const failure = desktopPatchErrorBody(parsed.error);
    return NextResponse.json(failure.body, { status: failure.status });
  }

  const before = await getItineraryById(id);
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Object.keys(parsed.data).length > 0) {
    await updateItinerary(id, parsed.data, actor);
  }
  return NextResponse.json({
    success: true,
    itineraryRevision: guard.itineraryId
      ? await readItineraryRevision(guard.itineraryId)
      : undefined,
  });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  await softDeleteItinerary(id, actor);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
