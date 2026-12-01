"use client";

import React, { useEffect, useState } from "react";

/**
 * Ribbon shown when the service worker serves a cached snapshot of
 * an expired or paused portal. The worker injects
 * window.__MCT_PORTAL_STATE into the cached HTML; live pages never
 * carry it, so this renders nothing online. Dismissal is
 * session-only (component state).
 */
export default function PortalStateRibbon({
  expiredText,
  pausedText,
}: {
  expiredText: string;
  pausedText: string;
}) {
  const [state, setState] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const injected = (window as unknown as { __MCT_PORTAL_STATE?: string })
      .__MCT_PORTAL_STATE;
    if (injected === "expired" || injected === "paused") setState(injected);
  }, []);

  if (!state || dismissed) return null;

  return (
    <div
      role="status"
      className="sticky top-0 z-40 flex items-start gap-3 bg-amber-100 px-4 py-3 text-sm text-amber-900 shadow-sm print:hidden"
    >
      <p className="flex-1">{state === "expired" ? expiredText : pausedText}</p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => setDismissed(true)}
        className="shrink-0 rounded px-2 py-0.5 text-amber-900 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
      >
        ×
      </button>
    </div>
  );
}
