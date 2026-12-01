import type { Metadata } from "next";

/**
 * Shared SEO metadata builders (bug hunt C1, 2026-12-01): og:/twitter:
 * cards and canonicals so shared links render a rich preview instead of
 * a bare URL. This module stays PURE (no db) so it is unit-testable;
 * loading the site defaults from settings lives in lib/seo-server.ts.
 *
 * Canonical is set per page only — a canonical in the root layout would
 * be inherited by every child page and point them all at "/".
 */

export function siteBaseUrl(): string {
  return (process.env.SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export interface SiteSeo {
  siteName: string;
  tagline: string;
  /** Default share image: welcome photo, else logo, else none. */
  image: string | null;
}

export function buildMetadata(opts: {
  site: SiteSeo;
  title: string;
  description: string;
  /** Canonical path, e.g. "/blog/my-post". Omit for no canonical. */
  path?: string;
  /** Share image override; falls back to the site default. */
  image?: string | null;
  type?: "website" | "article";
}): Metadata {
  const image = opts.image ?? opts.site.image;
  const images = image ? [{ url: image }] : undefined;
  return {
    title: opts.title,
    description: opts.description,
    ...(opts.path ? { alternates: { canonical: opts.path } } : {}),
    openGraph: {
      title: opts.title,
      description: opts.description,
      siteName: opts.site.siteName,
      type: opts.type ?? "website",
      ...(opts.path ? { url: opts.path } : {}),
      ...(images ? { images } : {}),
    },
    twitter: {
      card: images ? "summary_large_image" : "summary",
      title: opts.title,
      description: opts.description,
      ...(images ? { images: images.map((i) => i.url) } : {}),
    },
  };
}

/** First hero-block image in a post's block JSON, if any (light parse). */
export function heroImageFromContent(content: string | null): string | null {
  if (!content) return null;
  try {
    const parsed = JSON.parse(content);
    if (!parsed || !Array.isArray(parsed.blocks)) return null;
    for (const block of parsed.blocks) {
      if (block?.type === "hero" && typeof block?.data?.imageUrl === "string" && block.data.imageUrl) {
        return block.data.imageUrl;
      }
    }
    return null;
  } catch {
    return null;
  }
}
