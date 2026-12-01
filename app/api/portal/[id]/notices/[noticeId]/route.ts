import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  deleteNoticeComposite,
  parsePatchNotice,
  patchNoticeComposite,
} from "@/lib/mobile-api/notices";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/** Edit a notice (title/content/pin/expiry/urgent). Edits never re-email. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; noticeId: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);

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
      endpoint: `PATCH /api/portal/${portalId}/notices/${noticeId}`,
      userId: Number(user.id),
      body: input,
      execute: (tx) => patchNoticeComposite(tx, portalId, noticeId, input),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}

/** Soft-delete a notice; the desktop offers Undo (POST .../restore). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string; noticeId: string } }
) {
  try {
    const user = await requireAuth();
    const key = requireDesktopIdempotencyKey(req);
    const portalId = Number(params.id);
    const noticeId = Number(params.noticeId);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/portal/${portalId}/notices/${noticeId}`,
      userId: Number(user.id),
      body: {},
      execute: (tx) => deleteNoticeComposite(tx, portalId, noticeId),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}
