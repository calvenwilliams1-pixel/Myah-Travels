import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { getDayById, getSegmentsForDay, reorderSegments } from "@/lib/itineraries";

export const dynamic = "force-dynamic";

/**
 * Reorder one day's plan items. The phone sends the full ordered id
 * list plus the ids it expected to find; a mismatch means the day
 * changed elsewhere (409). Naturally idempotent: the same list
 * always lands the same order, so no idempotency key is needed.
 * Writes go through the same reorderSegments() the desktop uses.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string; dayId: string } }
) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();

    let body: { orderedIds?: unknown; expectedIds?: unknown };
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const orderedIds = body.orderedIds;
    const expectedIds = body.expectedIds;
    if (
      !Array.isArray(orderedIds) ||
      !orderedIds.every((n) => Number.isInteger(n)) ||
      !Array.isArray(expectedIds) ||
      !expectedIds.every((n) => Number.isInteger(n))
    ) {
      throw new MobileApiError(422, "validation_failed", "Please check what you entered.");
    }

    const dayId = Number(params.dayId);
    const day = await getDayById(dayId);
    if (!day) {
      throw new MobileApiError(404, "day_not_found", "That day could not be found.");
    }

    const current = await getSegmentsForDay(dayId);
    const currentIds = new Set(current.map((s) => s.id));
    const expectedSet = new Set(expectedIds as number[]);
    const sameSet =
      currentIds.size === expectedSet.size &&
      [...currentIds].every((id) => expectedSet.has(id));
    const orderedSet = new Set(orderedIds as number[]);
    const orderedValid =
      orderedSet.size === currentIds.size &&
      [...orderedSet].every((id) => currentIds.has(id));
    if (!sameSet || !orderedValid) {
      throw new MobileApiError(
        409,
        "stale_order",
        "This day changed elsewhere. Reopen it to see the latest."
      );
    }

    await reorderSegments(dayId, orderedIds as number[], { userId: user.id, via: "m" });
    const after = await getSegmentsForDay(dayId);
    return mobileJson({
      dayId,
      orderMode: "manual",
      dayOrder: after.map((s) => s.id),
    });
  } catch (err) {
    return mobileError(err);
  }
}
