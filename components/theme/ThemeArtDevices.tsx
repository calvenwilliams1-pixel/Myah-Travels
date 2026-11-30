import React from "react";
import ArtPiece from "./ArtPiece";
import type { ArtAssetId } from "@/lib/theme/art-assets";

/**
 * Theme-pack "devices" — the fixed compositional constructions any
 * curated piece slots into (curation consensus 2026-11-29). The
 * device is what looks designed; the piece is only the glyph
 * inside it. Geometry, opacity and colour are baked here and never
 * exposed to the writer. Art never overlaps text and never sits
 * on her photos (the horizon is a page-coloured cut, not a
 * graphic on top of the photo).
 */

/**
 * Cover horizon: a wide silhouette in the page-background colour
 * cutting across the bottom edge of the cover, so the photo
 * "sets" into the page like a skyline. Parent must be relative
 * and keep its text clear of the bottom band (see ItineraryView).
 */
export function CoverHorizon({ assetId }: { assetId: ArtAssetId | null }) {
  if (!assetId) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] text-[#f9fafb] print:text-gray-300"
      style={{ height: "clamp(48px, 9vw, 96px)" }}
      aria-hidden="true"
    >
      <ArtPiece id={assetId} slice className="block h-full w-full" />
    </div>
  );
}

/**
 * Day divider: ornament rule — line, centred glyph, line. One
 * piece per trip, repeated (repetition is the elegance; the day's
 * own photo/title supplies variety). Ink = the section's
 * text-safe accent shade.
 */
export function DividerRule({ assetId }: { assetId: ArtAssetId | null }) {
  if (!assetId) return null;
  return (
    <div
      className="flex items-center gap-3 px-6 py-1 print:py-0"
      style={{ color: "var(--itinerary-accent-ui, var(--itinerary-accent))" }}
      aria-hidden="true"
    >
      <span className="h-px flex-1 bg-current opacity-40" />
      <ArtPiece id={assetId} className="h-6 w-auto max-w-[72px] shrink-0 print:h-5" />
      <span className="h-px flex-1 bg-current opacity-40" />
    </div>
  );
}

/**
 * Sign-off bookend: the last day echoes the cover piece, small and
 * centred, in the trip accent. Derived — not a separate choice.
 */
export function SignOff({
  assetId,
  accent,
}: {
  assetId: ArtAssetId | null;
  accent: string;
}) {
  if (!assetId) return null;
  return (
    <div
      className="mt-2 flex justify-center print:mt-4"
      style={{ color: accent }}
      aria-hidden="true"
    >
      <ArtPiece id={assetId} className="h-10 w-auto max-w-[220px] opacity-80" />
    </div>
  );
}

/** Small derived glyph for an empty day (uses the divider piece). */
export function EmptyDayGlyph({ assetId }: { assetId: ArtAssetId | null }) {
  if (!assetId) return null;
  return (
    <ArtPiece
      id={assetId}
      className="mx-auto mb-2 block h-6 w-auto max-w-[64px]"
      // Ink inherits the section accent through currentColor.
    />
  );
}
