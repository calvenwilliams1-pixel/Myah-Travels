import { NextRequest } from "next/server";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import { archivePortalComposite } from "@/lib/mobile-api/portals";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Archive this portal (parity fix slice C): clients see the paused
 * state; Restore brings it back with their existing links' sessions
 * intact. */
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
      endpoint: `POST /api/m/portals/${portalId}/archive`,
      userId: user.id,
      body: {},
      execute: () => archivePortalComposite(portalId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
