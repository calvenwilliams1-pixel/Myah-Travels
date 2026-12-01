import React from "react";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { FontsEditor } from "@/components/mobile/settings/FontsEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Site fonts (settings surface v1, 2026-11-30). */
export default function MobileSettingsFontsPage() {
  const initial = getSettingsGroupForMobile("fonts");
  const identity = getSettingsGroupForMobile("identity");
  const colours = getSettingsGroupForMobile("colours");
  const siteName = String(identity.values.site_name ?? "") || "MyCalTravels";

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Fonts
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">Pick a font style for the whole site.</p>
      <FontsEditor
        initial={initial}
        siteName={siteName}
        primary={String(colours.values.primary_color ?? "")}
        accent={String(colours.values.accent_color ?? "")}
      />
    </div>
  );
}
