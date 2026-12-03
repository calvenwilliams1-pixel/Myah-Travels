import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateLeg, deleteLeg, getLegById } from "@/lib/itineraries/travelLegs";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { desktopPatchErrorBody, UpdateLegSchema } from "@/lib/validation/itinerary";
import { recordLegFields } from "@/lib/suggestions/record";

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
  const guard = await guardDesktopItineraryWrite("leg", id, body as Record<string, unknown>);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Validation (Risky fix #7): strict schema — unknown fields are a
  // 400, impossible datetimes/timezones a 422 with plain words.
  const parsed = UpdateLegSchema.safeParse(body);
  if (!parsed.success) {
    const failure = desktopPatchErrorBody(parsed.error);
    return NextResponse.json(failure.body, { status: failure.status });
  }

  const before = await getLegById(id);
  if (!before) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  let leg = before;
  if (Object.keys(parsed.data).length > 0) {
    const result = await updateLeg(id, parsed.data, actor);
    if (result.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    leg = result[0];
    void recordLegFields({
      travelMode: leg.travelMode,
      origin: parsed.data.origin,
      destination: parsed.data.destination,
      operator: parsed.data.operator,
      identifier: parsed.data.identifier,
    });
  }
  return NextResponse.json({
    success: true,
    leg,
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

  const result = await deleteLeg(id, actor);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
