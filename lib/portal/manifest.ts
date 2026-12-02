import { db } from "@/lib/db";
import { itineraries, itinerarySections, portalItems, settings } from "@/drizzle/schema";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { ITINERARY_SOURCE_TYPES } from "@/types/portal-items";
import { resolveTheme, type ThemePackId } from "@/lib/theme/packs";
import { getPalette } from "@/lib/theme/palettes";

/**
 * Per-portal PWA manifest (offline PWA build, 2026-12-01).
 *
 * A portal has no theme pack of its own — the pack lives on its
 * itineraries — so the manifest derives one: the first
 * itinerary-type wall item (by position), else the portal's lowest
 * itinerary id. No itinerary, an unknown pack, or the theme-pack
 * kill switch all resolve to "classic" with the site colour.
 *
 * The pure builder (buildPortalManifest / deriveShortName) is kept
 * separate from the DB resolver so it can be unit-tested per pack.
 */

export type PortalPackId = ThemePackId | "classic";

export interface PortalPackInfo {
  packId: PortalPackId;
  /** First section's base city of the chosen itinerary, if any. */
  baseCity: string | null;
}

export interface PortalManifestColours {
  primary: string;
}

export interface PortalManifestPortal {
  name: string;
  heroTitle: string | null;
  slug: string;
  departureDate: string | null;
  returnDate: string | null;
}

const SHORT_NAME_CAP = 30;
const SHORT_NAME_FALLBACK_CHARS = 12;

function yearOf(date: string | null | undefined): string | null {
  if (!date) return null;
  const match = /^(\d{4})/.exec(date);
  return match ? match[1] : null;
}

/**
 * Home-screen label: "Tokyo 2027" when we know a base city and a
 * year, else the first 12 characters of the portal name. Always
 * capped at 30 characters.
 */
export function deriveShortName(input: {
  name: string;
  baseCity?: string | null;
  departureDate?: string | null;
  returnDate?: string | null;
}): string {
  const year = yearOf(input.departureDate) ?? yearOf(input.returnDate);
  const city = input.baseCity?.trim();
  if (city && year) {
    return `${city} ${year}`.slice(0, SHORT_NAME_CAP);
  }
  return input.name.slice(0, SHORT_NAME_FALLBACK_CHARS).slice(0, SHORT_NAME_CAP);
}

export function buildPortalManifest(
  portal: PortalManifestPortal,
  packInfo: PortalPackInfo,
  colours: PortalManifestColours
) {
  const name = portal.heroTitle || portal.name;
  const pack = packInfo.packId;
  return {
    name,
    short_name: deriveShortName({
      name,
      baseCity: packInfo.baseCity,
      departureDate: portal.departureDate,
      returnDate: portal.returnDate,
    }),
    // Canonical portal URLs carry NO trailing slash (Next's default:
    // /portal/<slug>/ 308-redirects to /portal/<slug>, and every link
    // in the app uses the no-slash form). Manifest scope matching is a
    // string-prefix test, so a trailing-slash scope (/portal/<slug>/)
    // left the wall itself outside the installed app (bug-hunt
    // pass1-pwa R7). Scope/id/start_url use the canonical form; the
    // scope still prefix-covers the itinerary subpaths.
    id: `/portal/${portal.slug}`,
    scope: `/portal/${portal.slug}`,
    start_url: `/portal/${portal.slug}?source=pwa`,
    display: "standalone",
    theme_color: colours.primary,
    background_color: colours.primary,
    icons: [
      {
        src: `/icons/portal/${pack}-192.png`,
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: `/icons/portal/${pack}-512.png`,
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: `/icons/portal/${pack}-maskable-512.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

/** Site primary colour, read straight from the table (lib/settings
 * is React-cache() wrapped; this resolver also runs in route
 * handlers and tests). Falls back to the Minimal slate. */
async function sitePrimaryColour(): Promise<string> {
  const rows = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "primary_color"))
    .limit(1);
  return rows[0]?.value || "#374151";
}

/**
 * Resolve a portal's manifest pack + colour from its first
 * itinerary (wall position first, then lowest itinerary id).
 */
export async function resolvePortalPackInfo(portal: {
  id: number;
}): Promise<{ packInfo: PortalPackInfo; colours: PortalManifestColours }> {
  let itineraryRow: typeof itineraries.$inferSelect | null = null;

  const wallItems = await db
    .select()
    .from(portalItems)
    .where(
      and(
        eq(portalItems.portalId, portal.id),
        inArray(portalItems.sourceType, [...ITINERARY_SOURCE_TYPES]),
        isNotNull(portalItems.itineraryId)
      )
    )
    .orderBy(asc(portalItems.position))
    .limit(1);

  const wallItineraryId = wallItems[0]?.itineraryId;
  if (wallItineraryId) {
    const rows = await db
      .select()
      .from(itineraries)
      .where(and(eq(itineraries.id, wallItineraryId), isNull(itineraries.deletedAt)))
      .limit(1);
    itineraryRow = rows[0] ?? null;
  }

  if (!itineraryRow) {
    const rows = await db
      .select()
      .from(itineraries)
      .where(and(eq(itineraries.portalId, portal.id), isNull(itineraries.deletedAt)))
      .orderBy(asc(itineraries.id))
      .limit(1);
    itineraryRow = rows[0] ?? null;
  }

  if (!itineraryRow) {
    return {
      packInfo: { packId: "classic", baseCity: null },
      colours: { primary: await sitePrimaryColour() },
    };
  }

  const sections = await db
    .select()
    .from(itinerarySections)
    .where(eq(itinerarySections.itineraryId, itineraryRow.id))
    .orderBy(asc(itinerarySections.position))
    .limit(1);
  const baseCity = sections[0]?.baseCity ?? null;

  const resolved = resolveTheme({
    themePack: itineraryRow.themePack,
    themeArt: itineraryRow.themeArt,
  });

  if (!resolved.pack) {
    return {
      packInfo: { packId: "classic", baseCity },
      colours: { primary: await sitePrimaryColour() },
    };
  }

  const palette = getPalette(resolved.pack.paletteName);
  return {
    packInfo: { packId: resolved.pack.id, baseCity },
    colours: { primary: palette?.primary ?? (await sitePrimaryColour()) },
  };
}
