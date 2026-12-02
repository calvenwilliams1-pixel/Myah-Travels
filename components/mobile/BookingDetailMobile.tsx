"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BackLink } from "@/components/ui/BackLink";
import BookingSheetMobile from "./BookingSheetMobile";
import BookingEditorMobile from "./BookingEditorMobile";
import type { BookingRow, ReservationRow } from "@/lib/bookings";

/**
 * Booking sheet detail on the phone (parity fix slice E): the
 * tap-to-copy sheet is the default view (the point of the
 * feature); Edit is one tap away. Delete asks first. Same
 * record as the computer — marks and edits match both places.
 */

interface BookingDetailMobileProps {
  booking: BookingRow;
  reservations: ReservationRow[];
  itineraryTitle: string | null;
}

export default function BookingDetailMobile({
  booking,
  reservations,
  itineraryTitle,
}: BookingDetailMobileProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"sheet" | "edit">("sheet");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = booking.clientName?.trim() || "Booking sheet";
  const dateLine = [booking.tripStart, booking.tripEnd].filter(Boolean).join(" to ");

  async function handleDelete() {
    setIsDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/bookings/${booking.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (!res.ok) throw new Error("Delete failed");
      router.push("/m/bookings");
      router.refresh();
    } catch {
      setError("Couldn't delete this sheet — try again in a moment.");
      setIsDeleting(false);
    }
  }

  return (
    <div>
      <BackLink href="/m/bookings">Booking Sheets</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2">{title}</h1>
      <p className="mt-1 font-sans text-ui-secondary text-ui-muted">
        {[dateLine || null, `Booked by ${booking.bookedBy}`].filter(Boolean).join(" · ")}
        {itineraryTitle && booking.itineraryId ? (
          <>
            {" · from "}
            <Link
              href={`/m/trips/${booking.itineraryId}`}
              className="text-[var(--color-primary-text)] hover:underline"
            >
              {itineraryTitle}
            </Link>
          </>
        ) : null}
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {mode === "sheet" ? (
          <Button variant="subtle" size="touch" icon={Pencil} onClick={() => setMode("edit")}>
            Edit
          </Button>
        ) : (
          <Button variant="subtle" size="touch" icon={ClipboardList} onClick={() => setMode("sheet")}>
            Sheet
          </Button>
        )}
        {confirmingDelete ? (
          <>
            <Button variant="danger" size="touch" onClick={handleDelete} isLoading={isDeleting}>
              Delete for good
            </Button>
            <Button
              variant="subtle"
              size="touch"
              onClick={() => setConfirmingDelete(false)}
              disabled={isDeleting}
            >
              Keep it
            </Button>
          </>
        ) : (
          <Button variant="subtle" size="touch" icon={Trash2} onClick={() => setConfirmingDelete(true)}>
            Delete
          </Button>
        )}
      </div>

      {error && (
        <p className="mt-4 rounded-ui border border-ui-danger/30 bg-surface px-3 py-2 font-sans text-ui-secondary text-ui-danger">
          {error}
        </p>
      )}

      <div className="mt-6">
        {mode === "sheet" ? (
          <>
            <p className="mb-4 font-sans text-ui-secondary text-ui-muted">
              Tap a row to copy it, then paste into ClientLinq. Rows you've copied stay marked,
              even if you close this and come back.
            </p>
            <BookingSheetMobile bookingId={booking.id} booking={booking} reservations={reservations} />
          </>
        ) : (
          <BookingEditorMobile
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
    </div>
  );
}
