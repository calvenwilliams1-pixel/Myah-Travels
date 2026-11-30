"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { whenMutationsSettled } from "@/lib/client/pending-mutations";

/**
 * Link to a portal's client preview that first waits for any
 * in-flight wall mutations to land, so the preview never renders
 * the pre-edit state (preview plan Slice 0.1). Renders as an <a>
 * for styling parity with the plain Links it replaces; the click
 * is intercepted for the await + router push.
 */
export default function PortalPreviewLink({
  portalId,
  className,
  children,
}: {
  portalId: number;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const href = `/m/portals/${portalId}/preview`;
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        // Let modified clicks (new tab etc.) behave normally.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
          return;
        }
        e.preventDefault();
        void (async () => {
          await whenMutationsSettled();
          router.push(href);
        })();
      }}
    >
      {children}
    </a>
  );
}
