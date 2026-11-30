"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import StaySheet, { type StayCardData } from "./StaySheet";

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

export default function StaysSection({
  itineraryId,
  stays,
  defaultCheckIn,
}: {
  itineraryId: number;
  stays: StayCardData[];
  defaultCheckIn: string;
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
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-semibold">Stays ({stays.length})</h2>
        <button
          type="button"
          onClick={() => setSheet({})}
          className="text-sm font-medium text-primary"
        >
          + Add
        </button>
      </div>
      {stays.length === 0 ? (
        <p className="text-sm text-gray-500">No stays yet. Add the hotel, resort, or ship.</p>
      ) : (
        <div className="space-y-2">
          {stays.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSheet({ stay: s })}
              className="block w-full text-left bg-white border border-gray-200 rounded-lg p-3 shadow-sm"
            >
              <p className="font-medium text-gray-900">{s.hotelName}</p>
              <p className="text-xs text-gray-500 mt-0.5">
                {KIND_LABELS[s.kind] ?? s.kind}
                {s.cruiseLine ? ` · ${s.cruiseLine}` : ""}
                {s.mealPlan ? ` · ${s.mealPlan}` : ""} · {fmtDate(s.checkInDate)} →{" "}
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
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-lg bg-gray-900 text-white px-4 py-3 shadow-lg">
          <span className="text-sm">{toast.label}</span>
          <button
            type="button"
            onClick={() => bringBack(toast.tombstoneId)}
            className="text-sm font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
