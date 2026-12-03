import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { createTripComposite, parseCreateTrip } from "@/lib/mobile-api/trips";
import { getTripsOverview } from "@/lib/tracking";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Trip list for pickers (copy-from, use-as-template). */
export async function GET() {
  try {
    await requireMobileAuth();
    const trips = await getTripsOverview();
    return mobileJson({ trips });
  } catch (err) {
    return mobileError(err);
  }
}

/** Create a whole trip (portal + itinerary + first section). */
export async function POST(req: NextRequest) {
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
    const input = parseCreateTrip(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/trips",
      userId: user.id,
      body: input,
      execute: () => createTripComposite(input, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
