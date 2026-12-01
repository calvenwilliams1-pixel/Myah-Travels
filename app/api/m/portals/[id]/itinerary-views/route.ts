import { NextRequest } from "next/server";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  parseItineraryView,
  setItineraryViewComposite,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/**
 * At a Glance / Day by Day toggle for one itinerary on this portal
 * (parity fix slice C). Body: { itineraryId, viewType, on }.
 */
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
    const input = parseItineraryView(body);
    const portalId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/portals/${portalId}/itinerary-views`,
      userId: user.id,
      body: input,
      execute: (tx) => setItineraryViewComposite(tx, portalId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
