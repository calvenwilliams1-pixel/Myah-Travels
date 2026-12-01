import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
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
  getWelcomeForMobile,
  parseWelcomePut,
  putWelcomeComposite,
} from "@/lib/mobile-api/welcome";
import { normalizeWelcomeContent } from "@/lib/welcome";
import { getWelcomeState, isWelcomePhotoAllowed } from "@/lib/welcome-server";

export const dynamic = "force-dynamic";

/** The homepage welcome as the phone editor sees it. */
export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(getWelcomeForMobile());
  } catch (err) {
    return mobileError(err);
  }
}

/**
 * Save the whole welcome document. baseHash guards against a
 * concurrent edit on another device (409 + current); the photo
 * must pass the public-photo allowlist unless it is the photo
 * already live (grandfathered, so text-only saves never break).
 */
export async function PUT(req: NextRequest) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    checkJsonContentType(req);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parseWelcomePut(body);

    const normalized = normalizeWelcomeContent({
      ...input.content,
      photoFocal: input.content.photoFocal ?? "center",
    });
    const current = getWelcomeState();
    if (
      normalized.photo !== current.content.photo &&
      !(await isWelcomePhotoAllowed(normalized.photo))
    ) {
      throw new MobileApiError(
        422,
        "validation",
        "That photo can't go on your homepage.",
        {
          photo:
            "This photo is on a client trip, so it can't be your homepage photo. Pick a different one.",
        }
      );
    }

    const result = withIdempotency({
      key,
      endpoint: "PUT /api/m/welcome",
      userId: user.id,
      body: input,
      execute: (tx) => putWelcomeComposite(tx, input),
    });

    if (result.status === 200) revalidatePath("/");

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
