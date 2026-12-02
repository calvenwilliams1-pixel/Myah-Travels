"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import BookingFromTripSheet from "./BookingFromTripSheet";

/**
 * Booking Sheets list on the phone (parity fix slice E) — the
 * desktop list, phone-shaped. Agent-only working records for
 * ClientLinq invoicing. Start one blank, or prefilled from a
 * trip (here, or from the trip itself in Trips).
 */

export interface BookingCardData {
  id: number;
  clientName: string | null;
  tripStart: string | null;
  tripEnd: string | null;
  itineraryTitle: string | null;
  reservationCount: number;
  copiedCount: number;
}

export default function BookingsList({ bookings }: { bookings: BookingCardData[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function createBlank() {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/m/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.id) {
        router.push(`/m/bookings/${data.id}`);
        return;
      }
      setError(data?.error?.message ?? "Couldn't create the sheet. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-4">
        <Button size="touch" icon={Plus} onClick={createBlank} isLoading={creating}>
          New booking sheet
        </Button>
        <Button variant="subtle" size="touch" icon={ClipboardList} onClick={() => setPickerOpen(true)}>
          Start from a trip
        </Button>
      </div>

      {error && (
        <p className="mb-4 font-sans text-ui-secondary text-ui-danger">{error}</p>
      )}

      {bookings.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No booking sheets yet. Create one here, or from any trip."
        />
      ) : (
        <div className="space-y-3">
          {bookings.map((b) => (
            <Link
              key={b.id}
              href={`/m/bookings/${b.id}`}
              className="block bg-surface border border-ui-border rounded-ui-lg p-4 shadow-card transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <h2 className="font-sans text-ui-row font-semibold text-ui-text">
                {b.clientName?.trim() || "Untitled booking"}
              </h2>
              <p className="font-sans text-ui-secondary text-ui-muted mt-1">
                {[
                  [b.tripStart, b.tripEnd].filter(Boolean).join(" to ") || null,
                  b.itineraryTitle ? `from ${b.itineraryTitle}` : null,
                  `${b.reservationCount} reservation${b.reservationCount === 1 ? "" : "s"}`,
                  b.copiedCount > 0 ? `${b.copiedCount} fields copied` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </Link>
          ))}
        </div>
      )}

      {pickerOpen && <BookingFromTripSheet onClose={() => setPickerOpen(false)} />}
    </div>
  );
}
