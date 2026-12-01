import React from "react";
import { getSettingsGroupForMobile } from "@/lib/mobile-api/settings";
import { NameEditor } from "@/components/mobile/settings/NameEditor";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Site name & tagline (settings surface v1, 2026-11-30). */
export default function MobileSettingsNamePage() {
  const initial = getSettingsGroupForMobile("identity");

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Name and tagline
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">What your site is called.</p>
      <NameEditor initial={initial} />
    </div>
  );
}
