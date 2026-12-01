"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import BookingSheet from "./BookingSheet";
import BookingEditor from "./BookingEditor";
import type { BookingRow, ReservationRow } from "@/lib/bookings";

/**
 * Booking sheet detail: the copy sheet is the default view (the
 * point of the feature); Edit is one tap away. Delete asks first.
 */

interface BookingDetailProps {
  booking: BookingRow;
  reservations: ReservationRow[];
  itineraryTitle: string | null;
}

export default function BookingDetail({ booking, reservations, itineraryTitle }: BookingDetailProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"sheet" | "edit">("sheet");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = booking.clientName?.trim() || "Booking sheet";
  const dateLine = [booking.tripStart, booking.tripEnd].filter(Boolean).join(" → ");

  async function handleDelete() {
    setIsDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/bookings/${booking.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      router.push("/admin/bookings");
      router.refresh();
    } catch {
      setError("Couldn't delete this sheet — try again in a moment.");
      setIsDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/bookings" className="text-sm text-primary hover:underline">
            ← Booking Sheets
          </Link>
          <h2 className="mt-1 text-2xl font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-gray-500">
            {[dateLine || null, `Booked by ${booking.bookedBy}`].filter(Boolean).join(" · ")}
            {itineraryTitle && booking.itineraryId ? (
              <>
                {" · from "}
                <Link
                  href={`/admin/itineraries/${booking.itineraryId}/preview`}
                  className="text-primary hover:underline"
                >
                  {itineraryTitle}
                </Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex gap-2">
          {mode === "sheet" ? (
            <Button variant="secondary" icon={Pencil} onClick={() => setMode("edit")}>
              Edit
            </Button>
          ) : (
            <Button variant="secondary" icon={ClipboardList} onClick={() => setMode("sheet")}>
              Sheet
            </Button>
          )}
          {confirmingDelete ? (
            <>
              <Button variant="danger" onClick={handleDelete} isLoading={isDeleting}>
                Delete for good
              </Button>
              <Button variant="ghost" onClick={() => setConfirmingDelete(false)} disabled={isDeleting}>
                Keep it
              </Button>
            </>
          ) : (
            <Button variant="ghost" icon={Trash2} onClick={() => setConfirmingDelete(true)}>
              Delete
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {mode === "sheet" ? (
        <>
          <p className="max-w-[640px] text-sm text-gray-500">
            Click a row to copy it, then paste into ClientLinq. Rows you've copied stay marked,
            even if you close this and come back.
          </p>
          <BookingSheet bookingId={booking.id} booking={booking} reservations={reservations} />
        </>
      ) : (
        <BookingEditor
          booking={booking}
          reservations={reservations}
          onSaved={() => {
            setMode("sheet");
            router.refresh();
          }}
          onCancel={() => setMode("sheet")}
        />
      )}
    </div>
  );
}
