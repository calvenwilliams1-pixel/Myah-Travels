import React from "react";
import { notFound } from "next/navigation";
import { getPortalById, getPortalNotices } from "@/lib/portal";
import { getPortalItemsWithContent } from "@/lib/portal-items";
import { attachDerivedItems } from "@/lib/itineraries/attach-derived-items";
import PortalWall from "@/components/portal/PortalWall";
import ExitPreviewPill from "@/components/mobile/ExitPreviewPill";
import { getAllSettings } from "@/lib/settings";
import { darkenHex } from "@/lib/theme";

export const dynamic = "force-dynamic";

/**
 * Bare client preview (preview plan Slice 3): the real client wall,
 * full-bleed with no /m chrome, exactly as the client sees it.
 * Admin-preview mode records no view tracking. The only additions
 * are the floating exit pill and watermark.
 */
export default async function MobilePortalPreviewPage({
  params,
}: {
  params: { id: string };
}) {
  const portal = await getPortalById(Number(params.id));
  if (!portal || portal.deletedAt) notFound();

  const items = await getPortalItemsWithContent(portal.id);
  const notices = await getPortalNotices(portal.id, { includeGlobal: true });
  const itemsWithDerived = await attachDerivedItems(items);
  const settings = await getAllSettings();
  const primary = settings.primary_color || "#4a7c59";
  const brand = { from: primary, to: darkenHex(primary, 0.72) };

  return (
    <div className="min-h-screen">
      <PortalWall
        portal={portal}
        items={itemsWithDerived}
        mode="admin-preview"
        brand={brand}
        notices={notices}
      />
      <ExitPreviewPill portalId={portal.id} />
    </div>
  );
}
