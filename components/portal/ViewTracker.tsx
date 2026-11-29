"use client";

import { useEffect } from "react";

/**
 * Fires one view beacon when the page mounts. The server resolves
 * the member from the portal session cookie and dedupes repeats,
 * so mounting twice (StrictMode, back navigation) is harmless.
 */
export default function ViewTracker({
  itemKind,
  itemId,
}: {
  itemKind: "document" | "itinerary" | "wall";
  itemId: number;
}) {
  useEffect(() => {
    fetch("/api/portal/track-view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemKind, itemId }),
      keepalive: true,
    }).catch(() => {});
  }, [itemKind, itemId]);
  return null;
}
