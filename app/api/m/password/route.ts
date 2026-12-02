import { NextRequest } from "next/server";
import { MobileApiError } from "@/lib/mobile-api";
import {
  changePasswordForMobile,
  parsePasswordChange,
} from "@/lib/mobile-api/settings-depth";
import {
  checkJsonContentType,
  checkOrigin,
  mobileError,
  mobileJson,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/**
 * Change password for the phone (parity fix slice G). Desktop
 * semantics: current password required, 8+ characters, must
 * differ, 5 wrong tries locks for 15 minutes, trusted devices
 * and reset links revoked on success. No idempotency wrapper —
 * a replayed password change must never be served from a stored
 * response; the attempt lockout guards retries instead.
 */

export async function POST(req: NextRequest) {
  try {
    checkJsonContentType(req);
    checkOrigin(req);
    const user = await requireMobileAuth();

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new MobileApiError(400, "bad_request", "Something went wrong. Please try again.");
    }
    const input = parsePasswordChange(body);
    const result = await changePasswordForMobile(input, user.id);
    return mobileJson(result.payload, result.status);
  } catch (err) {
    return mobileError(err);
  }
}
