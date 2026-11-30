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
  createPortalComposite,
  listPortalsForMobile,
  parseCreatePortal,
} from "@/lib/mobile-api/portals";

export const dynamic = "force-dynamic";

/** Active portals for the phone hub. Read-only: mobile auth only. */
export async function GET() {
  try {
    await requireMobileAuth();
    const result = await listPortalsForMobile();
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Create a portal (name + optional dates; slug is server-made). */
export async function POST(req: NextRequest) {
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
    const input = parseCreatePortal(body);

    const result = withIdempotency({
      key,
      endpoint: "POST /api/m/portals",
      userId: user.id,
      body: input,
      execute: (tx) => createPortalComposite(tx, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
