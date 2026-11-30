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
  createNoticeComposite,
  listNoticesForMobile,
  parseCreateNotice,
  prepareNoticeEmails,
} from "@/lib/mobile-api/notices";

export const dynamic = "force-dynamic";

/** Wall notices for one portal + the traveller count for the email toggle. */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const result = await listNoticesForMobile(Number(params.id));
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/**
 * Post a notice. Emailing travellers is opt-in per post
 * (emailTravellers); the payloads are built before the transaction
 * and queued inside it with dedupe keys.
 */
export async function POST(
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
    const input = parseCreateNotice(body);
    const portalId = Number(params.id);
    const emails = await prepareNoticeEmails(portalId, input);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/portals/${portalId}/notices`,
      userId: user.id,
      body: input,
      execute: (tx) => createNoticeComposite(tx, portalId, input, emails),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
