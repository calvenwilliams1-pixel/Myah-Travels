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
        className="text-sm text-primary hover:underline"
      >
        ← {portal.name}
      </Link>
      <h1 className="text-xl font-semibold mt-2 mb-1">Wall Content</h1>
      <p className="text-sm text-gray-500 mb-4">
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
