"use server";

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { createPost, updatePost, getPostById, softDeletePost, updatePostTags, getPostTags, generateSlug } from "@/lib/content";
import { db } from "@/lib/db";
import { restoreDeletedPost } from "@/lib/posts/restore";
import { postTransitionAction } from "@/lib/posts/transition";
import { validatePost, validatePostUpdate } from "@/lib/security";
import {
  envelopeFromContent,
  validateRequiredBlocks,
} from "@/lib/blocks/validate";
import { getEditorTemplates } from "@/lib/blocks/template-store";
import {
  mergeSnapshotForSave,
  stampSnapshotForCreate,
} from "@/lib/posts/snapshot-merge";
import { missingPublishSections } from "@/lib/posts/readiness";
import { logActivity } from "@/lib/logging";
import { cleanSocialUrl } from "@/lib/social";

export async function createPostAction(formData: FormData) {
  const data = {
    title: String(formData.get("title") || ""),
    content: String(formData.get("content") || ""),
    excerpt: String(formData.get("excerpt") || ""),
    status: String(formData.get("status") || "draft"),
    mode: "story",
    tagNames: JSON.parse(String(formData.get("tagNames") || "[]")),
  };

  let instagramUrl: string | null;
  let youtubeUrl: string | null;
  try {
    instagramUrl = cleanSocialUrl(String(formData.get("instagramUrl") || ""), "instagram");
    youtubeUrl = cleanSocialUrl(String(formData.get("youtubeUrl") || ""), "youtube");
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Invalid social link" };
  }

  const user = await requireAuth();

  const baseSlug = generateSlug(data.title);
  if (!baseSlug) {
    return { error: "Title must contain at least one letter or number." };
  }

  const validation = validatePost({
    title: data.title,
    slug: baseSlug,
    content: data.content,
    excerpt: data.excerpt,
    status: data.status,
  });

  if (!validation.success) {
    return { error: validation.error.errors[0]?.message || "Invalid input" };
  }

  // Scheduling (parity slice B): a scheduled post needs a real
  // future time; anything else stores no schedule.
  let scheduledAt: string | null = null;
  if (data.status === "scheduled") {
    const raw = String(formData.get("scheduledAt") || "");
    const when = raw ? new Date(raw) : null;
    if (!when || Number.isNaN(when.getTime())) {
      return { error: "Pick a date and time for the scheduled post." };
    }
    if (when.getTime() <= Date.now()) {
      return { error: "Pick a future time for the scheduled post." };
    }
    scheduledAt = when.toISOString();
  }

  // Snapshot the template's required sections into the new post
  // (pass4-seams R6) so later template edits can't change this
  // post's publishability. Creating straight to published/scheduled
  // applies the same required-block bar as the edit path.
  const templates = await getEditorTemplates();
  const stampedContent = stampSnapshotForCreate(data.content, templates);
  if (data.status === "published" || data.status === "scheduled") {
    const missing = missingPublishSections(stampedContent);
    if (missing.length > 0) {
      return {
        error: `Cannot publish — required blocks are empty: ${missing.join(", ")}`,
      };
    }
  }

  const post = await createPost({
    title: data.title,
    slug: baseSlug,
    content: stampedContent,
    excerpt: data.excerpt,
    status: data.status,
    mode: (data.mode || "story") as "story" | "design",
    instagramUrl,
    youtubeUrl,
    scheduledAt,
  });

  if (!post) {
    return { error: "Failed to create post" };
  }

  if (data.tagNames && data.tagNames.length > 0) {
    await updatePostTags(post.id, data.tagNames);
  }

  await logActivity({
    userId: Number(user.id),
    actionType: "create",
    entityType: "post",
    entityId: post.id,
    details:
      post.status === "published"
        ? `Created and published post: ${post.title}`
        : post.status === "scheduled"
          ? `Created and scheduled post: ${post.title}`
          : `Created post: ${post.title}`,
  });

  return { postId: post.id };
}

export async function updatePostAction(
  id: number,
  data: {
    title: string;
    content: string;
    excerpt?: string;
    status?: string;
    tagNames?: string[];
    instagramUrl?: string;
    youtubeUrl?: string;
    scheduledAt?: string | null;
    expectedRevision?: number;
  }
) {
  const user = await requireAuth();

  let instagramUrl: string | null | undefined;
  let youtubeUrl: string | null | undefined;
  try {
    instagramUrl =
      data.instagramUrl === undefined
        ? undefined
        : cleanSocialUrl(data.instagramUrl, "instagram");
    youtubeUrl =
      data.youtubeUrl === undefined
        ? undefined
        : cleanSocialUrl(data.youtubeUrl, "youtube");
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Invalid social link" };
  }

  // Update does not regenerate the slug — the post keeps its existing URL.
  const validation = validatePostUpdate({
    title: data.title,
    content: data.content,
    excerpt: data.excerpt,
    status: data.status,
  });

  if (!validation.success) {
    return { error: validation.error.errors[0]?.message || "Invalid input" };
  }

  // Scheduling (parity slice B): scheduled needs a real future
  // time; every other status clears the schedule so the publish
  // job can never fire on a post that left the scheduled state.
  let scheduledAt: string | null | undefined;
  if (data.status !== undefined) {
    if (data.status === "scheduled") {
      const when = data.scheduledAt ? new Date(data.scheduledAt) : null;
      if (!when || Number.isNaN(when.getTime())) {
        return { error: "Pick a date and time for the scheduled post." };
      }
      if (when.getTime() <= Date.now()) {
        return { error: "Pick a future time for the scheduled post." };
      }
      scheduledAt = when.toISOString();
    } else {
      scheduledAt = null;
    }
  }

  const before = await getPostById(id);

  // Required-section snapshot (pass4-seams R6): the editor sends
  // { blocks, templateId } only, so merge the server-authoritative
  // snapshot back in — carried forward from the stored post, or
  // re-snapshotted on an explicit template switch.
  const templates = await getEditorTemplates();
  const effectiveContent = before
    ? mergeSnapshotForSave(data.content, before.content, templates)
    : data.content;

  // Publish validation: all required blocks must be present and
  // non-empty — against the post's snapshot when it has one, else
  // the current template (legacy posts).
  if (data.status === "published" || data.status === "scheduled") {
    const env = envelopeFromContent(effectiveContent);
    if (env) {
      const template =
        templates.find((t) => t.id === (env.templateId ?? "story")) ?? null;
      const missing = missingPublishSections(effectiveContent, template);
      if (missing.length > 0) {
        return {
          error: `Cannot publish — required blocks are empty: ${missing.join(", ")}`,
        };
      }
    } else {
      // Non-block JSON (e.g. a legacy doc): keep the pre-R6
      // behaviour — no blocks means every required section is
      // missing. Unparseable content skips block validation and
      // lets base validation handle it.
      try {
        const parsed = JSON.parse(effectiveContent);
        const template =
          templates.find((t) => t.id === (parsed?.templateId ?? "story")) ??
          null;
        const missing = validateRequiredBlocks([], template);
        if (missing.length > 0) {
          return {
            error: `Cannot publish — required blocks are empty: ${missing.join(", ")}`,
          };
        }
      } catch {
        // Content not JSON — skip block validation
      }
    }
  }

  let post;
  try {
    post = await updatePost(
      id,
      {
        title: data.title,
        content: effectiveContent,
        excerpt: data.excerpt,
        status: data.status,
        instagramUrl,
        youtubeUrl,
        ...(scheduledAt !== undefined ? { scheduledAt } : {}),
        publishedAt: data.status === "published" ? new Date().toISOString() : undefined,
      },
      { expectedRevision: data.expectedRevision }
    );
  } catch (e) {
    if (e instanceof Error && e.message === "STALE_REVISION") {
      return {
        error:
          "This post changed on another device (maybe the phone). Reload the page to see the latest version before saving — your text here is kept in this browser.",
        conflict: true,
      };
    }
    throw e;
  }

  if (!post) {
    return { error: "Failed to update post" };
  }

  if (data.tagNames) {
    await updatePostTags(id, data.tagNames);
  }

  // A lifecycle move (publish/schedule/...) gets its own
  // plain-words row instead of the generic update row
  // (Risky fix #47); ordinary edits log exactly as before.
  const transition = postTransitionAction(
    before?.status,
    post.status,
    (before?.scheduledAt ?? null) !== (post.scheduledAt ?? null)
  );
  await logActivity({
    userId: Number(user.id),
    actionType: transition ?? "update",
    entityType: "post",
    entityId: id,
    details: transition
      ? JSON.stringify({ via: "desktop", label: post.title })
      : `Updated post: ${post.title}`,
  });

  return { success: true, revision: post.revision };
}

export async function getPostAction(id: number) {
  await requireAuth();
  return getPostById(id);
}

export async function getPostTagsAction(postId: number) {
  await requireAuth();
  return getPostTags(postId);
}

export async function restorePostAction(id: number) {
  await requireAuth();
  // Shared with the /m restore (lib/posts/restore): a scheduled post
  // whose time passed while deleted comes back as a draft with the
  // schedule cleared, never re-armed for the publish job (bug-hunt
  // pass1-booking R3). Also bumps revision + updatedAt like the
  // phone restore always did.
  restoreDeletedPost(db, id);
  redirect("/admin/posts");
}

export async function deletePostAction(id: number) {
  const user = await requireAuth();
  await softDeletePost(id);

  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "post",
    entityId: id,
    details: "Soft deleted post",
  });

  redirect("/admin/posts");
}
