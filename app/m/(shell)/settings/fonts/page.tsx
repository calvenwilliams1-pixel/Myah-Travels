import React from "react";
import Link from "next/link";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { FontsEditor } from "@/components/mobile/settings/FontsEditor";

export const dynamic = "force-dynamic";

/** Site fonts (settings surface v1, 2026-11-30). */
export default function MobileSettingsFontsPage() {
  const initial = getSettingsGroupForMobile("fonts");
  const identity = getSettingsGroupForMobile("identity");
  const colours = getSettingsGroupForMobile("colours");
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
        Fonts
      </h1>
      <p className="text-sm text-ui-muted mb-4">Pick a font style for the whole site.</p>
      <FontsEditor
        initial={initial}
        siteName={siteName}
        primary={String(colours.values.primary_color ?? "")}
        accent={String(colours.values.accent_color ?? "")}
      />
    </div>
  );
}
