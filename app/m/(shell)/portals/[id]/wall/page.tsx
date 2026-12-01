import React from "react";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { listItemsForMobile } from "@/lib/mobile-api/portals";
import { listNoticesForMobile } from "@/lib/mobile-api/notices";
import WallScreen from "@/components/mobile/WallScreen";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

export default async function MobileWallPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const { items, library, itineraryViews } = await listItemsForMobile(portal.id);
  const { notices } = await listNoticesForMobile(portal.id);

  return (
    <div>
      <BackLink href={`/m/portals/${portal.id}`}>{portal.name}</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">Wall Content</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        What clients see on this trip&apos;s wall.
      </p>
      <WallScreen
        portalId={portal.id}
        initialItems={items}
        initialLibrary={library}
        initialNoticeCount={notices.length}
        initialItineraryViews={itineraryViews}
      />
    </div>
  );
}
