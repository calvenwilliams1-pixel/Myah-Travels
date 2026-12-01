import React from "react";
import Link from "next/link";
import { getPostBySlug } from "@/lib/content";
import { notFound } from "next/navigation";
import { cache } from "react";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import PostSocialLinks from "@/components/feed/PostSocialLinks";
import { parsePostContent } from "@/lib/blocks/parse-post-content";
import { buildMetadata, heroImageFromContent } from "@/lib/seo";
import { loadSiteSeo } from "@/lib/seo-server";
import { db } from "@/lib/db";
import { postTags, tags } from "@/drizzle/schema";
import { eq } from "drizzle-orm";

export const revalidate = 3600;

const getPost = cache(async (slug: string) => {
  return getPostBySlug(slug);
});

export async function generateMetadata({ params }: { params: { slug: string } }) {
  const post = await getPost(params.slug);

  if (!post || post.status !== "published" || post.deletedAt) {
    return { title: "Not Found" };
  }

  const site = await loadSiteSeo();
  return buildMetadata({
    site,
    title: post.seoTitle || `${post.title} | ${site.siteName}`,
    description: post.seoDescription || post.excerpt || post.title,
    path: `/blog/${post.slug}`,
    image: post.featuredImage || heroImageFromContent(post.content),
    type: "article",
  });
}

export default async function BlogDetailPage({ params }: { params: { slug: string } }) {
  const post = await getPost(params.slug);

  if (!post || post.status !== "published" || post.deletedAt) {
    notFound();
  }

  const dateString = post.publishedAt ?? post.createdAt;
  const parsed = await parsePostContent(post.content);

  // Tags show on feed cards and drive filtering; the post page itself
  // never listed them (bug hunt C5, 2026-12-01).
  const postTagRows = await db
    .select({ id: tags.id, name: tags.name, slug: tags.slug })
    .from(postTags)
    .innerJoin(tags, eq(postTags.tagId, tags.id))
    .where(eq(postTags.postId, post.id));

  return (
    <article className="max-w-3xl mx-auto py-12 px-4">
      <h1 className="text-h1 font-semibold mb-4">{post.title}</h1>
      <p className="text-sm text-gray-500 mb-4">
        {dateString ? new Date(dateString).toLocaleDateString() : "Not available"}
      </p>
      {postTagRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mb-8">
          {postTagRows.map((tag) => (
            <Link
              key={tag.id}
              href={`/?tags=${encodeURIComponent(tag.slug)}`}
              className="inline-flex min-h-11 items-center rounded-full bg-gray-100 px-3 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200"
            >
              #{tag.name}
            </Link>
          ))}
        </div>
      )}
      {parsed ? (
        <PostRenderer blocks={parsed.blocks} template={parsed.template} isPreview={false} postTitle={post.title} />
      ) : (
        <p className="text-gray-500 italic">Content unavailable.</p>
      )}
      <PostSocialLinks instagramUrl={post.instagramUrl} youtubeUrl={post.youtubeUrl} />
    </article>
  );
}
