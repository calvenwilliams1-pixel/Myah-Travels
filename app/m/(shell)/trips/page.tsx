import React from "react";
import Link from "next/link";
import { ClipboardList, Map } from "lucide-react";
import { getTripsOverview } from "@/lib/tracking";
import { listBookings } from "@/lib/bookings";
import NewTripButton from "@/components/mobile/NewTripButton";
import TripsList from "@/components/mobile/TripsList";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconBadge } from "@/components/ui/IconBadge";

export const dynamic = "force-dynamic";

/**
 * Trips tab (parity fix slice D): search + All/Live/Archived
 * filters + use-as-template, mirroring the desktop Itinerary
 * Library. Filtering happens server-side via searchParams, the
 * same shape as the desktop page.
 */
export default async function MobileTripsPage({
  searchParams,
}: {
  searchParams?: { filter?: string; q?: string };
}) {
  const filter =
    searchParams?.filter === "live" || searchParams?.filter === "archived"
      ? searchParams.filter
      : "all";
  const q = (searchParams?.q ?? "").trim();
  const trips = await getTripsOverview({ filter, q });
  const bookingCount = (await listBookings()).length;

  const filterLink = (value: string, label: string) => {
    const params = new URLSearchParams();
    if (value !== "all") params.set("filter", value);
    if (q) params.set("q", q);
    const qs = params.toString();
    const active = filter === value;
    return (
      <Link
        key={value}
        href={qs ? `/m/trips?${qs}` : "/m/trips"}
        className={`whitespace-nowrap rounded-full border px-4 min-h-11 inline-flex items-center font-sans text-ui-secondary font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          active
            ? "bg-primary text-[var(--color-on-primary)] border-primary"
            : "bg-surface text-ui-text border-ui-border-strong"
        }`}
      >
        {label}
      </Link>
    );
  };

  return (
    <div>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mb-4">Trips</h1>
      <NewTripButton />

      {/* Booking Sheets entry (parity fix slice E): the desktop
          Itinerary Library's booking-sheet flow, phone-shaped. */}
      <Link
        href="/m/bookings"
        className="mb-4 flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card transition duration-press hover:border-primary active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        <IconBadge icon={ClipboardList} tone="amber" size="lg" />
        <span className="min-w-0 flex-1">
          <span className="block font-sans text-ui-row font-semibold text-ui-text">
            Booking sheets
          </span>
          <span className="block font-sans text-ui-secondary text-ui-muted mt-1">
            {bookingCount > 0
              ? `${bookingCount} ${bookingCount === 1 ? "sheet" : "sheets"} for ClientLinq`
              : "Copy-ready sheets for ClientLinq invoicing"}
          </span>
        </span>
      </Link>

      <form className="flex gap-2 mb-3" action="/m/trips" method="get">
        {filter !== "all" && <input type="hidden" name="filter" value={filter} />}
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Search by name…"
          className="flex-1 min-w-0 rounded-ui border border-ui-border-strong bg-surface px-3 py-2 font-sans text-ui-secondary text-ui-text min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        />
        <button
          type="submit"
          className="rounded-ui border border-ui-border-strong bg-surface px-4 font-sans text-ui-secondary font-medium text-ui-text min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Search
        </button>
      </form>

      <div className="flex gap-2 mb-4">
        {filterLink("all", "All")}
        {filterLink("live", "Live")}
        {filterLink("archived", "Archived")}
      </div>

      {trips.length === 0 ? (
        <EmptyState
          icon={Map}
          title={
            q || filter !== "all" ? "No trips match that." : "No itineraries yet."
          }
        />
      ) : (
        <TripsList
          trips={trips.map((t) => ({
            id: t.id,
            title: t.title,
            portalName: t.portalName,
            isArchived: t.isArchived,
            lastViewedAt: t.lastViewedAt,
            updatedSinceView: t.updatedSinceView,
          }))}
        />
      )}
    </div>
  );
}
