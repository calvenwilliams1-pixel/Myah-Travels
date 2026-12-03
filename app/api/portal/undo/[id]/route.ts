import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { undoTombstoneComposite, withIdempotency } from "@/lib/mobile-api";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/** Bring back a document removed from the desktop (same tombstones as the phone). */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);
    const tombstoneId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/portal/undo/${tombstoneId}`,
      userId: Number(user.id),
      body: {},
      execute: (tx) => undoTombstoneComposite(tx, tombstoneId, { userId: Number(user.id), via: "desktop" }),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}
