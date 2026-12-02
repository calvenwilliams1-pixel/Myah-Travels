import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  listStaleEntitiesForMobile,
  parseStalePrune,
  pruneStaleForMobile,
} from "@/lib/mobile-api/settings-depth";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Stale suggestion entities for the phone (parity fix slice G).
 * Same rule as the desktop page: used once, untouched 90+ days.
 * Pruning only removes a future suggestion — existing
 * itineraries are never affected.
 */

export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await listStaleEntitiesForMobile());
  } catch (err) {
    return mobileError(err);
  }
}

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
    const input = parseStalePrune(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/suggestions/stale",
      userId: user.id,
      body: input,
      execute: () => pruneStaleForMobile(input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
