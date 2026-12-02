import { NextRequest } from "next/server";
import { withIdempotencyAsync } from "@/lib/mobile-api/people";
import {
  getEmailQueueForMobile,
  retryEmailQueueForMobile,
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
 * Email queue for the phone (parity fix slice G). Counts, the
 * failed list, and retry-all — the desktop email page over the
 * same lib/email queue. Read-only plus retry; no new send paths.
 */

export async function GET() {
  try {
    await requireMobileAuth();
    return mobileJson(await getEmailQueueForMobile());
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

    const result = await withIdempotencyAsync({
      key,
      endpoint: "POST /api/m/email-queue",
      userId: user.id,
      body: { action: "retry" },
      execute: () => retryEmailQueueForMobile(),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
