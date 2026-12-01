"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarPlus,
  Minus,
  Plane,
  Plus,
  Sun,
  Ticket,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import type { MobileDay, MobileItineraryPayload, MobileSegment } from "@/lib/mobile-api";
import type { TripChecks } from "@/lib/itineraries/checks";
import SegmentSheet, { readDraft, type SavedSegmentResult } from "./SegmentSheet";
import BulkAddSheet from "./BulkAddSheet";
import CopyFromTripSheet from "./CopyFromTripSheet";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";

export type DayScreenPayload = MobileItineraryPayload & { checks?: TripChecks | null };

const TYPE_LABELS: Record<string, string> = {
  activity: "Activity",
  meal: "Meal",
  travel: "Travel",
  free_day: "Free Day",
};

// UI polish pass: small type glyphs on segment cards (decorative;
// the type word still shows in the meta line).
const TYPE_ICONS: Record<string, LucideIcon> = {
  activity: Ticket,
  meal: UtensilsCrossed,
  travel: Plane,
  free_day: Sun,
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

export default function DayScreen({ initial }: { initial: DayScreenPayload }) {
  const itineraryId = initial.itinerary.id;
  const [days, setDays] = useState<MobileDay[]>(initial.days);
  const [sections, setSections] = useState(initial.sections ?? []);
  const [checks, setChecks] = useState<TripChecks | null>(initial.checks ?? null);
  const [showBulk, setShowBulk] = useState(false);
  const [showCopy, setShowCopy] = useState(false);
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
        const data = (await res.json()) as DayScreenPayload;
        setDays(data.days);
        setSections(data.sections ?? []);
        setChecks(data.checks ?? null);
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
    return <EmptyState icon={CalendarPlus} title="This trip has no days yet." />;
  }

  const selectedSection = selectedDay.sectionId
    ? sections.find((s) => s.id === selectedDay.sectionId)
    : undefined;

  return (
    <div>
      {/* Trip checks — advisory only, never blocks saving (slice D) */}
      {checks && (checks.warnings.length > 0 || checks.nights.length > 0) && (
        <div
          className={`rounded-ui border px-3 py-2 mb-3 ${
            checks.warnings.length === 0
              ? "bg-ui-success-bg border-ui-success/30"
              : "bg-ui-warning-bg border-ui-warning/30"
          }`}
        >
          <p
            className={`font-sans text-ui-secondary font-medium ${
              checks.warnings.length === 0 ? "text-ui-success" : "text-ui-warning"
            }`}
          >
            {checks.warnings.length === 0
              ? `Trip checks passed — ${checks.accountedNights} of ${checks.totalNights} nights have a stay.`
              : "Worth a look before this goes to the client — nothing here blocks saving:"}
          </p>
          {checks.warnings.length > 0 && (
            <ul className="mt-1 space-y-1 font-sans text-ui-caption text-ui-warning list-disc pl-4">
              {checks.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
          {checks.nights.length > 0 && (
            <p className="mt-1 font-sans text-ui-caption text-ui-muted">
              Nights with a stay:{" "}
              {checks.nights.map((n) => `${n.sectionTitle} ${n.accounted}/${n.total}`).join(" · ")}
            </p>
          )}
        </div>
      )}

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
            className={`whitespace-nowrap rounded-full border px-4 min-h-11 inline-flex items-center font-sans text-ui-secondary font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              d.date === selectedDate
                ? "bg-primary text-[var(--color-on-primary)] border-primary"
                : "bg-surface text-ui-text border-ui-border-strong"
            }`}
          >
            {fmtDayLabel(d.date)}
          </button>
        ))}
      </div>

      {selectedDay.title && (
        <h2 className="font-sans text-ui-row font-semibold  text-ui-text mt-2">{selectedDay.title}</h2>
      )}
      {selectedSection && (
        <p className="font-sans text-ui-caption text-ui-muted mt-1">
          Part of: {selectedSection.title}
          {selectedSection.baseCity ? ` · ${selectedSection.baseCity}` : ""}
        </p>
      )}
      {selectedDay.orderMode === "manual" && selectedDay.segments.length > 0 && (
        <p className="text-ui-caption text-ui-muted mt-1">This day is in your order.</p>
      )}

      <div className="space-y-2 mt-3">
        {selectedDay.segments.length === 0 ? (
          <EmptyState icon={CalendarPlus} title="Nothing planned this day yet." />
        ) : (
          selectedDay.segments.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSheet({ segment: s })}
              className={`block w-full text-left bg-surface border rounded-ui p-3 shadow-card transition duration-press active:scale-[0.98] active:bg-black/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                s.id === highlightId ? "border-primary animate-new-item" : "border-ui-border"
              }`}
            >
              <div className="flex items-baseline gap-2">
                <span className="font-sans text-ui-secondary font-medium text-ui-muted w-14 shrink-0">
                  {s.startTime ?? "—"}
                </span>
                <span className="font-sans font-medium text-ui-text">{s.title}</span>
              </div>
              <p className="font-sans text-ui-caption text-ui-muted mt-1 ml-16 flex items-center gap-1"> {/* lint-ui-allow: aligns under the title beside the w-14 time column */}
                {TYPE_ICONS[s.type] && (
                  <Icon icon={TYPE_ICONS[s.type]} size={12} className="shrink-0" />
                )}
                <span>
                  {TYPE_LABELS[s.type] ?? s.type}
                  {s.location ? ` · ${s.location}` : ""}
                </span>
              </p>
            </button>
          ))
        )}
      </div>

      <button
        type="button"
        onClick={() => setSheet({})}
        className="w-full mt-4 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 hover:opacity-90"
      >
        + Add
      </button>

      <div className="grid grid-cols-2 gap-2 mt-2">
        <button
          type="button"
          onClick={() => setShowBulk(true)}
          className="rounded-ui border border-ui-border-strong bg-surface px-3 py-2 font-sans text-ui-secondary font-medium text-ui-text min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Add several at once
        </button>
        <button
          type="button"
          onClick={() => setShowCopy(true)}
          className="rounded-ui border border-ui-border-strong bg-surface px-3 py-2 font-sans text-ui-secondary font-medium text-ui-text min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Copy from another trip
        </button>
      </div>

      {draftRestored && sheet && (
        <p className="text-ui-caption text-ui-muted mt-2">Welcome back — your entry is still here.</p>
      )}

      {removed.length > 0 && (
        <div className="mt-6">
          <button
            type="button"
            onClick={() => setShowRemoved((v) => !v)}
            className="font-sans text-ui-secondary font-medium text-ui-muted min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {showRemoved ? <Icon icon={Minus} size={16} /> : <Icon icon={Plus} size={16} />} Recently removed ({removed.length})
          </button>
          {showRemoved && (
            <div className="space-y-2 mt-2">
              {removed.map((r) => (
                <div
                  key={r.tombstoneId}
                  className="flex items-center justify-between bg-canvas border border-ui-border rounded-ui px-3 py-2"
                >
                  <span className="text-ui-secondary text-ui-text">{r.label}</span>
                  <button
                    type="button"
                    onClick={() => bringBack(r.tombstoneId)}
                    className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] ml-3 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    Bring back
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showBulk && (
        <BulkAddSheet
          itineraryId={itineraryId}
          date={selectedDay.date}
          dateLabel={fmtDayLabel(selectedDay.date)}
          onClose={() => setShowBulk(false)}
          onSaved={() => {
            setShowBulk(false);
            refetch();
          }}
        />
      )}

      {showCopy && (
        <CopyFromTripSheet
          itineraryId={itineraryId}
          date={selectedDay.date}
          dateLabel={fmtDayLabel(selectedDay.date)}
          onClose={() => setShowCopy(false)}
          onCopied={() => {
            setShowCopy(false);
            refetch();
          }}
        />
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
          onDuplicated={() => {
            setSheet(null);
            refetch();
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-ui bg-ui-text text-white px-4 py-3 shadow-raise">
          <span className="text-ui-secondary">{toast.label}</span>
          <button
            type="button"
            onClick={() =>
              toast.kind === "added"
                ? undoAdded(toast.segmentId)
                : bringBack(toast.tombstoneId)
            }
            className="text-ui-secondary font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
