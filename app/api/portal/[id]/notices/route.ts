import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  createNoticeComposite,
  listNoticesForMobile,
  parseCreateNotice,
  prepareNoticeEmails,
} from "@/lib/mobile-api/notices";
import { portalApiError, requireDesktopIdempotencyKey } from "@/lib/portal/api-errors";

export const dynamic = "force-dynamic";

/**
 * Desktop wall notices (parity pass, 2026-12-01): the same composites
 * the phone uses, behind desktop auth. Emailing travellers is opt-in
 * per post; payloads are built before the transaction and queued
 * inside it with dedupe keys, so a retry can never double-email.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireAuth();
    const result = await listNoticesForMobile(Number(params.id));
    return NextResponse.json(result);
  } catch (e) {
    return portalApiError(e);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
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
    const input = parseCreateNotice(body);
    const portalId = Number(params.id);
    const emails = await prepareNoticeEmails(portalId, input);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/portal/${portalId}/notices`,
      userId: Number(user.id),
      body: input,
      execute: (tx) => createNoticeComposite(tx, portalId, input, emails),
    });

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: result.replayed ? { "Idempotency-Replayed": "true" } : undefined,
    });
  } catch (e) {
    return portalApiError(e);
  }
}
