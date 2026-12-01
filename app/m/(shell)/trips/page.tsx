import React from "react";
import Link from "next/link";
import { Map } from "lucide-react";
import { getTripsOverview } from "@/lib/tracking";
import NewTripButton from "@/components/mobile/NewTripButton";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

export default async function MobileTripsPage() {
  const trips = await getTripsOverview();

  return (
    <div>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mb-4">Trips</h1>
      <NewTripButton />
      {trips.length === 0 ? (
        <EmptyState icon={Map} title="No itineraries yet." />
      ) : (
        <div className="space-y-3">
          {trips.map((trip) => (
            <Link
              key={trip.id}
              href={`/m/trips/${trip.id}`}
              className="block bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card hover:border-ui-border-strong transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <h2 className="font-sans text-ui-row font-semibold text-ui-text">{trip.title}</h2>
              {trip.portalName && (
                <p className="text-ui-secondary text-ui-muted mt-1">{trip.portalName}</p>
              )}
              <div className="text-ui-caption text-ui-muted mt-2 space-y-1">
                {trip.lastViewedAt ? (
                  <p>Client last looked {fmtDate(trip.lastViewedAt)}</p>
                ) : (
                  <p>Not opened by a client yet</p>
                )}
                {trip.updatedSinceView && (
                  <p>Updated since they last looked</p>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
