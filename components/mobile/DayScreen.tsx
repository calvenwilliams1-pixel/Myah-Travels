"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { MobileDay, MobileItineraryPayload, MobileSegment } from "@/lib/mobile-api";
import QuickAddSheet, { readDraft, type SavedSegmentResult } from "./QuickAddSheet";

const TYPE_LABELS: Record<string, string> = {
  activity: "Activity",
  meal: "Meal",
  travel: "Travel",
  free_day: "Free Day",
};

function fmtDayLabel(date: string): string {
  return new Date(date + "T12:00:00").toLocaleDateString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export default function DayScreen({ initial }: { initial: MobileItineraryPayload }) {
  const itineraryId = initial.itinerary.id;
  const [days, setDays] = useState<MobileDay[]>(initial.days);
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    let last: string | null = null;
    try {
      last = sessionStorage.getItem(`mct-last-day-${itineraryId}`);
    } catch {}
    const dates = initial.days.map((d) => d.date);
    if (last && dates.includes(last)) return last;
    const today = todayISO();
    if (dates.includes(today)) return today;
    return dates[0] ?? today;
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toast, setToast] = useState<{ segmentId: number; label: string } | null>(null);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const stripRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedDay = days.find((d) => d.date === selectedDate) ?? days[0];

  // If a draft survived a sign-in bounce, reopen the sheet with it.
  useEffect(() => {
    if (selectedDay && readDraft(itineraryId, selectedDay.date)) {
      setSheetOpen(true);
      setDraftRestored(true);
    }
    // Only on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(`mct-last-day-${itineraryId}`, selectedDate);
    } catch {}
    stripRef.current
      ?.querySelector(`[data-date="${selectedDate}"]`)
      ?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [itineraryId, selectedDate]);

  const refetch = useCallback(async () => {
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const data = (await res.json()) as MobileItineraryPayload;
        setDays(data.days);
      }
    } catch {}
  }, [itineraryId]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refetch]);

  function handleSaved(result: SavedSegmentResult) {
    setSheetOpen(false);
    setDraftRestored(false);
    const seg = result.segment;
    setDays((prev) =>
      prev.map((d) => {
        if (d.date !== seg.date) return d;
        const byId = new Map(d.segments.map((s) => [s.id, s]));
        byId.set(seg.id, seg);
        const ordered = result.dayOrder
          .map((id) => byId.get(id))
          .filter((s): s is MobileSegment => !!s);
        const rest = d.segments.filter((s) => !result.dayOrder.includes(s.id));
        return { ...d, dayId: seg.dayId, segments: [...ordered, ...rest] };
      })
    );
    setHighlightId(seg.id);
    setTimeout(() => setHighlightId(null), 2500);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ segmentId: seg.id, label: `Added "${seg.title}" to ${fmtDayLabel(seg.date)}` });
    toastTimer.current = setTimeout(() => setToast(null), 8000);
    if (navigator.vibrate) navigator.vibrate(10);
  }

  async function undo(segmentId: number) {
    setToast(null);
    try {
      const res = await fetch(
        `/api/m/itineraries/${itineraryId}/segments/${segmentId}`,
        { method: "DELETE", headers: { "Idempotency-Key": crypto.randomUUID() } }
      );
      if (res.ok) {
        setDays((prev) =>
          prev.map((d) => ({
            ...d,
            segments: d.segments.filter((s) => s.id !== segmentId),
          }))
        );
      } else {
        refetch();
      }
    } catch {
      refetch();
    }
  }

  if (!selectedDay) {
    return <p className="text-sm text-gray-500">This trip has no days yet.</p>;
  }

  return (
    <div>
      <div
        ref={stripRef}
        className="flex gap-2 overflow-x-auto pb-2 -mx-4 px-4"
        role="tablist"
        aria-label="Trip days"
      >
        {days.map((d) => (
          <button
            key={d.date}
            type="button"
            role="tab"
            aria-selected={d.date === selectedDate}
            data-date={d.date}
            onClick={() => setSelectedDate(d.date)}
            className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-medium ${
              d.date === selectedDate
                ? "bg-primary text-white border-primary"
                : "bg-white text-gray-700 border-gray-300"
            }`}
          >
            {fmtDayLabel(d.date)}
          </button>
        ))}
      </div>

      {selectedDay.title && (
        <h2 className="font-semibold text-gray-900 mt-2">{selectedDay.title}</h2>
      )}

      <div className="space-y-2 mt-3">
        {selectedDay.segments.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing planned this day yet.</p>
        ) : (
          selectedDay.segments.map((s) => (
            <div
              key={s.id}
              className={`bg-white border rounded-lg p-3 shadow-sm ${
                s.id === highlightId ? "border-primary" : "border-gray-200"
              }`}
            >
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-medium text-gray-500 w-14 shrink-0">
                  {s.startTime ?? "—"}
                </span>
                <span className="font-medium text-gray-900">{s.title}</span>
              </div>
              <p className="text-xs text-gray-500 mt-0.5 ml-16">
                {TYPE_LABELS[s.type] ?? s.type}
                {s.location ? ` · ${s.location}` : ""}
              </p>
            </div>
          ))
        )}
      </div>

      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        className="w-full mt-4 rounded-lg bg-primary text-white font-medium py-3 hover:opacity-90"
      >
        + Add
      </button>

      {draftRestored && sheetOpen && (
        <p className="text-xs text-gray-500 mt-2">Welcome back — your entry is still here.</p>
      )}

      {sheetOpen && (
        <QuickAddSheet
          itineraryId={itineraryId}
          day={selectedDay}
          onClose={() => {
            setSheetOpen(false);
            setDraftRestored(false);
          }}
          onSaved={handleSaved}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-lg bg-gray-900 text-white px-4 py-3 shadow-lg">
          <span className="text-sm">{toast.label}</span>
          <button
            type="button"
            onClick={() => undo(toast.segmentId)}
            className="text-sm font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
