import React from "react";
import { getPortals } from "@/lib/portal";
import LastPortalCard from "@/components/mobile/LastPortalCard";
import PortalPreviewLink from "@/components/mobile/PortalPreviewLink";

export const dynamic = "force-dynamic";

export default async function MobilePreviewListPage() {
  const portals = await getPortals();

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Preview</h1>
      <p className="text-sm text-gray-500 mb-4">
        See a trip the way your client sees it.
      </p>
      <LastPortalCard portals={portals.map((p) => ({ id: p.id, name: p.name }))} />
      {portals.length === 0 ? (
        <p className="text-sm text-gray-500">No portals yet.</p>
      ) : (
        <div className="space-y-3">
          {portals.map((portal) => (
            <PortalPreviewLink
              key={portal.id}
              portalId={portal.id}
              className="flex items-center justify-between bg-white border border-gray-200 rounded-lg p-4 shadow-sm hover:border-gray-300"
            >
              <span className="font-medium text-gray-900">{portal.name}</span>
              <span className="text-primary text-sm font-medium">View →</span>
            </PortalPreviewLink>
          ))}
        </div>
      )}
    </div>
  );
}
