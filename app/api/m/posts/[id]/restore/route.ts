import { NextRequest } from "next/server";
import { withIdempotency } from "@/lib/mobile-api";
import {
  checkOrigin,
  mobileError,
  mobileJson,
  requireIdempotencyKey,
  requireMobileAuth,
} from "@/lib/mobile-api/http";
import { restorePostComposite } from "@/lib/mobile-api/posts";

export const dynamic = "force-dynamic";

/** Undo a soft-delete from the phone. */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/posts/${postId}/restore`,
      userId: user.id,
      body: {},
      execute: (tx) => restorePostComposite(tx, postId),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
