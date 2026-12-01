// @vitest-environment node
// Settings normalization (settings surface, 2026-11-30): caps,
// palette derivation, social canonicalization. Pure — no DB.

import { describe, it, expect } from "vitest";
import {
  derivePalette,
  hexEqual,
  normalizeFooterText,
  normalizeSiteName,
  normalizeSocialUrl,
  normalizeTagline,
  paletteHexes,
} from "./normalize";

describe("normalizeSiteName", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeSiteName("  MyCal   Travels ")).toEqual({
      ok: true,
      value: "MyCal Travels",
    });
    expect(normalizeSiteName("MyCalTravels")).toEqual({
      ok: true,
      value: "MyCalTravels",
    });
  });

  it("requires a name", () => {
    expect(normalizeSiteName("").ok).toBe(false);
    expect(normalizeSiteName("   ").ok).toBe(false);
  });

  it("caps at 40 code points (emoji count once)", () => {
    expect(normalizeSiteName("a".repeat(40)).ok).toBe(true);
    expect(normalizeSiteName("a".repeat(41)).ok).toBe(false);
    expect(normalizeSiteName("🎉".repeat(40)).ok).toBe(true);
    expect(normalizeSiteName("🎉".repeat(41)).ok).toBe(false);
  });

  it("rejects control characters and line separators", () => {
    expect(normalizeSiteName("My\x07Cal").ok).toBe(false);
    expect(normalizeSiteName("My\u2028Cal").ok).toBe(false);
    expect(normalizeSiteName("My\u2029Cal").ok).toBe(false);
  });

  it("collapses newlines to a space", () => {
    expect(normalizeSiteName("MyCal\nTravels")).toEqual({
      ok: true,
      value: "MyCal Travels",
    });
  });
});

describe("normalizeTagline / normalizeFooterText", () => {
  it("allows blank, caps at 140 / 200", () => {
    expect(normalizeTagline("")).toEqual({ ok: true, value: "" });
    expect(normalizeTagline("x".repeat(140)).ok).toBe(true);
    expect(normalizeTagline("x".repeat(141)).ok).toBe(false);
    expect(normalizeFooterText("x".repeat(200)).ok).toBe(true);
    expect(normalizeFooterText("x".repeat(201)).ok).toBe(false);
  });

  it("keeps the prod tagline as a fixed point", () => {
    const prod = "Travel can be big or small and I'm here to write it all";
    expect(normalizeTagline(prod)).toEqual({ ok: true, value: prod });
  });
});

describe("palette derivation", () => {
  it("resolves prod's lowercase Minimal", () => {
    expect(derivePalette("#374151", "#2563eb")).toBe("Minimal");
    expect(derivePalette("#374151", "#2563EB")).toBe("Minimal");
  });

  it("round-trips every palette", () => {
    for (const name of ["Coastal", "Desert", "Alpine", "Editorial", "Tropical", "Minimal"]) {
      const hexes = paletteHexes(name)!;
      expect(derivePalette(hexes.primary, hexes.accent)).toBe(name);
    }
  });

  it("reads anything else as custom", () => {
    expect(derivePalette("#123456", "#2563eb")).toBe("custom");
    expect(derivePalette("red", "#2563eb")).toBe("custom");
    expect(derivePalette("", "")).toBe("custom");
    expect(derivePalette(null, null)).toBe("custom");
  });

  it("hexEqual is case-insensitive", () => {
    expect(hexEqual("#2563EB", "#2563eb")).toBe(true);
    expect(hexEqual("#2563eb", "#2563ec")).toBe(false);
    expect(hexEqual(null, "")).toBe(true);
  });
});

describe("normalizeSocialUrl — instagram", () => {
  it("keeps the prod value as a fixed point", () => {
    expect(normalizeSocialUrl("instagram", "https://www.instagram.com/mycaltravels")).toEqual({
      ok: true,
      value: "https://www.instagram.com/mycaltravels",
    });
  });

  it("expands handles and bare hosts", () => {
    for (const input of [
      "@mycaltravels",
      "mycaltravels",
      "instagram.com/mycaltravels",
      "www.instagram.com/mycaltravels/",
      "http://instagram.com/mycaltravels",
      "https://instagram.com/mycaltravels?igsh=abc",
    ]) {
      expect(normalizeSocialUrl("instagram", input)).toEqual({
        ok: true,
        value: "https://www.instagram.com/mycaltravels",
      });
    }
  });

  it("expands dotted handles (dots are legal in Instagram names)", () => {
    expect(normalizeSocialUrl("instagram", "@smoke.test.handle")).toEqual({
      ok: true,
      value: "https://www.instagram.com/smoke.test.handle",
    });
    expect(normalizeSocialUrl("instagram", "smoke.test.handle")).toEqual({
      ok: true,
      value: "https://www.instagram.com/smoke.test.handle",
    });
  });

  it("clears on blank", () => {
    expect(normalizeSocialUrl("instagram", "")).toEqual({ ok: true, value: "" });
    expect(normalizeSocialUrl("instagram", "  ")).toEqual({ ok: true, value: "" });
  });

  it("rejects content URLs, foreign hosts, and junk", () => {
    for (const input of [
      "https://www.instagram.com/p/ABC123/",
      "https://www.instagram.com/reel/ABC123/",
      "https://twitter.com/mycaltravels",
      "javascript:alert(1)",
      "https://user:pass@instagram.com/mycaltravels",
      "not a link",
      "@",
    ]) {
      expect(normalizeSocialUrl("instagram", input).ok).toBe(false);
    }
  });
});

describe("normalizeSocialUrl — youtube", () => {
  it("keeps the prod value as a fixed point", () => {
    expect(normalizeSocialUrl("youtube", "https://youtube.com/@mycaltravels")).toEqual({
      ok: true,
      value: "https://youtube.com/@mycaltravels",
    });
  });

  it("expands handles and drops www + query", () => {
    for (const input of [
      "@mycaltravels",
      "mycaltravels",
      "youtube.com/@mycaltravels",
      "https://www.youtube.com/@mycaltravels?si=xyz",
    ]) {
      expect(normalizeSocialUrl("youtube", input)).toEqual({
        ok: true,
        value: "https://youtube.com/@mycaltravels",
      });
    }
  });

  it("allows channel URLs", () => {
    expect(
      normalizeSocialUrl("youtube", "https://www.youtube.com/channel/UC1234567890abcdefghijkl")
    ).toEqual({
      ok: true,
      value: "https://youtube.com/channel/UC1234567890abcdefghijkl",
    });
  });

  it("rejects video URLs and foreign hosts", () => {
    for (const input of [
      "https://www.youtube.com/watch?v=abc123",
      "https://youtu.be/abc123",
      "https://www.youtube.com/shorts/abc123",
      "https://vimeo.com/mycaltravels",
    ]) {
      expect(normalizeSocialUrl("youtube", input).ok).toBe(false);
    }
  });
});

describe("normalizeSocialUrl — tiktok", () => {
  it("keeps the prod value as a fixed point", () => {
    expect(normalizeSocialUrl("tiktok", "https://www.tiktok.com/@mycal.travels")).toEqual({
      ok: true,
      value: "https://www.tiktok.com/@mycal.travels",
    });
  });

  it("expands handles and bare hosts", () => {
    for (const input of [
      "@mycal.travels",
      "mycal.travels",
      "tiktok.com/@mycal.travels",
      "www.tiktok.com/@mycal.travels/",
      "https://www.tiktok.com/@mycal.travels?lang=en",
    ]) {
      expect(normalizeSocialUrl("tiktok", input)).toEqual({
        ok: true,
        value: "https://www.tiktok.com/@mycal.travels",
      });
    }
  });

  it("rejects video URLs, foreign hosts, and junk", () => {
    for (const input of [
      "https://www.tiktok.com/@mycal.travels/video/123456",
      "https://www.tiktok.com/tag/travel",
      "https://twitter.com/mycal.travels",
      "javascript:alert(1)",
      "not a link",
      "@",
      "@trailing.",
    ]) {
      expect(normalizeSocialUrl("tiktok", input).ok).toBe(false);
    }
  });
});

describe("normalizeSocialUrl — facebook", () => {
  it("expands handles and bare hosts", () => {
    for (const input of [
      "mycal.travels",
      "facebook.com/mycal.travels",
      "www.facebook.com/mycal.travels/",
      "https://www.facebook.com/mycal.travels?ref=share",
      "https://fb.com/mycal.travels",
    ]) {
      expect(normalizeSocialUrl("facebook", input)).toEqual({
        ok: true,
        value: "https://www.facebook.com/mycal.travels",
      });
    }
  });

  it("clears on blank", () => {
    expect(normalizeSocialUrl("facebook", "")).toEqual({ ok: true, value: "" });
  });

  it("rejects reserved paths, content URLs, and junk", () => {
    for (const input of [
      "https://www.facebook.com/profile.php?id=123",
      "https://www.facebook.com/groups/123456",
      "https://www.facebook.com/watch/?v=123",
      "profile.php",
      "https://twitter.com/mycal.travels",
      "not a link",
      "abc",
    ]) {
      expect(normalizeSocialUrl("facebook", input).ok).toBe(false);
    }
  });
});
