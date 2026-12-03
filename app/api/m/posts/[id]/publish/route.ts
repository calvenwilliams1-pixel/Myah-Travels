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
import { parseRevisionInput, publishPostComposite } from "@/lib/mobile-api/posts";

export const dynamic = "force-dynamic";

/** Publish a draft from the phone (explicit confirm on the client). */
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
    const input = parseRevisionInput(body);
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/posts/${postId}/publish`,
      userId: user.id,
      body: input,
      execute: (tx) => publishPostComposite(tx, postId, input, { userId: user.id, via: "m" }),
    });

    const payload = result.payload as { slug?: string } | null;
    if (!result.replayed && payload?.slug) {
      revalidatePath("/");
      revalidatePath("/blog");
      revalidatePath(`/blog/${payload.slug}`);
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
