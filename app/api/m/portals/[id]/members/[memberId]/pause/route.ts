import { NextRequest } from "next/server";
import { setMemberPausedComposite, withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Pause a traveller's access (revokes links and sessions at once). */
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
      endpoint: `POST /api/m/portals/${portalId}/members/${memberId}/pause`,
      userId: user.id,
      body: {},
      execute: () => setMemberPausedComposite(portalId, memberId, true),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
