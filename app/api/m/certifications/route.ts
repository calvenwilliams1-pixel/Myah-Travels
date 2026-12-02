import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { MobileApiError } from "@/lib/mobile-api";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  listCertificationsForMobile,
  parseCertAction,
  runCertActionForMobile,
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
 * Certifications for the phone (parity fix slice G). Mirrors the
 * desktop settings page: visible certs, add (title, organization,
 * year), delete. No edit or image UI exists on desktop today.
 */

export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await listCertificationsForMobile());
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
    const input = parseCertAction(body);

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/certifications",
      userId: user.id,
      body: input,
      execute: () => runCertActionForMobile(input, user.id),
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
