import React from "react";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { PortalEditor } from "@/components/mobile/settings/PortalEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Client portal wording (per-portal offline PWA, 2026-12-01). */
export default function MobileSettingsPortalPage() {
  const initial = getSettingsGroupForMobile("portal");

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Client portals
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">What clients see on their trip pages.</p>
      <PortalEditor initial={initial} />
    </div>
  );
}
