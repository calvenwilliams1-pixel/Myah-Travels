import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPostById } from "@/lib/content";
import { parsePostContent } from "@/lib/blocks/parse-post-content";
import PostPreviewFrame from "@/components/mobile/PostPreviewFrame";

export const dynamic = "force-dynamic";

/**
 * Phone preview of a post (any status) rendered with the real public
 * components. The /m layout already requires an admin session, so
 * drafts preview safely here. Kept for previews from the posts list
 * (saved state); the editor itself previews in an overlay with live
 * state (MobilePostPreviewOverlay). Both share PostPreviewFrame.
 */
export default async function MobilePostPreviewPage({
  params,
}: {
  params: { id: string };
}) {
  const post = await getPostById(Number(params.id));
  if (!post || post.deletedAt) notFound();

  const dateString = post.publishedAt ?? post.createdAt;
  const parsed = await parsePostContent(post.content);

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <Link
          href={`/m/posts/${post.id}`}
          className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          ← Back to editing
        </Link>
        <span className="text-xs font-medium rounded-full px-2.5 py-1 bg-black/[0.05] text-ui-muted">
          {post.status === "published" ? "Live on your site" : "Preview — not live yet"}
        </span>
      </div>
      <PostPreviewFrame
        title={post.title}
        dateString={dateString}
        blocks={parsed?.blocks ?? null}
        template={parsed?.template ?? null}
        instagramUrl={post.instagramUrl}
        youtubeUrl={post.youtubeUrl}
      />
    </div>
  );
}
