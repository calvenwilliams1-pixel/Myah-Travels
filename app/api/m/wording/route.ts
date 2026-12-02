import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  listWordingForMobile,
  parseWordingPatch,
  saveWordingForMobile,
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
 * Words clients read, for the phone (parity fix slice G). Same
 * wording registry + settings-table overrides as the desktop
 * wording studio; an empty save resets to the standard words.
 */

export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await listWordingForMobile());
  } catch (err) {
    return mobileError(err);
  }
}

export async function PATCH(req: NextRequest) {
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
    const input = parseWordingPatch(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "PATCH /api/m/wording",
      userId: user.id,
      body: input,
      execute: () => saveWordingForMobile(input, user.id),
    });

    if (result.status === 200) {
      revalidatePath("/", "layout");
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
