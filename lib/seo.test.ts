// SEO metadata helper tests (bug hunt C1, 2026-12-01). Pure builders only;
// loadSiteSeo (lib/seo-server.ts) reads settings and is covered by live
// verification.

import { describe, it, expect } from "vitest";
import { buildMetadata, heroImageFromContent, type SiteSeo } from "./seo";

const site: SiteSeo = {
  siteName: "MyCalTravels",
  tagline: "Travel can be big or small",
  image: "/images/welcome-banner.jpg",
};

describe("buildMetadata", () => {
  it("emits og + twitter + canonical from page fields", () => {
    const meta = buildMetadata({
      site,
      title: "Kyoto | MyCalTravels",
      description: "Spring in Kyoto",
      path: "/blog/kyoto",
      image: "/uploads/kyoto.jpg",
      type: "article",
    });
    expect(meta.title).toBe("Kyoto | MyCalTravels");
    expect(meta.alternates?.canonical).toBe("/blog/kyoto");
    expect(meta.openGraph?.title).toBe("Kyoto | MyCalTravels");
    expect(meta.openGraph?.siteName).toBe("MyCalTravels");
    expect((meta.openGraph as any)?.type).toBe("article");
    expect((meta.openGraph as any)?.images).toEqual([{ url: "/uploads/kyoto.jpg" }]);
    expect((meta.twitter as any)?.card).toBe("summary_large_image");
  });

  it("falls back to the site image and omits canonical when no path", () => {
    const meta = buildMetadata({ site, title: "Home", description: "Hi" });
    expect(meta.alternates).toBeUndefined();
    expect((meta.openGraph as any)?.images).toEqual([{ url: "/images/welcome-banner.jpg" }]);
  });

  it("uses a summary card when there is no image at all", () => {
    const meta = buildMetadata({
      site: { ...site, image: null },
      title: "Home",
      description: "Hi",
    });
    expect((meta.twitter as any)?.card).toBe("summary");
    expect((meta.openGraph as any)?.images).toBeUndefined();
  });
});

describe("heroImageFromContent", () => {
  it("finds the first hero block image", () => {
    const content = JSON.stringify({
      blocks: [
        { type: "title", data: { text: "T" } },
        { type: "hero", data: { imageUrl: "/uploads/hero.jpg", alt: "" } },
        { type: "hero", data: { imageUrl: "/uploads/second.jpg", alt: "" } },
      ],
    });
    expect(heroImageFromContent(content)).toBe("/uploads/hero.jpg");
  });

  it("returns null for legacy/malformed content", () => {
    expect(heroImageFromContent("not json")).toBeNull();
    expect(heroImageFromContent('{"type":"doc","content":[]}')).toBeNull();
    expect(heroImageFromContent(null)).toBeNull();
    expect(heroImageFromContent("")).toBeNull();
  });
});
