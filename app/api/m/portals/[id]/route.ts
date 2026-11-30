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
  getPortalForMobile,
  parsePatchPortal,
  patchPortalComposite,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const portal = await getPortalForMobile(Number(params.id));
    return mobileJson({ portal });
  } catch (err) {
    return mobileError(err);
  }
}

/**
 * Trip Details & Cover save. Strict allowlist: name/dates/hero only.
 * keepUntil, slug, isPromo and isActive are rejected 400.
 */
export async function PATCH(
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
    const input = parsePatchPortal(body);
    const portalId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/portals/${portalId}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchPortalComposite(tx, portalId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
