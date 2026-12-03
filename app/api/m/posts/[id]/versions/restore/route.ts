import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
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
  restorePostVersionTx,
  VersionRestoreError,
} from "@/lib/posts/versions";
import { logActivity } from "@/lib/logging";

export const dynamic = "force-dynamic";

const GENERIC = "Something went wrong. Please try again.";

const restoreVersionSchema = z.object({
  source: z.enum(["post_versions", "revisions"]),
  versionId: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
});

/**
 * Put back an earlier version of a post (parity fix slice I). A
 * restore is a save: revision-checked like every other /api/m post
 * write, and the current words are snapshotted first so the restore
 * itself can be undone from the same list.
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
      throw new MobileApiError(400, "bad_request", GENERIC);
    }
    const parsed = restoreVersionSchema.safeParse(body);
    if (!parsed.success) {
      throw new MobileApiError(422, "validation_failed", GENERIC);
    }
    const input = parsed.data;
    const postId = Number(params.id);

    const result = withIdempotency({
      key,
      endpoint: `POST /api/m/posts/${postId}/versions/restore`,
      userId: user.id,
      body: input,
      execute: (tx) => {
        try {
          const restored = restorePostVersionTx(
            tx,
            postId,
            input.source,
            input.versionId,
            input.expectedRevision
          );
          return {
            status: 200,
            payload: {
              revision: restored.revision,
              title: restored.title,
              slug: restored.slug,
              status: restored.status,
              whenLabel: restored.whenLabel,
            },
          };
        } catch (err) {
          if (err instanceof VersionRestoreError) {
            if (err.code === "stale") {
              throw new MobileApiError(
                409,
                "stale_edit",
                "This post changed on another device.",
                { currentRevision: String(err.currentRevision ?? "") }
              );
            }
            if (err.code === "not_ready") {
              // Scheduled post + not-ready version (pass4-seams R7):
              // same 422 plain-words refusal as the scheduled-edit
              // guard; nothing was written.
              throw new MobileApiError(422, "validation_failed", err.message);
            }
            throw new MobileApiError(404, "not_found", err.message);
          }
          throw err;
        }
      },
    });

    const payload = result.payload as {
      slug?: string;
      status?: string;
      whenLabel?: string;
    } | null;
    if (!result.replayed && payload) {
      await logActivity({
        userId: user.id,
        actionType: "update",
        entityType: "post",
        entityId: postId,
        details: `Earlier version put back (from ${payload.whenLabel ?? "earlier"})`,
      });
      if (payload.status === "published" && payload.slug) {
        revalidatePath("/");
        revalidatePath("/blog");
        revalidatePath(`/blog/${payload.slug}`);
      }
    }

    return mobileJson(result.payload, result.status, {
      ...(result.replayed ? { "Idempotency-Replayed": "true" } : {}),
    });
  } catch (err) {
    return mobileError(err);
  }
}
