"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BedDouble, Palmtree, Ship, type LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import StaySheet, { type StayCardData } from "./StaySheet";
import { Icon } from "@/components/ui/Icon";
import { SectionHeader } from "@/components/ui/SectionHeader";

function fmtDate(iso: string): string {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
  });
}

const KIND_LABELS: Record<string, string> = {
  hotel: "Hotel",
  resort: "Resort",
  cruise: "Cruise",
};

// UI polish pass: decorative kind glyphs on stay cards.
const KIND_ICONS: Record<string, LucideIcon> = {
  hotel: BedDouble,
  resort: Palmtree,
  cruise: Ship,
};

export default function StaysSection({
  itineraryId,
  stays,
  defaultCheckIn,
  revision,
}: {
  itineraryId: number;
  stays: StayCardData[];
  defaultCheckIn: string;
  /** Current itinerary revision for the stay stale-edit guard. */
  revision: number;
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<{ stay?: StayCardData } | null>(null);
  const [toast, setToast] = useState<{ tombstoneId: number; label: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function bringBack(tombstoneId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/m/undo/${tombstoneId}`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) router.refresh();
    } catch {}
  }

  return (
    <div>
      <SectionHeader
        trailing={
          <button
            type="button"
            onClick={() => setSheet({})}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            + Add
          </button>
        }
      >
        Stays ({stays.length})
      </SectionHeader>
      {stays.length === 0 ? (
        <EmptyState size="sm" icon={BedDouble} tone="sky" title="No stays yet" body="Add the hotel, resort, or ship." />
      ) : (
        <div className="space-y-2">
          {stays.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSheet({ stay: s })}
              className="block w-full text-left bg-surface border border-ui-border rounded-ui p-3 shadow-card transition duration-press active:scale-[0.98] active:bg-black/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <p className="font-sans font-medium text-ui-text flex items-center gap-2">
                {KIND_ICONS[s.kind] && (
                  <Icon icon={KIND_ICONS[s.kind]} size={16} className="text-ui-subtle shrink-0" />
                )}
                <span>{s.hotelName}</span>
              </p>
              <p className="font-sans text-ui-caption text-ui-muted mt-1">
                {KIND_LABELS[s.kind] ?? s.kind}
                {s.cruiseLine ? ` · ${s.cruiseLine}` : ""}
                {s.mealPlan ? ` · ${s.mealPlan}` : ""} · {fmtDate(s.checkInDate)} –{" "}
                {fmtDate(s.checkOutDate)}
              </p>
            </button>
          ))}
        </div>
      )}

      {sheet && (
        <StaySheet
          itineraryId={itineraryId}
          defaultCheckIn={defaultCheckIn}
          stay={sheet.stay}
          revision={revision}
          onConflict={() => router.refresh()}
          onClose={() => setSheet(null)}
          onSaved={() => router.refresh()}
          onRemoved={(stay, tombstoneId) => {
            if (tombstoneId !== null) {
              if (toastTimer.current) clearTimeout(toastTimer.current);
              setToast({ tombstoneId, label: `Removed "${stay.hotelName}"` });
              toastTimer.current = setTimeout(() => setToast(null), 8000);
            }
            router.refresh();
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-ui bg-ui-text text-white px-4 py-3 shadow-raise">
          <span className="text-ui-secondary">{toast.label}</span>
          <button
            type="button"
            onClick={() => bringBack(toast.tombstoneId)}
            className="text-ui-secondary font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
