import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateDay, deleteDay, getDayById } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { desktopPatchErrorBody, UpdateDaySchema } from "@/lib/validation/itinerary";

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
  const guard = await guardDesktopItineraryWrite("day", id, body as Record<string, unknown>);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  // Validation (Risky fix #7): strict schema — unknown fields are a
  // 400, impossible dates a 422 with plain words.
  const parsed = UpdateDaySchema.safeParse(body);
  if (!parsed.success) {
    const failure = desktopPatchErrorBody(parsed.error);
    return NextResponse.json(failure.body, { status: failure.status });
  }

  const before = await getDayById(id);
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    if (Object.keys(parsed.data).length > 0) {
      await updateDay(id, parsed.data, actor);
    }
    return NextResponse.json({
      success: true,
      itineraryRevision: guard.itineraryId
        ? await readItineraryRevision(guard.itineraryId)
        : undefined,
    });
  } catch (err) { if (err instanceof AuthError) { return NextResponse.json({ error: err.message }, { status: err.status }); }
    const message = err instanceof Error ? err.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 409 });
  }
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  await deleteDay(id, actor);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
