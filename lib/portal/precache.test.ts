import { describe, it, expect } from "vitest";
import { buildPortalPrecache } from "./precache";

const base = {
  portalId: 7,
  slug: "test-trip",
  purgeAfter: "2027-06-01",
  departureDate: "2027-05-01",
  heroImage: null,
};

describe("buildPortalPrecache (consensus A: Hide = private)", () => {
  it("excludes hidden documents from the manifest", () => {
    const manifest = buildPortalPrecache({
      ...base,
      items: [
        { isVisible: true, resolvedFilePath: "docs/visible.pdf", resolvedFileSize: 10 },
        { isVisible: false, resolvedFilePath: "docs/hidden.pdf", resolvedFileSize: 10 },
      ],
    });
    expect(manifest.documents.map((d) => d.url)).toEqual([
      "/api/uploads/docs/visible.pdf",
    ]);
  });

  it("excludes hidden itineraries from pages and the itineraries list", () => {
    const manifest = buildPortalPrecache({
      ...base,
      items: [
        { isVisible: true, itineraryId: 3, itineraryRevision: 2, itineraryUpdatedAt: "2027-01-01" },
        { isVisible: false, itineraryId: 4, itineraryRevision: 1, itineraryUpdatedAt: "2027-01-01" },
      ],
    });
    expect(manifest.pages).toEqual(["/portal/test-trip", "/portal/test-trip/itinerary/3"]);
    expect(manifest.itineraries.map((i) => i.id)).toEqual([3]);
  });

  it("treats a missing isVisible as visible (wall predicate parity)", () => {
    const manifest = buildPortalPrecache({
      ...base,
      items: [{ resolvedFilePath: "docs/no-flag.pdf" }],
    });
    expect(manifest.documents).toHaveLength(1);
  });

  it("keeps the wall page itself and the hero rule unchanged", () => {
    const manifest = buildPortalPrecache({
      ...base,
      heroImage: "portal-hero/hero.webp",
      items: [],
    });
    expect(manifest.pages).toEqual(["/portal/test-trip"]);
    expect(manifest.hero).toBe("/api/uploads/portal-hero/hero.webp");
    expect(manifest.caps).toEqual({ perFile: 5242880, perPortal: 26214400 });
  });
});
