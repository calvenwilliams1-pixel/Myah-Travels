import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  addMemberComposite,
  parseAddMember,
  withIdempotencyAsync,
} from "@/lib/mobile-api/people";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Add a traveller to a trip's portal, optionally sending their link. */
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
    const input = parseAddMember(body);
    const portalId = Number(params.id);

    const result = await withIdempotencyAsync({
      key,
      endpoint: `POST /api/m/portals/${portalId}/members`,
      userId: user.id,
      body: input,
      execute: () => addMemberComposite(portalId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
