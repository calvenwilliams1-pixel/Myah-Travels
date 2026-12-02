"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Per-trip "Booking sheet" action (parity fix slice E) — the
 * desktop Itinerary Library button, phone-shaped. Creates a new
 * sheet prefilled from this trip and opens it (same as the
 * computer: every tap makes a fresh sheet).
 */

interface BookingSheetTripButtonProps {
  itineraryId: number;
  /** "text" for trip cards, "pill" for the trip hub jump bar. */
  variant?: "text" | "pill";
}

export default function BookingSheetTripButton({
  itineraryId,
  variant = "text",
}: BookingSheetTripButtonProps) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function create() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/m/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({ fromItineraryId: itineraryId }),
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
      setSaving(false);
    }
  }

  const className =
    variant === "pill"
      ? "whitespace-nowrap rounded-full border border-ui-border-strong bg-surface px-4 min-h-11 inline-flex items-center font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
      : "font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50";

  return (
    <span className="inline-flex flex-col items-start">
      <button type="button" onClick={create} disabled={saving} className={className}>
        {saving ? "Creating…" : "Booking sheet"}
      </button>
      {error && <span className="font-sans text-ui-caption text-ui-danger mt-1">{error}</span>}
    </span>
  );
}
