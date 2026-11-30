import React from "react";
import { ART_ASSETS, type ArtAssetId } from "@/lib/theme/art-assets";

/**
 * Renders one one-ink theme-pack asset as inline SVG. Ink comes
 * from CSS `color` (fills are currentColor, normalized at
 * ingestion). Inline (not <img>/background) so pieces print.
 * Unknown ids render nothing — never throws.
 */
export default function ArtPiece({
  id,
  className,
  style,
  slice = false,
}: {
  id: ArtAssetId | null | undefined;
  className?: string;
  style?: React.CSSProperties;
  /** Cover horizons crop from the centre, anchored to the bottom. */
  slice?: boolean;
}) {
  const asset = id ? ART_ASSETS[id] : undefined;
  if (!asset) return null;
  return (
    <svg
      viewBox={asset.viewBox}
      className={className}
      style={style}
      preserveAspectRatio={slice ? "xMidYMax slice" : "xMidYMid meet"}
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: asset.body }}
    />
  );
}
