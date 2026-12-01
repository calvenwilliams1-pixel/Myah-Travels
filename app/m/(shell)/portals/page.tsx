import React from "react";
import Link from "next/link";
import { FolderOpen, Luggage } from "lucide-react";
import { listPortalsForMobile } from "@/lib/mobile-api/portals";
import NewPortalButton from "@/components/mobile/NewPortalButton";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconBadge } from "@/components/ui/IconBadge";
import { RestorePortalButton } from "@/components/mobile/PortalManage";
import { SectionHeader } from "@/components/ui/SectionHeader";

export const dynamic = "force-dynamic";

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function fmtAgo(iso: string | null): string {
  if (!iso) return "No client visits yet";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return "Client visited today";
  if (days === 1) return "Client visited yesterday";
  if (days < 30) return `Client visited ${days} days ago`;
  return `Client visited ${new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  })}`;
}

/** Portals hub: her active client trips, promo pinned first. */
export default async function MobilePortalsPage() {
  const { portals, archived, deleted } = await listPortalsForMobile();

  return (
    <div>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mb-1">Portals</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Client trips, links and documents
      </p>

      <Link
        href="/m/portals/library"
        className="flex items-center gap-3 rounded-ui-lg bg-surface border border-ui-border p-4 mb-3 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <IconBadge icon={FolderOpen} tone="amber" />
        <span className="min-w-0 flex-1">
          <span className="block font-sans font-medium text-ui-text">Saved guides &amp; files</span>
          <span className="block text-ui-secondary text-ui-muted mt-1">Add once, use on any trip</span>
        </span>
      </Link>

      <NewPortalButton />

      {portals.length === 0 && (
        <EmptyState icon={Luggage} title="No portals yet. Create your first one above." />
      )}

      <div className="md:grid md:grid-cols-2 md:gap-3">
      {portals.map((portal) => (
        <Link
          key={portal.id}
          href={`/m/portals/${portal.id}`}
          className="block rounded-ui-lg bg-surface border border-ui-border p-4 mb-3 md:mb-0 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-sans font-medium text-ui-text">{portal.name}</p>
            {portal.isPromo && (
              <Chip tone="brand" dot className="shrink-0">
                Promo
              </Chip>
            )}
          </div>
          <p className="text-ui-secondary text-ui-muted mt-1">
            {portal.isPromo
              ? "Permanent deals portal"
              : portal.departureDate || portal.returnDate
                ? `${fmtDate(portal.departureDate) || "—"} to ${fmtDate(portal.returnDate) || "—"}`
                : "No dates yet"}
          </p>
          <p className="text-ui-caption text-ui-subtle mt-2">
            {portal.memberCount} traveller{portal.memberCount === 1 ? "" : "s"}
            {" · "}
            {fmtAgo(portal.lastActivityAt)}
          </p>
        </Link>
      ))}
      </div>

      {archived.length > 0 && (
        <div className="mt-8">
          <SectionHeader>Archived ({archived.length})</SectionHeader>
          <p className="text-ui-secondary text-ui-muted mb-3">
            Clients can&apos;t open these. Open one to restore it.
          </p>
          {archived.map((portal) => (
            <Link
              key={portal.id}
              href={`/m/portals/${portal.id}`}
              className="block rounded-ui-lg bg-surface border border-ui-border p-4 mb-3 shadow-card opacity-80 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-sans font-medium text-ui-text">{portal.name}</p>
                <Chip tone="neutral" className="shrink-0">
                  Archived
                </Chip>
              </div>
              <p className="text-ui-secondary text-ui-muted mt-1">
                {portal.departureDate || portal.returnDate
                  ? `${fmtDate(portal.departureDate) || "—"} to ${fmtDate(portal.returnDate) || "—"}`
                  : "No dates"}
              </p>
            </Link>
          ))}
        </div>
      )}

      {deleted.length > 0 && (
        <div className="mt-8">
          <SectionHeader>Deleted ({deleted.length})</SectionHeader>
          <p className="text-ui-secondary text-ui-muted mb-3">
            Deleted portals can be brought back.
          </p>
          {deleted.map((portal) => (
            <div
              key={portal.id}
              className="rounded-ui-lg bg-surface border border-ui-border p-4 mb-3 shadow-card opacity-80"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-sans font-medium text-ui-text">{portal.name}</p>
                <RestorePortalButton portalId={portal.id} />
              </div>
              <p className="text-ui-secondary text-ui-muted mt-1">
                {portal.departureDate || portal.returnDate
                  ? `${fmtDate(portal.departureDate) || "—"} to ${fmtDate(portal.returnDate) || "—"}`
                  : "No dates"}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
