import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { updateSection, deleteSection, getSectionById } from "@/lib/itineraries";
import {
  guardDesktopItineraryWrite,
  readItineraryRevision,
  staleEditResponse,
} from "@/lib/itineraries/conflict";
import { UpdateSectionSchema } from "@/lib/validation/itinerary";
import { recordSectionSave } from "@/lib/suggestions/record";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const body = await req.json();
  // Conflict guard (Risky fix #1): a save based on a stale revision is
  // rejected instead of silently overwriting a phone edit. Runs before
  // schema parsing so expectedRevision is stripped from the body.
  const guard = await guardDesktopItineraryWrite("section", id, body);
  if (!guard.ok) return NextResponse.json(staleEditResponse(guard.currentRevision), { status: 409 });
  const parsed = UpdateSectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
  }

  const before = await getSectionById(id);
  await updateSection(id, parsed.data);
  await recordSectionSave(
    before ? { title: before.title, baseCity: before.baseCity } : null,
    {
      title: parsed.data.title ?? before?.title,
      baseCity: parsed.data.baseCity !== undefined ? parsed.data.baseCity : before?.baseCity,
    }
  );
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

  await deleteSection(id);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
