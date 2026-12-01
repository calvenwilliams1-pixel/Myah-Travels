"use client";

import React, { useState } from "react";

/*
 * UI round 2 (2026-12-01) — square photo tile (grid 1:1, list
 * thumbs). Reserved box on a sunken placeholder (no blurhash /
 * dominant-colour data in the media DTO), 200ms fade-in on load,
 * object-position 50% 40% (travel photos are horizon-high).
 * The caller sizes the box via className.
 */

interface PhotoTileProps {
  src: string;
  alt?: string;
  className?: string;
}

export function PhotoTile({ src, alt = "", className = "aspect-square w-full" }: PhotoTileProps) {
  const [loaded, setLoaded] = useState(false);
  return (
    <span
      className={`relative block overflow-hidden rounded-ui border border-ui-border bg-ui-sunken ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized variant */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        className={`absolute inset-0 h-full w-full object-cover [object-position:50%_40%] transition-opacity duration-fade ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </span>
  );
}
