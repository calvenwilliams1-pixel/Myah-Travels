import React from "react";
import { getPortals } from "@/lib/portal";
import LastPortalCard from "@/components/mobile/LastPortalCard";
import PortalPreviewLink from "@/components/mobile/PortalPreviewLink";

export const dynamic = "force-dynamic";

export default async function MobilePreviewListPage() {
  const portals = await getPortals();

  return (
    <div>
      <h1 className="font-sans text-[20px] font-semibold leading-[26px] text-ui-text mb-1">Preview</h1>
      <p className="text-sm text-ui-muted mb-4">
        See a trip the way your client sees it.
      </p>
      {/* Welcome editor (2026-11-30): the public homepage, as a
          visitor sees it. Plain anchor = fresh navigation. */}
      <a
        href="/"
        className="mb-3 flex items-center justify-between bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card hover:border-ui-border-strong transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span>
          <span className="block font-medium text-ui-text">Your homepage</span>
          <span className="block text-sm text-ui-muted">See it the way a visitor does</span>
        </span>
        <span className="font-sans text-[var(--color-primary-text)] text-sm font-medium">View →</span>
      </a>
      <LastPortalCard portals={portals.map((p) => ({ id: p.id, name: p.name }))} />
      {portals.length === 0 ? (
        <p className="text-sm text-ui-muted">No portals yet.</p>
      ) : (
        <div className="space-y-3">
          {portals.map((portal) => (
            <PortalPreviewLink
              key={portal.id}
              portalId={portal.id}
              className="flex items-center justify-between bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card hover:border-ui-border-strong transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="font-medium text-ui-text">{portal.name}</span>
              <span className="font-sans text-[var(--color-primary-text)] text-sm font-medium">View →</span>
            </PortalPreviewLink>
          ))}
        </div>
      )}
    </div>
  );
}
