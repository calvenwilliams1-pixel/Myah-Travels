import { NextRequest } from "next/server";
import { sendMemberComposite, withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Send (or resend) one traveller's access link. Per-person only —
 * there is deliberately no send-to-everyone on the phone. */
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
      endpoint: `POST /api/m/portals/${portalId}/members/${memberId}/send`,
      userId: user.id,
      body: {},
      execute: () => sendMemberComposite(portalId, memberId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
