import React from "react";
import { notFound } from "next/navigation";
import { getBooking } from "@/lib/bookings";
import BookingDetailMobile from "@/components/mobile/BookingDetailMobile";

export const dynamic = "force-dynamic";

/** One booking sheet on the phone: tap-to-copy sheet + editor. */
export default async function MobileBookingDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const id = Number(params.id);
  if (!id) notFound();
  const found = await getBooking(id);
  if (!found) notFound();
  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BookingDetailMobile
        booking={found.booking}
        reservations={found.reservations}
        itineraryTitle={found.itineraryTitle}
      />
    </div>
  );
}
