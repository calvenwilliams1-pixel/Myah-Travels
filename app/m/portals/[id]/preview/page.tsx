import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalById, getPortalNotices } from "@/lib/portal";
import { getPortalItemsWithContent } from "@/lib/portal-items";
import { attachDerivedItems } from "@/lib/itineraries/attach-derived-items";
import PortalWall from "@/components/portal/PortalWall";
import { getAllSettings } from "@/lib/settings";
import { darkenHex } from "@/lib/theme";

export const dynamic = "force-dynamic";

export default async function MobilePortalPreviewPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const items = await getPortalItemsWithContent(portal.id);
  const notices = await getPortalNotices(portal.id);
  const itemsWithDerived = await attachDerivedItems(items);
  const settings = await getAllSettings();
  const primary = settings.primary_color || "#4a7c59";
  const brand = { from: primary, to: darkenHex(primary, 0.72) };

  return (
    <div>
      <Link
        href={`/m/portals/${portal.id}`}
        className="text-sm text-primary hover:underline"
      >
        ← {portal.name}
      </Link>
      <p className="text-xs text-gray-500 mt-2 mb-3">
        Preview — this is what your client sees. Nothing here is recorded.
      </p>
      <div className="-mx-4">
        <PortalWall
          portal={portal}
          items={itemsWithDerived}
          mode="admin-preview"
          brand={brand}
          notices={notices}
        />
      </div>
    </div>
  );
}
