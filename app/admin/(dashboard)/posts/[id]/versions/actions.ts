"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import {
  restorePostVersion,
  VersionRestoreError,
  type PostVersionSource,
} from "@/lib/posts/versions";
import { logActivity } from "@/lib/logging";

/**
 * Put back an earlier version of a post (parity fix slice I,
 * 2026-12-01). The shared core snapshots the current words first, so
 * the restore itself can be undone from the same list. A restore is
 * a save: it carries the revision this page loaded, and a mismatch
 * means the post changed elsewhere first.
 */
export async function restoreVersionAction(
  postId: number,
  source: PostVersionSource,
  versionId: number,
  expectedRevision: number
): Promise<{ ok: true; revision: number } | { ok: false; error: string }> {
  const user = await requireAuth();
  try {
    const result = restorePostVersion(postId, source, versionId, expectedRevision);
    await logActivity({
      userId: Number(user.id),
      actionType: "update",
      entityType: "post",
      entityId: postId,
      details: `Earlier version put back (from ${result.whenLabel})`,
    });
    if (result.status === "published") {
      revalidatePath("/");
      revalidatePath("/blog");
      revalidatePath(`/blog/${result.slug}`);
    }
    revalidatePath(`/admin/posts/${postId}/versions`);
    revalidatePath(`/admin/posts/${postId}`);
    return { ok: true, revision: result.revision };
  } catch (err) {
    if (err instanceof VersionRestoreError) {
      return {
        ok: false,
        error:
          err.code === "stale"
            ? "This post changed on another device. Reload this page and try again."
            : err.message,
      };
    }
    throw err;
  }
}
