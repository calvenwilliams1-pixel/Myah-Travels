import React from "react";
import Link from "next/link";
import { listItineraryPhotos } from "@/lib/media";
import PhotosScreen from "@/components/mobile/PhotosScreen";

export const dynamic = "force-dynamic";

/** Photos: every saved trip/post photo, manageable from the phone. */
export default async function MobilePhotosPage() {
  const initial = await listItineraryPhotos({ limit: 24 });

  return (
    <div>
      <Link
        href="/m/site"
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Your site
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">Photos</h1>
      <p className="text-sm text-ui-muted mb-4">
        Photos you&apos;ve added to trips and posts.
      </p>
      <PhotosScreen initial={initial} />
    </div>
  );
}
