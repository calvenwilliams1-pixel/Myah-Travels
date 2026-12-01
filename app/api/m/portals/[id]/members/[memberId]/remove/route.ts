import { NextRequest } from "next/server";
import { removeMemberComposite, withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Remove a traveller from this trip (parity fix slice C). Same
 * semantics as the desktop Remove: their sessions end and unused
 * links are revoked right away. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string; memberId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);
    const memberId = Number(params.memberId);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/portals/${portalId}/members/${memberId}/remove`,
      userId: user.id,
      body: {},
      execute: () => removeMemberComposite(portalId, memberId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
