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
  deleteNoticeComposite,
  parsePatchNotice,
  patchNoticeComposite,
} from "@/lib/mobile-api/notices";

export const dynamic = "force-dynamic";

/** Edit a notice (title/content/pin). Edits never re-email. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; noticeId: string } }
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
    const input = parsePatchNotice(body);
    const portalId = Number(params.id);
    const noticeId = Number(params.noticeId);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/portals/${portalId}/notices/${noticeId}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchNoticeComposite(tx, portalId, noticeId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Soft-delete a notice; the phone offers Undo (POST .../restore). */
export async function DELETE(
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
      endpoint: `DELETE /api/m/portals/${portalId}/notices/${noticeId}`,
      userId: user.id,
      body: {},
      execute: (tx) => deleteNoticeComposite(tx, portalId, noticeId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
