import { NextRequest } from "next/server";
import { getItineraryForMobile } from "@/lib/mobile-api";
import { getTripChecksForMobile } from "@/lib/mobile-api/itinerary-tools";
import { mobileError, mobileJson, requireMobileAuth } from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const itineraryId = Number(params.id);
    const [payload, checks] = await Promise.all([
      getItineraryForMobile(itineraryId),
      // Advisory trip checks ride along (slice D) so the phone
      // panel refreshes with every day-screen refetch. A checks
      // failure must never fail the day screen.
      getTripChecksForMobile(itineraryId).catch(() => null),
    ]);
    return mobileJson({ ...payload, checks });
  } catch (err) {
    return mobileError(err);
  }
}
