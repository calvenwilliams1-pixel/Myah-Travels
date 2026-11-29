import { NextRequest } from "next/server";
import {
  MobileApiError,
  createSegmentComposite,
  parseCreateSegment,
  withIdempotency,
} from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseCreateSegment(body);
    const itineraryId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/itineraries/${itineraryId}/segments`,
      userId: user.id,
      body: input,
      execute: (tx) => createSegmentComposite(tx, itineraryId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
