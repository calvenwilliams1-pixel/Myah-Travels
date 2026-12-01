import { describe, expect, it } from "vitest";
import {
  buildPortalManifest,
  deriveShortName,
  type PortalPackId,
} from "./manifest";

const portal = {
  name: "Japan Honeymoon",
  heroTitle: "Our Japan Trip",
  slug: "japan-honeymoon",
  departureDate: "2027-03-20",
  returnDate: "2027-04-02",
};

const PACK_COLOURS: Record<PortalPackId, string> = {
  japan: "#1D3557",
  beach: "#0077B6",
  city: "#374151",
  alpine: "#1B4332",
  classic: "#374151",
};

describe("buildPortalManifest", () => {
  it.each(Object.keys(PACK_COLOURS) as PortalPackId[])(
    "builds the %s pack manifest with its own icons and colour",
    (packId) => {
      const manifest = buildPortalManifest(
        portal,
        { packId, baseCity: "Tokyo" },
        { primary: PACK_COLOURS[packId] }
      );
      expect(manifest.name).toBe("Our Japan Trip");
      expect(manifest.short_name).toBe("Tokyo 2027");
      expect(manifest.id).toBe("/portal/japan-honeymoon/");
      expect(manifest.scope).toBe("/portal/japan-honeymoon/");
      expect(manifest.start_url).toBe("/portal/japan-honeymoon/?source=pwa");
      expect(manifest.display).toBe("standalone");
      expect(manifest.theme_color).toBe(PACK_COLOURS[packId]);
      expect(manifest.background_color).toBe(PACK_COLOURS[packId]);
      expect(manifest.icons).toEqual([
        { src: `/icons/portal/${packId}-192.png`, sizes: "192x192", type: "image/png" },
        { src: `/icons/portal/${packId}-512.png`, sizes: "512x512", type: "image/png" },
        {
          src: `/icons/portal/${packId}-maskable-512.png`,
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ]);
    }
  );

  it("falls back to the portal name when there is no hero title", () => {
    const manifest = buildPortalManifest(
      { ...portal, heroTitle: null },
      { packId: "classic", baseCity: null },
      { primary: "#374151" }
    );
    expect(manifest.name).toBe("Japan Honeymoon");
  });
});

describe("deriveShortName", () => {
  it("uses base city + departure year when both are known", () => {
    expect(
      deriveShortName({
        name: "Whatever",
        baseCity: "Kyoto",
        departureDate: "2027-03-20",
        returnDate: "2027-04-02",
      })
    ).toBe("Kyoto 2027");
  });

  it("falls back to the return year when there is no departure date", () => {
    expect(
      deriveShortName({
        name: "Whatever",
        baseCity: "Kyoto",
        departureDate: null,
        returnDate: "2028-01-15",
      })
    ).toBe("Kyoto 2028");
  });

  it("truncates the name to 12 chars without a base city", () => {
    expect(
      deriveShortName({
        name: "Japan Honeymoon Adventure",
        baseCity: null,
        departureDate: "2027-03-20",
        returnDate: null,
      })
    ).toBe("Japan Honeym");
  });

  it("truncates the name to 12 chars without any year", () => {
    expect(
      deriveShortName({
        name: "Japan Honeymoon Adventure",
        baseCity: "Kyoto",
        departureDate: null,
        returnDate: null,
      })
    ).toBe("Japan Honeym");
  });

  it("caps a long city + year at 30 chars", () => {
    const result = deriveShortName({
      name: "Whatever",
      baseCity: "A Very Long Destination Name Here",
      departureDate: "2027-03-20",
      returnDate: null,
    });
    expect(result.length).toBe(30);
  });

  it("keeps a short name whole", () => {
    expect(
      deriveShortName({ name: "Japan", baseCity: null, departureDate: null, returnDate: null })
    ).toBe("Japan");
  });
});
