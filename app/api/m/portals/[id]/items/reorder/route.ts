import { NextRequest } from "next/server";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import {
  parseReorderItems,
  reorderItemsComposite,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Full-array reorder, set-validated server-side (409 when stale). */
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
    const input = parseReorderItems(body);
    const portalId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/portals/${portalId}/items/reorder`,
      userId: user.id,
      body: input,
      execute: (tx) => reorderItemsComposite(tx, portalId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
