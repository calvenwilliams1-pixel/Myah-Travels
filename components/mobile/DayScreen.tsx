"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { MobileDay, MobileItineraryPayload, MobileSegment } from "@/lib/mobile-api";
import SegmentSheet, { readDraft, type SavedSegmentResult } from "./SegmentSheet";

const TYPE_LABELS: Record<string, string> = {
  activity: "Activity",
  meal: "Meal",
  travel: "Travel",
  free_day: "Free Day",
};

interface RemovedItem {
  tombstoneId: number;
  kind: string;
  label: string;
  removedAt: string | null;
}

type Toast =
  | { kind: "added"; segmentId: number; label: string }
  | { kind: "removed"; tombstoneId: number; label: string };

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
  const [revision, setRevision] = useState(initial.itinerary.revision);
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    let last: string | null = null;
    try {
      last = localStorage.getItem(`mct-last-day-${itineraryId}`);
    } catch {}
    const dates = initial.days.map((d) => d.date);
    if (last && dates.includes(last)) return last;
    const today = todayISO();
    if (dates.includes(today)) return today;
    return dates[0] ?? today;
  });
  const [sheet, setSheet] = useState<{ segment?: MobileSegment } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [removed, setRemoved] = useState<RemovedItem[]>([]);
  const [showRemoved, setShowRemoved] = useState(false);
  const stripRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedDay = days.find((d) => d.date === selectedDate) ?? days[0];
  const minDate = days[0]?.date ?? selectedDate;
  const maxDate = days[days.length - 1]?.date ?? selectedDate;

  // If a draft survived a sign-in bounce, reopen the sheet with it.
  useEffect(() => {
    if (selectedDay && readDraft(itineraryId, selectedDay.date)) {
      setSheet({});
      setDraftRestored(true);
    }
    // Only on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(`mct-last-day-${itineraryId}`, selectedDate);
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
      if (res.status === 401) {
        window.location.href = "/admin/login";
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as MobileItineraryPayload;
        setDays(data.days);
        setRevision(data.itinerary.revision);
      }
    } catch {}
  }, [itineraryId]);

  const refetchRemoved = useCallback(async () => {
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/removed`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const data = (await res.json()) as { removed: RemovedItem[] };
        setRemoved(data.removed ?? []);
      }
    } catch {}
  }, [itineraryId]);

  useEffect(() => {
    refetchRemoved();
  }, [refetchRemoved]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refetch]);

  function showToast(next: Toast) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), 8000);
  }

  function handleSaved(result: SavedSegmentResult) {
    const wasEdit = !!sheet?.segment;
    setSheet(null);
    setDraftRestored(false);
    setRevision(result.itineraryRevision);
    const seg = result.segment;
    setDays((prev) =>
      prev.map((d) => {
        if (d.date === seg.date) {
          const byId = new Map(d.segments.map((s) => [s.id, s]));
          byId.set(seg.id, seg);
          const ordered = result.dayOrder
            .map((id) => byId.get(id))
            .filter((s): s is MobileSegment => !!s);
          const rest = d.segments.filter((s) => !result.dayOrder.includes(s.id));
          return { ...d, dayId: seg.dayId, segments: [...ordered, ...rest] };
        }
        // Moved away from this day: drop it here.
        return { ...d, segments: d.segments.filter((s) => s.id !== seg.id) };
      })
    );
    setSelectedDate(seg.date);
    setHighlightId(seg.id);
    setTimeout(() => setHighlightId(null), 2500);
    if (!wasEdit) {
      showToast({
        kind: "added",
        segmentId: seg.id,
        label: `Added "${seg.title}" to ${fmtDayLabel(seg.date)}`,
      });
    }
    if (navigator.vibrate) navigator.vibrate(10);
  }

  function handleRemoved(segment: MobileSegment, tombstoneId: number | null) {
    setSheet(null);
    setDays((prev) =>
      prev.map((d) => ({
        ...d,
        segments: d.segments.filter((s) => s.id !== segment.id),
      }))
    );
    if (tombstoneId !== null) {
      showToast({
        kind: "removed",
        tombstoneId,
        label: `Removed "${segment.title}"`,
      });
    }
    refetchRemoved();
    refetch();
  }

  function handleReordered(dayId: number, dayOrder: number[], orderMode: string) {
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayId !== dayId) return d;
        const byId = new Map(d.segments.map((s) => [s.id, s]));
        const ordered = dayOrder
          .map((id) => byId.get(id))
          .filter((s): s is MobileSegment => !!s);
        const rest = d.segments.filter((s) => !dayOrder.includes(s.id));
        return { ...d, orderMode, segments: [...ordered, ...rest] };
      })
    );
    refetch();
  }

  async function undoAdded(segmentId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/segments/${segmentId}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) {
        setDays((prev) =>
          prev.map((d) => ({
            ...d,
            segments: d.segments.filter((s) => s.id !== segmentId),
          }))
        );
        refetchRemoved();
      } else {
        refetch();
      }
    } catch {
      refetch();
    }
  }

  async function bringBack(tombstoneId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/m/undo/${tombstoneId}`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { date?: string } | null;
        if (data?.date) setSelectedDate(data.date);
        await refetch();
        refetchRemoved();
      } else {
        refetch();
        refetchRemoved();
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
      {selectedDay.orderMode === "manual" && selectedDay.segments.length > 0 && (
        <p className="text-xs text-gray-500 mt-1">This day is in your order.</p>
      )}

      <div className="space-y-2 mt-3">
        {selectedDay.segments.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing planned this day yet.</p>
        ) : (
          selectedDay.segments.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSheet({ segment: s })}
              className={`block w-full text-left bg-white border rounded-lg p-3 shadow-sm ${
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
            </button>
          ))
        )}
      </div>

      <button
        type="button"
        onClick={() => setSheet({})}
        className="w-full mt-4 rounded-lg bg-primary text-white font-medium py-3 hover:opacity-90"
      >
        + Add
      </button>

      {draftRestored && sheet && (
        <p className="text-xs text-gray-500 mt-2">Welcome back — your entry is still here.</p>
      )}

      {removed.length > 0 && (
        <div className="mt-6">
          <button
            type="button"
            onClick={() => setShowRemoved((v) => !v)}
            className="text-sm font-medium text-gray-600"
          >
            {showRemoved ? "−" : "+"} Recently removed ({removed.length})
          </button>
          {showRemoved && (
            <div className="space-y-2 mt-2">
              {removed.map((r) => (
                <div
                  key={r.tombstoneId}
                  className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-lg px-3 py-2"
                >
                  <span className="text-sm text-gray-700">{r.label}</span>
                  <button
                    type="button"
                    onClick={() => bringBack(r.tombstoneId)}
                    className="text-sm font-medium text-primary ml-3"
                  >
                    Bring back
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {sheet && (
        <SegmentSheet
          itineraryId={itineraryId}
          day={selectedDay}
          minDate={minDate}
          maxDate={maxDate}
          segment={sheet.segment}
          revision={revision}
          onClose={() => {
            setSheet(null);
            setDraftRestored(false);
          }}
          onSaved={handleSaved}
          onRemoved={handleRemoved}
          onReordered={handleReordered}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-lg bg-gray-900 text-white px-4 py-3 shadow-lg">
          <span className="text-sm">{toast.label}</span>
          <button
            type="button"
            onClick={() =>
              toast.kind === "added"
                ? undoAdded(toast.segmentId)
                : bringBack(toast.tombstoneId)
            }
            className="text-sm font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
