import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { reorderSectionsComposite } from "@/lib/mobile-api/sections";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Reorder a trip's sections. Naturally idempotent (the same list
 * always lands the same order), so no idempotency key — same
 * pattern as the day-order route. A stale expected list 409s.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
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

    const result = await reorderSectionsComposite(
      Number(params.id),
      orderedIds as number[],
      expectedIds as number[],
      { userId: user.id, via: "m" }
    );
    return mobileJson(result.payload, result.status);
  } catch (err) {
    return mobileError(err);
  }
}
