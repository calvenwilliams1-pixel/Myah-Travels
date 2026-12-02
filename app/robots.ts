import type { MetadataRoute } from "next";
import { siteBaseUrl } from "@/lib/seo";

// Bug hunt C2 (2026-12-01): crawl guidance + sitemap pointer. The admin,
// phone app, API and client portals are not for search engines.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/m", "/api", "/portal", "/unsubscribe"],
    },
    sitemap: `${siteBaseUrl()}/sitemap.xml`,
  };
}
