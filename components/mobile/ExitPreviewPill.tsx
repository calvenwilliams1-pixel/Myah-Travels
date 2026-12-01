"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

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
        className="fixed left-3 z-50 rounded-full bg-ui-text/85 text-white font-sans text-ui-secondary font-medium px-4 min-h-11 flex items-center gap-1 shadow-raise focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        style={{ top: "calc(env(safe-area-inset-top) + 0.75rem)" }}
      >
        <Icon icon={ArrowLeft} size={16} /> Exit preview
      </button>
      <span
        className="fixed left-1/2 -translate-x-1/2 z-50 rounded-full bg-ui-text/70 text-white font-sans text-ui-caption font-medium px-3 py-2 pointer-events-none"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}
      >
        Client Preview — nothing is recorded
      </span>
    </>
  );
}
