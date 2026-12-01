import React from "react";
import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { getPortalById } from "@/lib/portal";
import { listNoticesForMobile } from "@/lib/mobile-api/notices";
import { Card } from "@/components/ui/Card";
import PortalTabs from "@/components/admin/portals/PortalTabs";
import NoticesManager from "@/components/admin/portals/NoticesManager";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Notices | MyCalTravels Admin",
};

export default async function PortalNoticesPage({
  params,
}: {
  params: { id: string };
}) {
  await requireAuth();
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const { notices, memberCount, globalMemberCount } = await listNoticesForMobile(portal.id);

  return (
    <div className="space-y-6">
      <PortalTabs portalId={portal.id} />
      <div>
        <h2 className="text-2xl font-semibold">Notices</h2>
        <p className="text-sm text-gray-600">
          Short announcements at the top of this trip&apos;s wall.
        </p>
      </div>
      <Card>
        <NoticesManager
          portalId={portal.id}
          initialNotices={notices}
          memberCount={memberCount}
          globalMemberCount={globalMemberCount}
        />
      </Card>
    </div>
  );
}
