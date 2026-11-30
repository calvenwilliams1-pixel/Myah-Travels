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
        className="text-sm text-primary hover:underline"
      >
        ← {portal.name}
      </Link>
      <h1 className="text-xl font-semibold mt-2 mb-4">Trip Details &amp; Cover</h1>
      <PortalEditForm portal={portal} />
    </div>
  );
}
