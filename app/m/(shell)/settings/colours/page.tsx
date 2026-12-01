import React from "react";
import Link from "next/link";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { ColoursEditor } from "@/components/mobile/settings/ColoursEditor";

export const dynamic = "force-dynamic";

/** Site colours (settings surface v1, 2026-11-30). */
export default function MobileSettingsColoursPage() {
  const initial = getSettingsGroupForMobile("colours");
  const identity = getSettingsGroupForMobile("identity");
  const siteName = String(identity.values.site_name ?? "") || "MyCalTravels";

  return (
    <div>
      <Link
        href="/m/settings"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Site settings
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">
        Colours
      </h1>
      <p className="text-sm text-ui-muted mb-4">Pick a colour set for the whole site.</p>
      <ColoursEditor initial={initial} siteName={siteName} />
    </div>
  );
}
