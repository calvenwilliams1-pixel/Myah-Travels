import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { getItineraryById } from "@/lib/itineraries";
import { getBlockById, updateBlock, deleteBlock } from "@/lib/itineraries/blocks";
import { desktopPatchErrorBody, UpdateItineraryBlockSchema } from "@/lib/validation/itinerary";

export async function PATCH(req: NextRequest, { params }: { params: { blockId: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const blockId = Number(params.blockId);
  if (!blockId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  // Ownership: block -> itinerary must exist
  const existing = await getBlockById(blockId);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const itinerary = await getItineraryById(existing.itineraryId);
  if (!itinerary) return NextResponse.json({ error: "Itinerary not found" }, { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 400 });
  }
  // Validation (Risky fix #7): strict schema — unknown fields are a
  // 400, invalid values a 422 with plain words.
  const parsed = UpdateItineraryBlockSchema.safeParse(body);
  if (!parsed.success) {
    const failure = desktopPatchErrorBody(parsed.error);
    return NextResponse.json(failure.body, { status: failure.status });
  }

  const block = Object.keys(parsed.data).length > 0
    ? await updateBlock(blockId, parsed.data, actor)
    : existing;
  return NextResponse.json({ success: true, block });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }

export async function DELETE(req: NextRequest, { params }: { params: { blockId: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const blockId = Number(params.blockId);
  if (!blockId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const existing = await getBlockById(blockId);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const itinerary = await getItineraryById(existing.itineraryId);
  if (!itinerary) return NextResponse.json({ error: "Itinerary not found" }, { status: 403 });

  await deleteBlock(blockId, actor);
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
