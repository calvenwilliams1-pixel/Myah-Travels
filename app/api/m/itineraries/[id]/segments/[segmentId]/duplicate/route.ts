import { NextRequest } from "next/server";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { duplicateSegmentComposite } from "@/lib/mobile-api/itinerary-tools";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Duplicate a plan item on the same day (desktop Duplicate). */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string; segmentId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const itineraryId = Number(params.id);
    const segmentId = Number(params.segmentId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/itineraries/${itineraryId}/segments/${segmentId}/duplicate`,
      userId: user.id,
      body: {},
      execute: () => duplicateSegmentComposite(itineraryId, segmentId, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
