import React from "react";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { listNoticesForMobile } from "@/lib/mobile-api/notices";
import NoticesManager from "@/components/mobile/NoticesManager";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

export default async function MobileNoticesPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const { notices, memberCount, globalMemberCount } = await listNoticesForMobile(portal.id);

  return (
    <div>
      <BackLink href={`/m/portals/${portal.id}/wall`}>Wall Content</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">Notices</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Short announcements at the top of this trip&apos;s wall.
      </p>
      <NoticesManager
        portalId={portal.id}
        initialNotices={notices}
        memberCount={memberCount}
        globalMemberCount={globalMemberCount}
      />
    </div>
  );
}
