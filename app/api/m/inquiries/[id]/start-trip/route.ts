import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { StartTripError, startTripFromInquiry } from "@/lib/clients/start-trip";

export const dynamic = "force-dynamic";

/**
 * Start a trip from this inquiry (parity pass, 2026-12-01):
 * creates the portal, invites the inquirer, marks the inquiry
 * booked. Idempotent — a second tap returns the same trip.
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
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new MobileApiError(404, "not_found", "Inquiry not found.");
    }

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/inquiries/${id}/start-trip`,
      userId: user.id,
      body: {},
      execute: async () => {
        try {
          const trip = await startTripFromInquiry(id, user.id);
          return { status: 200, payload: trip };
        } catch (err) {
          if (err instanceof StartTripError) {
            throw new MobileApiError(err.status, "start_trip_failed", err.message);
          }
          throw err;
        }
      },
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
