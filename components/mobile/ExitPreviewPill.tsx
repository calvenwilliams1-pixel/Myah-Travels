"use client";

import React from "react";
import { useRouter } from "next/navigation";

/**
 * Floating chrome for the bare portal client preview (preview plan
 * Slice 3): an exit pill that returns to wherever she came from
 * (falling back to the portal editor on a cold start), and a
 * watermark so it's never mistaken for the real client view.
 */
export default function ExitPreviewPill({ portalId }: { portalId: number }) {
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (window.history.length > 1) router.back();
          else router.push(`/m/portals/${portalId}`);
        }}
        className="fixed left-3 z-50 rounded-full bg-gray-900/85 text-white text-sm font-medium px-4 min-h-[44px] flex items-center shadow-lg backdrop-blur"
        style={{ top: "calc(env(safe-area-inset-top) + 0.75rem)" }}
      >
        ← Exit preview
      </button>
      <span
        className="fixed left-1/2 -translate-x-1/2 z-50 rounded-full bg-gray-900/70 text-white text-xs font-medium px-3 py-1.5 pointer-events-none"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}
      >
        Client Preview — nothing is recorded
      </span>
    </>
  );
}
