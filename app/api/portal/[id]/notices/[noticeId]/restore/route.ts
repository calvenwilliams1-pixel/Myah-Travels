import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { withIdempotency } from "@/lib/mobile-api";
import { restoreNoticeComposite } from "@/lib/mobile-api/notices";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/** Undo a notice delete (desktop parity with the phone). */
export async function POST(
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
      endpoint: `POST /api/portal/${portalId}/notices/${noticeId}/restore`,
      userId: Number(user.id),
      body: {},
      execute: (tx) => restoreNoticeComposite(tx, portalId, noticeId),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}
