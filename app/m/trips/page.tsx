import React from "react";
import Link from "next/link";
import { getTripsOverview } from "@/lib/tracking";
import NewTripButton from "@/components/mobile/NewTripButton";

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
      <h1 className="text-xl font-semibold mb-4">Trips</h1>
      <NewTripButton />
      {trips.length === 0 ? (
        <p className="text-sm text-gray-500">No itineraries yet.</p>
      ) : (
        <div className="space-y-3">
          {trips.map((trip) => (
            <Link
              key={trip.id}
              href={`/m/trips/${trip.id}`}
              className="block bg-white border border-gray-200 rounded-lg p-4 shadow-sm hover:border-gray-300"
            >
              <h2 className="font-semibold text-gray-900">{trip.title}</h2>
              {trip.portalName && (
                <p className="text-sm text-gray-500 mt-0.5">{trip.portalName}</p>
              )}
              <div className="text-xs text-gray-500 mt-2 space-y-0.5">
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
