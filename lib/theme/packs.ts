/**
 * Theme packs — per-trip "look" bundles (palette + font pairing +
 * decorative art), resolved at RENDER time as a cascade fallback:
 * explicit itinerary choices win over the pack, the pack wins over
 * site defaults. Pack values are never copied into other columns.
 *
 * Art model (curation consensus 2026-11-29): two swappable slots —
 * cover horizon and day divider. Everything else (section
 * ornaments, print motif, empty-state glyph, sign-off) is derived.
 * Pieces are one-ink silhouettes from lib/theme/art-assets.ts;
 * she picks WHICH piece, never size/position/opacity/colour.
 *
 * Kill switch: THEME_PACKS_ENABLED !== "1" forces Classic
 * everywhere (resolver-level, tested).
 */
import { z } from "zod";
import { ART_ASSETS, type ArtAssetId } from "./art-assets";
import { isValidPaletteName } from "./palettes";
import { isFontPairingId } from "./font-pairings";

export const THEME_PACK_IDS = ["japan", "beach", "city", "alpine"] as const;
export type ThemePackId = (typeof THEME_PACK_IDS)[number];

export interface ThemePack {
  id: ThemePackId;
  name: string;
  blurb: string;
  /** Existing palette name (lib/theme/palettes.ts). */
  paletteName: string;
  /** Existing font pairing id (lib/theme/font-pairings.ts). */
  fontPairingId: string;
  /** Cover-horizon asset ids (wide silhouettes). */
  cover: ArtAssetId[];
  /** Day-divider glyph asset ids. */
  divider: ArtAssetId[];
  defaultCover: ArtAssetId;
  defaultDivider: ArtAssetId;
}

/** Neutral pieces offered in every pack's tray. */
export const UNIVERSAL_COVER: ArtAssetId[] = ["uni-cover-waves", "uni-cover-hills"];
export const UNIVERSAL_DIVIDER: ArtAssetId[] = [
  "uni-divider-compass",
  "uni-divider-stars",
  "uni-divider-leaf",
  "uni-divider-wave",
];

export const THEME_PACKS: ThemePack[] = [
  {
    id: "japan",
    name: "Japan",
    blurb: "Torii red and ink navy, sakura and temple silhouettes.",
    paletteName: "Editorial",
    fontPairingId: "d",
    cover: ["japan-cover-fuji", "japan-cover-kyoto", "japan-cover-waves", "japan-cover-bamboo"],
    divider: [
      "japan-divider-sakura",
      "japan-divider-torii",
      "japan-divider-lantern",
      "japan-divider-koi",
      "japan-divider-bamboo",
      "japan-divider-crane",
    ],
    defaultCover: "japan-cover-fuji",
    defaultDivider: "japan-divider-sakura",
  },
  {
    id: "beach",
    name: "Beach",
    blurb: "Coastal blues and warm sand, palms and surf.",
    paletteName: "Coastal",
    fontPairingId: "b",
    cover: ["beach-cover-palms", "beach-cover-surf", "beach-cover-island"],
    divider: [
      "beach-divider-palm",
      "beach-divider-shell",
      "beach-divider-sun",
      "beach-divider-wave",
      "beach-divider-starfish",
    ],
    defaultCover: "beach-cover-palms",
    defaultDivider: "beach-divider-palm",
  },
  {
    id: "city",
    name: "City",
    blurb: "Clean slate and city blue, skylines and landmarks.",
    paletteName: "Minimal",
    fontPairingId: "c",
    cover: ["city-cover-skyline", "city-cover-bridge", "city-cover-tower"],
    divider: [
      "city-divider-tower",
      "city-divider-bridge",
      "city-divider-dome",
      "city-divider-arch",
    ],
    defaultCover: "city-cover-skyline",
    defaultDivider: "city-divider-tower",
  },
  {
    id: "alpine",
    name: "Alpine",
    blurb: "Deep pine green, peaks and lodge silhouettes.",
    paletteName: "Alpine",
    fontPairingId: "e",
    cover: ["alpine-cover-peaks", "alpine-cover-pines", "alpine-cover-lodge"],
    divider: [
      "alpine-divider-pine",
      "alpine-divider-peak",
      "alpine-divider-snow",
      "alpine-divider-cabin",
    ],
    defaultCover: "alpine-cover-peaks",
    defaultDivider: "alpine-divider-pine",
  },
];

export function getThemePack(id: string | null | undefined): ThemePack | null {
  if (!id) return null;
  return THEME_PACKS.find((p) => p.id === id) ?? null;
}

export function isThemePackId(id: string | null | undefined): id is ThemePackId {
  return !!id && (THEME_PACK_IDS as readonly string[]).includes(id);
}

/** Kill switch. Server-side only (env). */
export function themePacksEnabled(): boolean {
  return process.env.THEME_PACKS_ENABLED === "1";
}

// ------------------------------------------------------------------
// theme_art — per-itinerary art overrides (JSON text column)
// { v: 1, cover: <asset-id> | "off", divider: <asset-id> | "off" }
// Absent key / null = pack default. Unknown ids resolve to default.
// ------------------------------------------------------------------

export const ThemeArtSchema = z
  .object({
    v: z.literal(1).optional(),
    cover: z.string().max(64).nullable().optional(),
    divider: z.string().max(64).nullable().optional(),
  })
  .strip();

export type ThemeArt = z.infer<typeof ThemeArtSchema>;

export const THEME_ART_MAX_CHARS = 500;

/** Parse stored theme_art; malformed/oversized input yields {}. Never throws. */
export function parseThemeArt(raw: string | null | undefined): ThemeArt {
  if (!raw || raw.length > THEME_ART_MAX_CHARS) return {};
  try {
    const parsed = ThemeArtSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** Validate + serialize a theme_art write. Returns null when invalid. */
export function serializeThemeArt(input: unknown): string | null {
  const parsed = ThemeArtSchema.safeParse(input);
  if (!parsed.success) return null;
  const out: ThemeArt = { v: 1 };
  if (parsed.data.cover !== undefined) out.cover = parsed.data.cover;
  if (parsed.data.divider !== undefined) out.divider = parsed.data.divider;
  const json = JSON.stringify(out);
  return json.length <= THEME_ART_MAX_CHARS ? json : null;
}

// ------------------------------------------------------------------
// Resolver
// ------------------------------------------------------------------

export interface ResolvedTheme {
  pack: ThemePack | null;
  /** Palette name to use when the itinerary has no explicit themePreset. */
  packPaletteName: string | null;
  /** Font pairing id to use when the itinerary has no explicit fontPairing. */
  packFontPairingId: string | null;
  coverArtId: ArtAssetId | null;
  dividerArtId: ArtAssetId | null;
}

const CLASSIC: ResolvedTheme = {
  pack: null,
  packPaletteName: null,
  packFontPairingId: null,
  coverArtId: null,
  dividerArtId: null,
};

function resolveSlot(
  choice: string | null | undefined,
  pool: ArtAssetId[],
  fallback: ArtAssetId
): ArtAssetId | null {
  if (choice === "off") return null;
  if (choice && pool.includes(choice as ArtAssetId) && ART_ASSETS[choice as ArtAssetId]) {
    return choice as ArtAssetId;
  }
  return ART_ASSETS[fallback] ? fallback : null;
}

/**
 * Resolve an itinerary's effective look. Explicit themePreset /
 * fontPairing columns still win over the pack (handled by callers
 * via packPaletteName / packFontPairingId fallbacks). Unknown pack
 * ids and the kill switch both resolve to Classic — never throws.
 */
export function resolveTheme(input: {
  themePack?: string | null;
  themeArt?: string | null;
}): ResolvedTheme {
  if (!themePacksEnabled()) return CLASSIC;
  const pack = getThemePack(input.themePack);
  if (!pack) return CLASSIC;
  const art = parseThemeArt(input.themeArt);
  return {
    pack,
    packPaletteName: isValidPaletteName(pack.paletteName) ? pack.paletteName : null,
    packFontPairingId: isFontPairingId(pack.fontPairingId) ? pack.fontPairingId : null,
    coverArtId: resolveSlot(art.cover, [...pack.cover, ...UNIVERSAL_COVER], pack.defaultCover),
    dividerArtId: resolveSlot(
      art.divider,
      [...pack.divider, ...UNIVERSAL_DIVIDER],
      pack.defaultDivider
    ),
  };
}
