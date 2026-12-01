import React from "react";
import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { getBooking } from "@/lib/bookings";
import BookingDetail from "@/components/admin/bookings/BookingDetail";

export const dynamic = "force-dynamic";

export default async function BookingDetailPage({ params }: { params: { id: string } }) {
  await requireAuth();
  const id = Number(params.id);
  if (!id) notFound();
  const found = await getBooking(id);
  if (!found) notFound();
  return (
    <BookingDetail
      booking={found.booking}
      reservations={found.reservations}
      itineraryTitle={found.itineraryTitle}
    />
  );
}
