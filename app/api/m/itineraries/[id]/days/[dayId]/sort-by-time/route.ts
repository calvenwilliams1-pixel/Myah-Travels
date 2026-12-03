import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { getDayById, getSegmentsForDay, resetSegmentOrder } from "@/lib/itineraries";

export const dynamic = "force-dynamic";

/** "Sort by time again": clear manual order, back to start-time sort. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string; dayId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();

    const dayId = Number(params.dayId);
    const day = await getDayById(dayId);
    if (!day) {
      throw new MobileApiError(404, "day_not_found", "That day could not be found.");
    }
    await resetSegmentOrder(dayId, { userId: user.id, via: "m" });
    const after = await getSegmentsForDay(dayId);
    return mobileJson({
      dayId,
      orderMode: "time",
      dayOrder: after.map((s) => s.id),
    });
  } catch (err) {
    return mobileError(err);
  }
}
