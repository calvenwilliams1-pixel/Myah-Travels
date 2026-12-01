"use client";

import React, { useCallback, useEffect, useState } from "react";

/** Per-file precache cap (mirrors the precache JSON caps). */
const PER_FILE_CAP = 5242880;

/**
 * "Saved offline" marker for a wall document card. Checks Cache
 * Storage for the file URL; re-checks when the portal cache-ready
 * event fires. Over-cap files that were never opened show the
 * open-once hint instead. Plain text — portal components don't use
 * an icon library.
 */
export default function OfflineDocMarker({
  url,
  size,
}: {
  url: string;
  size?: number | null;
}) {
  const [saved, setSaved] = useState(false);

  const check = useCallback(async () => {
    try {
      if (!("caches" in window)) return;
      const hit = await caches.match(url);
      setSaved(!!hit);
    } catch {
      // Cache Storage unavailable: stay silent.
    }
  }, [url]);

  useEffect(() => {
    void check();
    const onReady = () => void check();
    window.addEventListener("mct-cache-ready", onReady);
    return () => window.removeEventListener("mct-cache-ready", onReady);
  }, [check]);

  if (saved) {
    return (
      <span className="relative z-20 mt-3 inline-block text-xs font-medium text-green-700">
        Saved offline
      </span>
    );
  }
  if (size != null && size > PER_FILE_CAP) {
    return (
      <span className="relative z-20 mt-3 inline-block text-xs text-gray-500">
        Open once online to save offline
      </span>
    );
  }
  return null;
}
