import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { listNoticesForMobile } from "@/lib/mobile-api/notices";
import NoticesManager from "@/components/mobile/NoticesManager";

export const dynamic = "force-dynamic";

export default async function MobileNoticesPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const { notices, memberCount } = await listNoticesForMobile(portal.id);

  return (
    <div>
      <Link
        href={`/m/portals/${portal.id}/wall`}
        className="text-sm text-primary hover:underline"
      >
        ← Wall Content
      </Link>
      <h1 className="text-xl font-semibold mt-2 mb-1">Notices</h1>
      <p className="text-sm text-gray-500 mb-4">
        Short announcements at the top of this trip&apos;s wall.
      </p>
      <NoticesManager
        portalId={portal.id}
        initialNotices={notices}
        memberCount={memberCount}
      />
    </div>
  );
}
