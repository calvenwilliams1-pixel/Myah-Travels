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
  deletePostComposite,
  getPostForMobile,
  parsePatchPost,
  parseRevisionInput,
  patchPostComposite,
} from "@/lib/mobile-api/posts";
import { logActivity } from "@/lib/logging";

export const dynamic = "force-dynamic";

function revalidatePublic(slug: unknown, status: unknown) {
  if (typeof slug !== "string" || !slug) return;
  revalidatePath("/");
  revalidatePath("/blog");
  revalidatePath(`/blog/${slug}`);
  void status;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await requireMobileAuth();
    const detail = await getPostForMobile(Number(params.id));
    return mobileJson(detail);
  } catch (err) {
    return mobileError(err);
  }
}

/** Autosave (drafts) / explicit save (published). Revision-checked. */
export async function PATCH(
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
    const input = parsePatchPost(body);
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `PATCH /api/m/posts/${postId}`,
      userId: user.id,
      body: input,
      execute: (tx) => patchPostComposite(tx, postId, input),
    });

    const payload = result.payload as {
      slug?: string;
      status?: string;
      conflictResolved?: boolean;
    } | null;
    if (!result.replayed && payload?.status === "published") {
      revalidatePublic(payload.slug, payload.status);
    }
    if (!result.replayed && payload?.conflictResolved) {
      await logActivity({
        userId: user.id,
        actionType: "update",
        entityType: "post",
        entityId: postId,
        details: "Edit conflict resolved from phone (kept phone version)",
      }).catch(() => undefined);
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}

/** Soft-delete; the phone offers Undo (POST .../restore). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    checkOrigin(req);
    const user = await requireMobileAuth();
    const key = requireIdempotencyKey(req);

    let body: unknown = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    // Some clients strip DELETE bodies; accept the revision as a
    // query param too.
    if (
      !body ||
      typeof body !== "object" ||
      !("expectedRevision" in (body as Record<string, unknown>))
    ) {
      const q = new URL(req.url).searchParams.get("expectedRevision");
      if (q) body = { expectedRevision: Number(q) };
    }
    const input = parseRevisionInput(body);
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `DELETE /api/m/posts/${postId}`,
      userId: user.id,
      body: input,
      execute: (tx) => deletePostComposite(tx, postId, input),
    });

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
