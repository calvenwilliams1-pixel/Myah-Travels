import React from "react";
import { getPortals } from "@/lib/portal";
import LastPortalCard from "@/components/mobile/LastPortalCard";
import PortalPreviewLink from "@/components/mobile/PortalPreviewLink";
import { ArrowRight } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export const dynamic = "force-dynamic";

export default async function MobilePreviewListPage() {
  const portals = await getPortals();

  return (
    <div>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mb-1">Preview</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        See a trip the way your client sees it.
      </p>
      {/* Welcome editor (2026-11-30): the public homepage, as a
          visitor sees it. Plain anchor = fresh navigation. */}
      <a
        href="/"
        className="mb-3 flex items-center justify-between bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card hover:border-ui-border-strong transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span>
          <span className="block font-medium text-ui-text">Your homepage</span>
          <span className="block text-ui-secondary text-ui-muted">See it the way a visitor does</span>
        </span>
        <span className="inline-flex items-center gap-1 font-sans text-[var(--color-primary-text)] text-ui-secondary font-medium">View <Icon icon={ArrowRight} size={16} /></span>
      </a>
      <LastPortalCard portals={portals.map((p) => ({ id: p.id, name: p.name }))} />
      {portals.length === 0 ? (
        <p className="text-ui-secondary text-ui-muted">No portals yet.</p>
      ) : (
        <div className="space-y-3">
          {portals.map((portal) => (
            <PortalPreviewLink
              key={portal.id}
              portalId={portal.id}
              className="flex items-center justify-between bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card hover:border-ui-border-strong transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="font-medium text-ui-text">{portal.name}</span>
              <span className="inline-flex items-center gap-1 font-sans text-[var(--color-primary-text)] text-ui-secondary font-medium">View <Icon icon={ArrowRight} size={16} /></span>
            </PortalPreviewLink>
          ))}
        </div>
      )}
    </div>
  );
}
