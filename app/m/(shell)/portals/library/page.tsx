import React from "react";
import { listLibraryForMobile } from "@/lib/mobile-api/library";
import { listPortalsForMobile } from "@/lib/mobile-api/portals";
import LibraryScreen from "@/components/mobile/LibraryScreen";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Saved guides & files: the reusable pool for trip walls. */
export default async function MobileLibraryPage() {
  const [{ items }, { portals }] = await Promise.all([
    listLibraryForMobile(),
    listPortalsForMobile(),
  ]);

  return (
    <div>
      <BackLink href="/m/portals">Portals</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">Saved guides &amp; files</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Add once, use on any trip.
      </p>
      <LibraryScreen
        initialItems={items}
        portals={portals.map((p) => ({
          id: p.id,
          name: p.name,
          departureDate: p.departureDate,
          returnDate: p.returnDate,
        }))}
      />
    </div>
  );
}
