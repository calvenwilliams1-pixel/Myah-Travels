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
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← Wall Content
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-1">Notices</h1>
      <p className="text-sm text-ui-muted mb-4">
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
