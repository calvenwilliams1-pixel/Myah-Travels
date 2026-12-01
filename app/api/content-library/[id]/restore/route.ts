import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { restoreLibraryItem } from "@/lib/content-library";

/** Undo a library delete (desktop parity with the phone's Undo toast). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) { try {
  const user = await requireAuth();

  const id = Number(params.id);
  if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  await restoreLibraryItem(id);

  return NextResponse.json({ success: true });
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
