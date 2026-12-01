"use client";

import React, { useEffect, useRef, useState } from "react";
import type { PhotoUrls } from "@/lib/itinerary-photos-shared";

/**
 * Photo header strip for segment/stay cards in the client view.
 * The server already verified the file exists (resolvePhoto); if it
 * still fails to load, the strip removes itself — never a
 * broken-image icon. A one-time beforeprint hook flips lazy images
 * to the full-size variant so printed itineraries include photos.
 */

let printHookInstalled = false;

function installPrintHook() {
  if (printHookInstalled || typeof window === "undefined") return;
  printHookInstalled = true;
  window.addEventListener("beforeprint", () => {
    document
      .querySelectorAll<HTMLImageElement>("img[data-card-photo]")
      .forEach((img) => {
        img.loading = "eager";
        const full = img.dataset.fullSrc;
        if (full) {
          img.removeAttribute("srcset");
          img.removeAttribute("sizes");
          img.src = full;
        }
        img.decode().catch(() => {});
      });
  });
}

export default function CardPhoto({
  photo,
  alt,
  variant,
}: {
  photo: PhotoUrls;
  alt: string;
  variant: "segment" | "stay";
}) {
  const [broken, setBroken] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  useEffect(() => {
    installPrintHook();
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setBroken(true);
  }, []);

  if (broken) return null;

  const aspect =
    variant === "stay"
      ? "aspect-[2/1] sm:aspect-[2/1]"
      : "aspect-[2/1] sm:aspect-[5/2]";

  // Serve the 1100px variant directly (one URL per image, so the
  // offline snapshot precaches exactly what renders). photo.srcSet
  // is "<1100-url> 1100w, <1600-url> 1600w" — take the first URL.
  // The print hook still swaps to data-full-src (1600) on beforeprint.
  const smallSrc =
    photo.srcSet?.split(",")[0]?.trim().split(/\s+/)[0] || photo.src;

  return (
    // eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP variants; the Next optimizer would only re-encode them
    <img
      ref={ref}
      src={smallSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      data-card-photo=""
      data-full-src={photo.src}
      onError={() => setBroken(true)}
      className={`${aspect} print:aspect-auto print:h-28 block w-full max-w-full object-cover object-[50%_40%]`}
    />
  );
}
