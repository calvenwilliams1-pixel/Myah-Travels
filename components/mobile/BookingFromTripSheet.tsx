"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { LABEL_CLASSES, SELECT_CLASSES } from "@/components/ui/Field";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";

interface TripOption {
  id: number;
  title: string;
}

/**
 * Start a booking sheet from a trip (parity fix slice E) — the
 * desktop Itinerary Library's "Booking sheet" button, phone-
 * shaped: pick the trip, the sheet comes prefilled from it, land
 * on the new sheet. Everything prefilled can be corrected in
 * Edit; nothing is invented.
 */
export default function BookingFromTripSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [trips, setTrips] = useState<TripOption[] | null>(null);
  const [tripId, setTripId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    let cancelled = false;
    fetch("/api/m/trips", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        const list: TripOption[] = (d?.trips ?? []).map(
          (t: { id: number; title: string }) => ({ id: t.id, title: t.title })
        );
        setTrips(list);
        if (list.length > 0) setTripId(list[0].id);
      })
      .catch(() => {
        if (!cancelled) setTrips([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    if (!tripId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/m/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({ fromItineraryId: tripId }),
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

  return (
    <Sheet
      title="Start from a trip"
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
      footer={
        <button
          type="button"
          disabled={saving || !tripId}
          onClick={save}
          className={CTA_PRIMARY}
        >
          {saving ? "Creating…" : "Create sheet"}
        </button>
      }
    >
      <p className="font-sans text-ui-secondary text-ui-muted mb-3">
        Fills the sheet in from the trip — client, dates, hotels and flights. You can fix
        anything afterwards.
      </p>

      <label className={LABEL_CLASSES}>Trip</label>
      <select
        value={tripId ?? ""}
        onChange={(e) => setTripId(Number(e.target.value))}
        className={`${SELECT_CLASSES} mb-3`}
        aria-label="Trip"
      >
        {trips === null && <option value="">Loading…</option>}
        {trips !== null && trips.length === 0 && <option value="">No trips yet</option>}
        {(trips ?? []).map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>

      {error && <p className="font-sans text-ui-secondary text-ui-danger mt-3">{error}</p>}
    </Sheet>
  );
}
