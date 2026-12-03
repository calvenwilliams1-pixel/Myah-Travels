import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { mobileUndoTombstones } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import { MobileApiError, undoTombstoneComposite } from "@/lib/mobile-api";

// Parity fix slice D: restore a tombstoned segment/stay from the
// desktop editor. Reuses the phone's undo composite verbatim —
// same restore semantics (original ids, legs included).
export async function POST(req: NextRequest, { params }: { params: { id: string; tombstoneId: string } }) { try {
  const user = await requireAuth();
  const actor = { userId: Number(user.id), via: "desktop" as const };
  const itineraryId = Number(params.id);
  const tombstoneId = Number(params.tombstoneId);
  if (!itineraryId || !tombstoneId) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const rows = await db
    .select()
    .from(mobileUndoTombstones)
    .where(eq(mobileUndoTombstones.id, tombstoneId))
    .limit(1);
  if (!rows[0] || rows[0].itineraryId !== itineraryId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const result = db.transaction((tx) => undoTombstoneComposite(tx, tombstoneId, actor));
    return NextResponse.json(result.payload, { status: result.status });
  } catch (err) {
    if (err instanceof MobileApiError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
 } catch (e) { if (e instanceof AuthError) { return NextResponse.json({ error: e.message }, { status: e.status }); } throw e; } }
