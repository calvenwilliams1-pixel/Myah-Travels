import React from "react";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { LogoEditor } from "@/components/mobile/settings/LogoEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Site logo (settings surface v1.2, 2026-11-30). */
export default function MobileSettingsLogoPage() {
  const initial = getSettingsGroupForMobile("logo");
  const identity = getSettingsGroupForMobile("identity");
  const siteName = String(identity.values.site_name ?? "") || "MyCalTravels";

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Logo
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">Shown at the top of every page.</p>
      <LogoEditor initial={initial} siteName={siteName} />
    </div>
  );
}
