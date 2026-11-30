import { NextRequest } from "next/server";
import { withIdempotency } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { restoreNoticeComposite } from "@/lib/mobile-api/notices";

export const dynamic = "force-dynamic";

/** Undo a notice delete. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string; noticeId: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const portalId = Number(params.id);
    const noticeId = Number(params.noticeId);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/portals/${portalId}/notices/${noticeId}/restore`,
      userId: user.id,
      body: {},
      execute: (tx) => restoreNoticeComposite(tx, portalId, noticeId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
