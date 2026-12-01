"use client";

import React, { useState } from "react";

/*
 * UI round 2 (2026-12-01) — ratio photo card: post cards 16:10,
 * portal covers/banners 16:9, hero 3:2. Reserved box on a sunken
 * placeholder, 200ms fade-in, object-position 50% 40%. The scrim
 * (bottom 45%, black 50%) renders only when overlay children sit
 * on the photo — hero/cover banners only, never plain photos.
 */

const RATIOS = {
  "16/10": "aspect-[16/10]",
  "16/9": "aspect-[16/9]",
  "3/2": "aspect-[3/2]",
} as const;

interface PhotoCardProps {
  src: string;
  alt?: string;
  ratio?: keyof typeof RATIOS;
  /** Overlay content pinned to the bottom over the scrim. */
  children?: React.ReactNode;
  onError?: () => void;
  className?: string;
}

export function PhotoCard({
  src,
  alt = "",
  ratio = "16/10",
  children,
  onError,
  className = "",
}: PhotoCardProps) {
  const [loaded, setLoaded] = useState(false);
  return (
    <span
      className={`relative block overflow-hidden rounded-ui border border-ui-border bg-ui-sunken ${RATIOS[ratio]} ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized variant */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={onError}
        className={`absolute inset-0 h-full w-full object-cover [object-position:50%_40%] transition-opacity duration-fade ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
      {children != null && (
        <>
          <span aria-hidden="true" className="absolute inset-0 bg-scrim-bottom" />
          <span className="absolute inset-x-0 bottom-0 p-4 font-sans font-semibold text-white">
            {children}
          </span>
        </>
      )}
    </span>
  );
}
