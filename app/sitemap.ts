import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { posts } from "@/drizzle/schema";
import { and, eq, isNull } from "drizzle-orm";
import { siteBaseUrl } from "@/lib/seo";

// Bug hunt C2 (2026-12-01): public pages + published posts only.
// /guides and /reviews redirect to "/" (retired Nov 23) and /search is
// a query page, so none of them belong here. Dynamic so a newly
// published post appears without a rebuild.
export const dynamic = "force-dynamic";

const STATIC_PATHS = ["/", "/about", "/blog", "/videos", "/faq", "/privacy", "/contact"];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteBaseUrl();

  const published = await db
    .select({
      slug: posts.slug,
      updatedAt: posts.updatedAt,
      publishedAt: posts.publishedAt,
    })
    .from(posts)
    .where(and(eq(posts.status, "published"), isNull(posts.deletedAt)));

  return [
    ...STATIC_PATHS.map((path) => ({ url: `${base}${path}` })),
    ...published.map((post) => ({
      url: `${base}/blog/${post.slug}`,
      ...(post.updatedAt || post.publishedAt
        ? { lastModified: new Date((post.updatedAt || post.publishedAt) as string) }
        : {}),
    })),
  ];
}
