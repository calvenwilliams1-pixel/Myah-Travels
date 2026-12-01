"use client";

import React, { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { Copy } from "lucide-react";

interface TripOption {
  id: number;
  title: string;
  portalName: string | null;
}

interface SegmentOption {
  id: number;
  title: string;
  date: string;
}

/**
 * Copy a plan item from another trip into the selected day
 * (parity fix slice D) — the desktop CopySegmentModal, phone-
 * shaped: pick a trip, then pick the item. Same copy writer.
 */
export default function CopyFromTripSheet({
  itineraryId,
  date,
  dateLabel,
  onClose,
  onCopied,
}: {
  itineraryId: number;
  date: string;
  dateLabel: string;
  onClose: () => void;
  onCopied: () => void;
}) {
  const [trips, setTrips] = useState<TripOption[] | null>(null);
  const [pickedTrip, setPickedTrip] = useState<TripOption | null>(null);
  const [segments, setSegments] = useState<SegmentOption[] | null>(null);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/m/trips", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        const all: TripOption[] = (d?.trips ?? [])
          .filter((t: TripOption) => t.id !== itineraryId)
          .map((t: TripOption) => ({
            id: t.id,
            title: t.title,
            portalName: t.portalName ?? null,
          }));
        setTrips(all);
      })
      .catch(() => {
        if (!cancelled) setTrips([]);
      });
    return () => {
      cancelled = true;
    };
  }, [itineraryId]);

  async function pickTrip(trip: TripOption) {
    setPickedTrip(trip);
    setSegments(null);
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${trip.id}`, {
        headers: { Accept: "application/json" },
      });
      const data = res.ok ? await res.json() : null;
      const list: SegmentOption[] = [];
      for (const day of data?.days ?? []) {
        for (const seg of day.segments ?? []) {
          list.push({ id: seg.id, title: seg.title, date: day.date });
        }
      }
      setSegments(list);
    } catch {
      setSegments([]);
      setError("Couldn't load that trip. Check your connection and try again.");
    }
  }

  async function copy(segment: SegmentOption) {
    setCopying(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/copy-segment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ sourceSegmentId: segment.id, date }),
      });
      if (res.ok) {
        onCopied();
        return;
      }
      const data = await res.json().catch(() => null);
      setError(data?.error?.message ?? "Couldn't copy it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setCopying(false);
    }
  }

  return (
    <Sheet
      title={pickedTrip ? pickedTrip.title : `Copy into ${dateLabel}`}
      trailing={<IconButton icon={X} label="Cancel" onClick={onClose} className="-mr-2" />}
    >
      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {!pickedTrip ? (
        trips === null ? (
          <p className="font-sans text-ui-secondary text-ui-muted">Loading…</p>
        ) : trips.length === 0 ? (
          <EmptyState icon={Copy} title="No other trips to copy from yet." />
        ) : (
          <div className="space-y-2">
            <p className="font-sans text-ui-secondary text-ui-muted mb-1">
              Pick the trip to copy from:
            </p>
            {trips.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => pickTrip(t)}
                className="w-full text-left bg-surface border border-ui-border rounded-ui p-3 shadow-card flex items-center justify-between transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span>
                  <span className="block font-sans font-medium text-ui-text">{t.title}</span>
                  {t.portalName && (
                    <span className="block font-sans text-ui-caption text-ui-muted">
                      {t.portalName}
                    </span>
                  )}
                </span>
                <Icon icon={ChevronRight} size={18} className="text-ui-muted shrink-0" />
              </button>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setPickedTrip(null);
              setSegments(null);
            }}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Icon icon={ChevronLeft} size={16} /> All trips
          </button>
          {segments === null ? (
            <p className="font-sans text-ui-secondary text-ui-muted">Loading…</p>
          ) : segments.length === 0 ? (
            <EmptyState icon={Copy} title="That trip has no plan items yet." />
          ) : (
            segments.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={copying}
                onClick={() => copy(s)}
                className="w-full text-left bg-surface border border-ui-border rounded-ui p-3 shadow-card transition duration-press active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="block font-sans font-medium text-ui-text">{s.title}</span>
                <span className="block font-sans text-ui-caption text-ui-muted">
                  {new Date(s.date + "T12:00:00").toLocaleDateString("en-CA", {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </Sheet>
  );
}
