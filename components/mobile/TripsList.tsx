"use client";

import React, { useState } from "react";
import Link from "next/link";
import UseAsTemplateSheet from "./UseAsTemplateSheet";
import BookingSheetTripButton from "./BookingSheetTripButton";

export interface TripCardData {
  id: number;
  title: string;
  portalName: string | null;
  isArchived: boolean;
  lastViewedAt: string | null;
  updatedSinceView: boolean;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

/** Trip cards with the use-as-template action (slice D) and the
 * booking-sheet action (slice E). */
export default function TripsList({ trips }: { trips: TripCardData[] }) {
  const [templateFor, setTemplateFor] = useState<TripCardData | null>(null);

  return (
    <div className="space-y-3">
      {trips.map((trip) => (
        <div
          key={trip.id}
          className="bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card"
        >
          <Link
            href={`/m/trips/${trip.id}`}
            className="block transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-ui"
          >
            <h2 className="font-sans text-ui-row font-semibold text-ui-text">{trip.title}</h2>
            {trip.portalName && (
              <p className="text-ui-secondary text-ui-muted mt-1">{trip.portalName}</p>
            )}
            <div className="text-ui-caption text-ui-muted mt-2 space-y-1">
              {trip.isArchived ? (
                <p>Archived — reusable as a template</p>
              ) : trip.lastViewedAt ? (
                <p>Client last looked {fmtDate(trip.lastViewedAt)}</p>
              ) : (
                <p>Not opened by a client yet</p>
              )}
              {trip.updatedSinceView && <p>Updated since they last looked</p>}
            </div>
          </Link>
          <div className="mt-1 flex flex-wrap items-start gap-x-4">
            <button
              type="button"
              onClick={() => setTemplateFor(trip)}
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Use as template
            </button>
            <BookingSheetTripButton itineraryId={trip.id} />
          </div>
        </div>
      ))}

      {templateFor && (
        <UseAsTemplateSheet
          itineraryId={templateFor.id}
          itineraryTitle={templateFor.title}
          onClose={() => setTemplateFor(null)}
        />
      )}
    </div>
  );
}
