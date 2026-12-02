import React from "react";
import { BackLink } from "@/components/ui/BackLink";
import { StaleEntitiesView } from "@/components/mobile/settings/StaleEntitiesView";
import { listStaleEntitiesForMobile } from "@/lib/mobile-api/settings-depth";

export const dynamic = "force-dynamic";

/** Old suggestions cleanup (parity fix slice G). */
export default async function MobileStalePage() {
  const { entities } = await listStaleEntitiesForMobile();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Old suggestions
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Saved names used once and not touched in 90+ days. Removing one only
        removes a future suggestion. It never affects existing trips.
      </p>
      <StaleEntitiesView initial={entities} />
    </div>
  );
}
