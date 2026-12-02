import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { deleteEntityIfStale } from "@/lib/suggestions/entities";

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) { try {
  await requireAuth();
  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  // Stale-cleanup delete (parity with /m prune, pass1-booking R7):
  // only rows still meeting the stale rule are removed. An entity
  // used again after the list loaded is kept, not deleted.
  const removed = await deleteEntityIfStale(id);
  if (!removed) return NextResponse.json({ error: "That suggestion is no longer stale, so it was kept." }, { status: 409 });
  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
