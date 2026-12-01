import React from "react";
import { notFound } from "next/navigation";
import { getPortalById } from "@/lib/portal";
import { getPortalForMobile } from "@/lib/mobile-api/portals";
import PortalEditForm from "@/components/mobile/PortalEditForm";
import { BackLink } from "@/components/ui/BackLink";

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
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href={`/m/portals/${portal.id}`}>{portal.name}</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-4">Trip Details &amp; Cover</h1>
      <PortalEditForm portal={portal} />
    </div>
  );
}
