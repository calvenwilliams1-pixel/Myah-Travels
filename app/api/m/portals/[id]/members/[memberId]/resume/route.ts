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

/** Resume a paused traveller's access. Old cookies and links stay
 * dead; unbanMember queues a fresh sign-in link automatically
 * (consensus B1) and the result rides back in the payload. */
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
      endpoint: `POST /api/m/portals/${portalId}/members/${memberId}/resume`,
      userId: user.id,
      body: {},
      execute: () => setMemberPausedComposite(portalId, memberId, false),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
