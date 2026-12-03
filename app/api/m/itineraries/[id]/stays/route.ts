import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { createStayComposite, parseStay } from "@/lib/mobile-api/stays";
import { recordStaySave } from "@/lib/suggestions/record";
import { recordSuggestionTelemetry } from "@/lib/mobile-api/suggestions";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Add a stay (hotel, resort, or cruise) to a trip. */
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
    const input = parseStay(body);
    const itineraryId = Number(params.id);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/itineraries/${itineraryId}/stays`,
      userId: user.id,
      body: input,
      execute: () => createStayComposite(itineraryId, input, { userId: user.id, via: "m" }),
    });

    // Suggestion memory: record after the write, never on replay.
    // recordStaySave swallows its own failures.
    if (!result.replayed && result.status >= 200 && result.status < 300) {
      await recordStaySave(null, {
        hotelName: input.hotelName,
        address: input.address ?? null,
        kind: input.kind,
        cruiseLine: input.cruiseLine ?? null,
        resortBrand: input.resortBrand ?? null,
      });
      await recordSuggestionTelemetry(input.sugg);
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
