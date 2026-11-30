import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { gzipSync } from "node:zlib";
import {
  THEME_PACKS,
  UNIVERSAL_COVER,
  UNIVERSAL_DIVIDER,
  getThemePack,
  isThemePackId,
  parseThemeArt,
  serializeThemeArt,
  resolveTheme,
  THEME_ART_MAX_CHARS,
} from "./packs";
import { ART_ASSETS } from "./art-assets";
import { isValidPaletteName } from "./palettes";
import { isFontPairingId } from "./font-pairings";

const ORIGINAL_ENV = process.env.THEME_PACKS_ENABLED;

beforeEach(() => {
  process.env.THEME_PACKS_ENABLED = "1";
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.THEME_PACKS_ENABLED;
  else process.env.THEME_PACKS_ENABLED = ORIGINAL_ENV;
});

describe("pack registry", () => {
  it("every pack references a real palette and font pairing", () => {
    for (const pack of THEME_PACKS) {
      expect(isValidPaletteName(pack.paletteName), pack.id).toBe(true);
      expect(isFontPairingId(pack.fontPairingId), pack.id).toBe(true);
    }
  });

  it("every pack asset id exists in the registry and defaults are in-pool", () => {
    for (const pack of THEME_PACKS) {
      for (const id of [...pack.cover, ...pack.divider]) {
        expect(ART_ASSETS[id], `${pack.id}:${id}`).toBeDefined();
      }
      expect(pack.cover).toContain(pack.defaultCover);
      expect(pack.divider).toContain(pack.defaultDivider);
    }
    for (const id of [...UNIVERSAL_COVER, ...UNIVERSAL_DIVIDER]) {
      expect(ART_ASSETS[id], `universal:${id}`).toBeDefined();
    }
  });

  it("asset ids are unique across packs and universals", () => {
    const seen = new Set<string>();
    for (const pack of THEME_PACKS) {
      for (const id of [...pack.cover, ...pack.divider]) {
        expect(seen.has(id), id).toBe(false);
        seen.add(id);
      }
    }
    for (const id of [...UNIVERSAL_COVER, ...UNIVERSAL_DIVIDER]) {
      expect(seen.has(id), id).toBe(false);
      seen.add(id);
    }
  });

  it("rendered art set for one itinerary stays under the 60KB gz gate", () => {
    for (const pack of THEME_PACKS) {
      const rendered = [pack.defaultCover, pack.defaultDivider]
        .map((id) => ART_ASSETS[id]?.body ?? "")
        .join("");
      const gz = gzipSync(rendered).length;
      expect(gz, `${pack.id} default set`).toBeLessThanOrEqual(60 * 1024);
      // Worst selectable set: largest cover + largest divider.
      const biggest = (ids: string[]) =>
        Math.max(...ids.map((id) => gzipSync(ART_ASSETS[id]?.body ?? "").length));
      const worst = biggest([...pack.cover, ...UNIVERSAL_COVER]) +
        biggest([...pack.divider, ...UNIVERSAL_DIVIDER]);
      expect(worst, `${pack.id} worst set`).toBeLessThanOrEqual(60 * 1024);
    }
  });

  it("getThemePack / isThemePackId reject unknowns", () => {
    expect(getThemePack("japan")?.id).toBe("japan");
    expect(getThemePack("nope")).toBeNull();
    expect(getThemePack(null)).toBeNull();
    expect(isThemePackId("beach")).toBe(true);
    expect(isThemePackId("")).toBe(false);
    expect(isThemePackId(undefined)).toBe(false);
  });
});

describe("theme_art parsing", () => {
  it("parses valid overrides", () => {
    expect(parseThemeArt('{"v":1,"cover":"japan-cover-kyoto","divider":"off"}')).toEqual({
      v: 1,
      cover: "japan-cover-kyoto",
      divider: "off",
    });
  });

  it("malformed input yields {} and never throws", () => {
    expect(parseThemeArt(null)).toEqual({});
    expect(parseThemeArt("")).toEqual({});
    expect(parseThemeArt("not json")).toEqual({});
    expect(parseThemeArt('{"cover":123}')).toEqual({});
    expect(parseThemeArt("x".repeat(THEME_ART_MAX_CHARS + 1))).toEqual({});
  });

  it("serialize validates and caps size", () => {
    expect(serializeThemeArt({ cover: "off" })).toBe('{"v":1,"cover":"off"}');
    expect(serializeThemeArt({ cover: 42 })).toBeNull();
    expect(serializeThemeArt(null)).toBeNull();
    expect(serializeThemeArt({ cover: "a".repeat(100) })).toBeNull();
  });
});

describe("resolveTheme", () => {
  it("Classic when no pack is set", () => {
    const r = resolveTheme({ themePack: null, themeArt: null });
    expect(r.pack).toBeNull();
    expect(r.coverArtId).toBeNull();
    expect(r.dividerArtId).toBeNull();
  });

  it("unknown pack id resolves to Classic, never throws", () => {
    const r = resolveTheme({ themePack: "atlantis", themeArt: '{"cover":"x"}' });
    expect(r.pack).toBeNull();
    expect(r.coverArtId).toBeNull();
  });

  it("pack defaults apply when no overrides", () => {
    const r = resolveTheme({ themePack: "japan" });
    expect(r.pack?.id).toBe("japan");
    expect(r.packPaletteName).toBe("Editorial");
    expect(r.packFontPairingId).toBe("d");
    expect(r.coverArtId).toBe("japan-cover-fuji");
    expect(r.dividerArtId).toBe("japan-divider-sakura");
  });

  it("overrides win; off hides the slot; universals are allowed", () => {
    const r = resolveTheme({
      themePack: "japan",
      themeArt: '{"v":1,"cover":"uni-cover-waves","divider":"off"}',
    });
    expect(r.coverArtId).toBe("uni-cover-waves");
    expect(r.dividerArtId).toBeNull();
  });

  it("unknown asset ids fall back to pack defaults", () => {
    const r = resolveTheme({
      themePack: "beach",
      themeArt: '{"v":1,"cover":"beach-cover-gone","divider":"japan-divider-sakura"}',
    });
    expect(r.coverArtId).toBe("beach-cover-palms");
    // Cross-pack pieces are not in the pool → default.
    expect(r.dividerArtId).toBe("beach-divider-palm");
  });

  it("kill switch forces Classic", () => {
    process.env.THEME_PACKS_ENABLED = "0";
    const r = resolveTheme({ themePack: "japan", themeArt: '{"cover":"off"}' });
    expect(r.pack).toBeNull();
    expect(r.coverArtId).toBeNull();
    delete process.env.THEME_PACKS_ENABLED;
    expect(resolveTheme({ themePack: "japan" }).pack).toBeNull();
  });
});
