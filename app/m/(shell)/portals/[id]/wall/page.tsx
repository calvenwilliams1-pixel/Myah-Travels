import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { listItemsForMobile } from "@/lib/mobile-api/portals";
import { listNoticesForMobile } from "@/lib/mobile-api/notices";
import WallScreen from "@/components/mobile/WallScreen";

export const dynamic = "force-dynamic";

export default async function MobileWallPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const { items, library } = await listItemsForMobile(portal.id);
  const { notices } = await listNoticesForMobile(portal.id);

  return (
    <div>
      <Link
        href={`/m/portals/${portal.id}`}
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← {portal.name}
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">Wall Content</h1>
      <p className="text-sm text-ui-muted mb-4">
        What clients see on this trip&apos;s wall.
      </p>
      <WallScreen
        portalId={portal.id}
        initialItems={items}
        initialLibrary={library}
        initialNoticeCount={notices.length}
      />
    </div>
  );
}
