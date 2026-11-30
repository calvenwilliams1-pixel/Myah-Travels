import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPostById } from "@/lib/content";
import { parsePostContent } from "@/lib/blocks/parse-post-content";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import PostSocialLinks from "@/components/feed/PostSocialLinks";

export const dynamic = "force-dynamic";

/**
 * Phone preview of a post (any status) rendered with the real public
 * components. The /m layout already requires an admin session, so
 * drafts preview safely here.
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
          className="text-sm text-primary hover:underline"
        >
          ← Back to editing
        </Link>
        <span className="text-xs font-medium rounded-full px-2.5 py-1 bg-gray-100 text-gray-600">
          {post.status === "published" ? "Live on your site" : "Preview — not live yet"}
        </span>
      </div>
      <article className="bg-white border border-gray-200 rounded-lg px-4 py-6">
        <h1 className="text-2xl font-semibold mb-2">{post.title}</h1>
        <p className="text-sm text-gray-500 mb-6">
          {dateString ? new Date(dateString).toLocaleDateString() : ""}
        </p>
        {parsed ? (
          <PostRenderer blocks={parsed.blocks} template={parsed.template} isPreview={false} />
        ) : (
          <p className="text-gray-500 italic">Content unavailable.</p>
        )}
        <PostSocialLinks instagramUrl={post.instagramUrl} youtubeUrl={post.youtubeUrl} />
      </article>
    </div>
  );
}
