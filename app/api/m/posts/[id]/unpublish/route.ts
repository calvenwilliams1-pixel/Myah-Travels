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
import { parseRevisionInput, unpublishPostComposite } from "@/lib/mobile-api/posts";

export const dynamic = "force-dynamic";

/** Unpublish (back to draft) from the phone. */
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
      endpoint: `POST /api/m/posts/${postId}/unpublish`,
      userId: user.id,
      body: input,
      execute: (tx) => unpublishPostComposite(tx, postId, input, { userId: user.id, via: "m" }),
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
