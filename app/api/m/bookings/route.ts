import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  createBookingForMobile,
  listBookingsForMobile,
  parseCreateBooking,
} from "@/lib/mobile-api/bookings";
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
 * Booking sheets for the phone (parity fix slice E). Same records
 * as the desktop /api/bookings routes — one sheet, shared copied
 * marks. Agent-only working data (incl. pricing).
 */

export async function GET() {
  try {
    await requireMobileAuth();
    const result = await listBookingsForMobile();
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Create a sheet — blank, or prefilled from an itinerary. */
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
    const input = parseCreateBooking(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/bookings",
      userId: user.id,
      body: input,
      execute: () => createBookingForMobile(input, user.id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
