import { NextRequest } from "next/server";
import { deleteSegmentComposite, withIdempotency } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Undo for a just-created segment. Idempotent: already-gone converges. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; segmentId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const itineraryId = Number(params.id);
    const segmentId = Number(params.segmentId);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/itineraries/${itineraryId}/segments/${segmentId}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteSegmentComposite(tx, itineraryId, segmentId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
