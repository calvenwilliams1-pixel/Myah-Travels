import React from "react";
import { listItineraryPhotos } from "@/lib/media";
import PhotosScreen from "@/components/mobile/PhotosScreen";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

/** Photos: every saved trip/post photo, manageable from the phone. */
export default async function MobilePhotosPage() {
  const initial = await listItineraryPhotos({ limit: 24 });

  return (
    <div>
      <BackLink href="/m/site">Your site</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">Photos</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Photos you&apos;ve added to trips and posts.
      </p>
      <PhotosScreen initial={initial} />
    </div>
  );
}
