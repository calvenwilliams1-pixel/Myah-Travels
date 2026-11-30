import { describe, it, expect } from "vitest";
import {
  canBeFull,
  defaultDisplayModeForType,
  resolveDisplayMode,
} from "./display-mode";

describe("resolveDisplayMode", () => {
  it("NULL (pre-0043 rows) renders exactly as before: image/text full, pdf card", () => {
    expect(resolveDisplayMode({ sourceType: "library", type: "image", displayMode: null })).toBe("full");
    expect(resolveDisplayMode({ sourceType: "library", type: "text", displayMode: null })).toBe("full");
    expect(resolveDisplayMode({ sourceType: "library", type: "pdf", displayMode: null })).toBe("card");
    expect(resolveDisplayMode({ sourceType: "portal_specific", type: "image" })).toBe("full");
    expect(resolveDisplayMode({ sourceType: "portal_specific", type: "text" })).toBe("full");
    expect(resolveDisplayMode({ sourceType: "portal_specific", type: "pdf" })).toBe("card");
  });

  it("explicit mode wins for image and text", () => {
    expect(resolveDisplayMode({ sourceType: "library", type: "image", displayMode: "card" })).toBe("card");
    expect(resolveDisplayMode({ sourceType: "library", type: "text", displayMode: "card" })).toBe("card");
    expect(resolveDisplayMode({ sourceType: "library", type: "image", displayMode: "full" })).toBe("full");
    expect(resolveDisplayMode({ sourceType: "library", type: "text", displayMode: "full" })).toBe("full");
  });

  it("PDFs are always cards, even with a stray explicit full", () => {
    expect(resolveDisplayMode({ sourceType: "library", type: "pdf", displayMode: "full" })).toBe("card");
    expect(resolveDisplayMode({ sourceType: "portal_specific", type: "pdf", displayMode: "card" })).toBe("card");
  });

  it("itinerary source types are always cards", () => {
    for (const sourceType of ["itinerary", "itinerary_glance", "itinerary_today"]) {
      expect(resolveDisplayMode({ sourceType, type: "itinerary", displayMode: "full" })).toBe("card");
      expect(resolveDisplayMode({ sourceType, type: "text", displayMode: "full" })).toBe("card");
    }
    expect(resolveDisplayMode({ sourceType: "library", type: "itinerary", displayMode: "full" })).toBe("card");
  });

  it("unknown stored values fall back to the per-type default", () => {
    expect(resolveDisplayMode({ sourceType: "library", type: "image", displayMode: "bogus" })).toBe("full");
    expect(resolveDisplayMode({ sourceType: "library", type: "pdf", displayMode: "bogus" })).toBe("card");
  });
});

describe("defaultDisplayModeForType", () => {
  it("matches the pre-0043 rendering per type", () => {
    expect(defaultDisplayModeForType("image")).toBe("full");
    expect(defaultDisplayModeForType("text")).toBe("full");
    expect(defaultDisplayModeForType("pdf")).toBe("card");
    expect(defaultDisplayModeForType("itinerary")).toBe("card");
  });
});

describe("canBeFull", () => {
  it("only image and text may be full", () => {
    expect(canBeFull({ sourceType: "library", type: "image" })).toBe(true);
    expect(canBeFull({ sourceType: "portal_specific", type: "text" })).toBe(true);
    expect(canBeFull({ sourceType: "library", type: "pdf" })).toBe(false);
    expect(canBeFull({ sourceType: "itinerary", type: "itinerary" })).toBe(false);
    expect(canBeFull({ sourceType: "itinerary_glance", type: "text" })).toBe(false);
  });
});
