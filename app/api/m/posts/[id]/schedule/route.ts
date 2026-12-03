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
import { parseSchedulePost, schedulePostComposite } from "@/lib/mobile-api/posts";

export const dynamic = "force-dynamic";

/**
 * Schedule a draft to publish itself at a future time (parity
 * slice B). The publish job (lib/jobs publishScheduledPosts, run
 * by the per-minute cron) flips it live when the time arrives.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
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
    const input = parseSchedulePost(body);
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/posts/${postId}/schedule`,
      userId: user.id,
      body: input,
      execute: (tx) => schedulePostComposite(tx, postId, input, { userId: user.id, via: "m" }),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
