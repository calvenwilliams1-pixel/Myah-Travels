import { NextRequest } from "next/server";
import { withIdempotency } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { restoreLibraryItemComposite } from "@/lib/mobile-api/library";

export const dynamic = "force-dynamic";

/** Undo a saved-item delete (idempotent; no server-side TTL). */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const id = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/library/${id}/restore`,
      userId: user.id,
      body: {},
      execute: (tx) => restoreLibraryItemComposite(tx, id),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
