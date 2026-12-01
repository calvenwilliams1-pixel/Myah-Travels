import { NextRequest } from "next/server";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { deletePortalComposite } from "@/lib/mobile-api/portals";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Delete this portal (parity fix slice C). Soft delete, exactly
 * like the desktop: it can be restored from the Deleted list. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/portals/${portalId}/delete`,
      userId: user.id,
      body: {},
      execute: () => deletePortalComposite(portalId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
