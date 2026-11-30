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
  deleteItemComposite,
  parsePatchItem,
  patchItemComposite,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Show / hide a wall item. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; itemId: string } }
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
    const input = parsePatchItem(body);
    const portalId = Number(params.id);
    const itemId = Number(params.itemId);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/portals/${portalId}/items/${itemId}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchItemComposite(tx, portalId, itemId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Remove a wall item; the phone offers Undo (POST /api/m/undo/[id]). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; itemId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);
    const itemId = Number(params.itemId);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/portals/${portalId}/items/${itemId}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteItemComposite(tx, portalId, itemId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
