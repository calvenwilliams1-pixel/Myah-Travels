import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { bulkAddComposite, parseBulkAdd } from "@/lib/mobile-api/itinerary-tools";
import { recordLegFields, recordSegmentSave } from "@/lib/suggestions/record";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Add several plan items to one day at once (desktop bulk add). */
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
    const input = parseBulkAdd(body);
    const itineraryId = Number(params.id);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/itineraries/${itineraryId}/bulk`,
      userId: user.id,
      body: input,
      execute: () => bulkAddComposite(itineraryId, input, { userId: user.id, via: "m" }),
    });

    // Suggestion memory: same recording as the desktop bulk route
    // (titles/locations + leg fields, allowlisted, never notes).
    if (!result.replayed && result.status >= 200 && result.status < 300) {
      for (const s of input.segments) {
        await recordSegmentSave(null, { title: s.title, location: s.location ?? null });
        if (s.leg) {
          await recordLegFields({
            travelMode: s.leg.travelMode,
            origin: s.leg.origin,
            destination: s.leg.destination,
            operator: s.leg.operator,
            identifier: s.leg.identifier,
          });
        }
      }
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
