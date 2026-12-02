import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  listTagsForMobile,
  parseTagAction,
  runTagActionForMobile,
} from "@/lib/mobile-api/settings-depth";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Tag management for the phone (parity fix slice G). Rename,
 * merge, aliases, favourite, delete — the desktop tags page
 * actions over the same lib/content + lib/tags/aliases code.
 */

export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await listTagsForMobile());
  } catch (err) {
    return mobileError(err);
  }
}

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
    const input = parseTagAction(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/tags",
      userId: user.id,
      body: input,
      execute: () => runTagActionForMobile(input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
