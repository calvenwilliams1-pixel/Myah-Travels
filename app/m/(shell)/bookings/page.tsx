import React from "react";
import { listBookings } from "@/lib/bookings";
import { BackLink } from "@/components/ui/BackLink";
import BookingsList from "@/components/mobile/BookingsList";

export const dynamic = "force-dynamic";

/**
 * Booking Sheets list on the phone (parity fix slice E). Agent-
 * only working records for ClientLinq invoicing — the same
 * sheets as the computer's Booking Sheets page.
 */
export default async function MobileBookingsPage() {
  const rows = await listBookings();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/trips">Trips</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Booking Sheets
      </h1>
      <p className="font-sans text-ui-secondary text-ui-muted mb-4">
        Copy-ready sheets for keying bookings into ClientLinq.
      </p>
      <BookingsList
        bookings={rows.map((r) => ({
          id: r.id,
          clientName: r.clientName,
          tripStart: r.tripStart,
          tripEnd: r.tripEnd,
          itineraryTitle: r.itineraryTitle,
          reservationCount: r.reservationCount,
          copiedCount: r.copiedCount,
        }))}
      />
    </div>
  );
}
