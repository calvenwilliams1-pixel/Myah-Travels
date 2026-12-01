import React from "react";
import Link from "next/link";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { LinksEditor } from "@/components/mobile/settings/LinksEditor";

export const dynamic = "force-dynamic";

/** Social links & footer line (settings surface v1.1, 2026-11-30). */
export default function MobileSettingsLinksPage() {
  const initial = getSettingsGroupForMobile("links");

  return (
    <div>
      <Link
        href="/m/settings"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Site settings
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">
        Links and footer
      </h1>
      <p className="text-sm text-ui-muted mb-4">Where visitors can find you.</p>
      <LinksEditor initial={initial} />
    </div>
  );
}
