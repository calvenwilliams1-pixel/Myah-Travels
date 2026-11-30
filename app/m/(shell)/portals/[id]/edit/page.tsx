import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { getPortalForMobile } from "@/lib/mobile-api/portals";
import PortalEditForm from "@/components/mobile/PortalEditForm";

export const dynamic = "force-dynamic";

export default async function MobilePortalEditPage({
  params,
}: {
  params: { id: string };
}) {
  const portalRow = await getPortalById(Number(params.id));
  if (!portalRow || portalRow.deletedAt) notFound();

  const portal = await getPortalForMobile(portalRow.id);

  return (
    <div>
      <Link
        href={`/m/portals/${portal.id}`}
        className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        ← {portal.name}
      </Link>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mt-2 mb-4">Trip Details &amp; Cover</h1>
      <PortalEditForm portal={portal} />
    </div>
  );
}
