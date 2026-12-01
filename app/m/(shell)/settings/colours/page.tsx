import React from "react";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { ColoursEditor } from "@/components/mobile/settings/ColoursEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Site colours (settings surface v1, 2026-11-30). */
export default function MobileSettingsColoursPage() {
  const initial = getSettingsGroupForMobile("colours");
  const identity = getSettingsGroupForMobile("identity");
  const siteName = String(identity.values.site_name ?? "") || "MyCalTravels";

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Colours
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">Pick a colour set for the whole site.</p>
      <ColoursEditor initial={initial} siteName={siteName} />
    </div>
  );
}
