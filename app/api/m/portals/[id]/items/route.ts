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
  attachItemComposite,
  listItemsForMobile,
  parseAttachItem,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Wall items + the library picker list for one portal. */
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const result = await listItemsForMobile(Number(params.id));
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Attach a content-library item to the wall. */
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
    const input = parseAttachItem(body);
    const portalId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/portals/${portalId}/items`,
      userId: user.id,
      body: input,
      execute: (tx) => attachItemComposite(tx, portalId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
