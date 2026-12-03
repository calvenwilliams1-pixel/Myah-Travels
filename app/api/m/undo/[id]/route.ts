import { NextRequest } from "next/server";
import { undoTombstoneComposite, withIdempotency } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";

export const dynamic = "force-dynamic";

/** Bring back a plan item or document removed from the phone. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const tombstoneId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/undo/${tombstoneId}`,
      userId: user.id,
      body: {},
      execute: (tx) => undoTombstoneComposite(tx, tombstoneId, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
