import React from "react";
import Link from "next/link";
import { listPortalsForMobile } from "@/lib/mobile-api/portals";
import NewPortalButton from "@/components/mobile/NewPortalButton";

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
  const { portals } = await listPortalsForMobile();

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Portals</h1>
      <p className="text-sm text-gray-500 mb-4">
        Client trips, links and documents
      </p>

      <NewPortalButton />

      {portals.length === 0 && (
        <p className="text-sm text-gray-500 py-6 text-center">
          No portals yet. Create your first one above.
        </p>
      )}

      {portals.map((portal) => (
        <Link
          key={portal.id}
          href={`/m/portals/${portal.id}`}
          className="block rounded-xl bg-white border border-gray-200 p-4 mb-3"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium text-gray-900">{portal.name}</p>
            {portal.isPromo && (
              <span className="text-xs font-semibold bg-primary/10 text-primary rounded-full px-2 py-0.5 shrink-0">
                Promo
              </span>
            )}
          </div>
          <p className="text-sm text-gray-500 mt-1">
            {portal.isPromo
              ? "Permanent deals portal"
              : portal.departureDate || portal.returnDate
                ? `${fmtDate(portal.departureDate) || "—"} to ${fmtDate(portal.returnDate) || "—"}`
                : "No dates yet"}
          </p>
          <p className="text-xs text-gray-400 mt-2">
            {portal.memberCount} traveller{portal.memberCount === 1 ? "" : "s"}
            {" · "}
            {fmtAgo(portal.lastActivityAt)}
          </p>
        </Link>
      ))}
    </div>
  );
}
