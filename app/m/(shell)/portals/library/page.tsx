import React from "react";
import Link from "next/link";
import { listLibraryForMobile } from "@/lib/mobile-api/library";
import { listPortalsForMobile } from "@/lib/mobile-api/portals";
import LibraryScreen from "@/components/mobile/LibraryScreen";

export const dynamic = "force-dynamic";

/** Saved guides & files: the reusable pool for trip walls. */
export default async function MobileLibraryPage() {
  const [{ items }, { portals }] = await Promise.all([
    listLibraryForMobile(),
    listPortalsForMobile(),
  ]);

  return (
    <div>
      <Link
        href="/m/portals"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Portals
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">Saved guides &amp; files</h1>
      <p className="text-sm text-ui-muted mb-4">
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
