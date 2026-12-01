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
  createTemplateComposite,
  listTemplatesForMobile,
  parseTemplateWrite,
} from "@/lib/mobile-api/templates";

export const dynamic = "force-dynamic";

/**
 * Post templates for the phone's "start from a template" list.
 * Same backend as the desktop editor; each entry says whether the
 * phone can edit posts started from it.
 */
export async function GET(_req: NextRequest) {
  try {
    await requireMobileAuth();
    const result = await listTemplatesForMobile();
    return mobileJson(result);
  } catch (err) {
    return mobileError(err);
  }
}

/** Create a template from the phone Template Manager (parity slice B). */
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
    const input = parseTemplateWrite(body);

    const result = withIdempotency({
      key,
      endpoint: "POST /api/m/templates",
      userId: user.id,
      body: input,
      execute: (tx) => createTemplateComposite(tx, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
