"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Minus, Plus, X } from "lucide-react";
import type { MobileDay, MobileSegment } from "@/lib/mobile-api";
import PhotoField from "@/components/shared/PhotoField";
import { kindForSegmentType } from "@/lib/itinerary-photos-shared";
import { Icon } from "@/components/ui/Icon";
import { IconButton } from "@/components/ui/IconButton";
import { INPUT_CLASSES, LABEL_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_DANGER, CTA_PRIMARY } from "@/components/ui/cta-classes";
import SuggestionList, { type SuggestionItem } from "@/components/mobile/SuggestionList";
import { filterAndRank } from "@/lib/client/suggestion-rank";
import SnippetSheet from "@/components/mobile/SnippetSheet";
import BookingPasteSheet from "@/components/mobile/BookingPasteSheet";
import type { ParsedBooking } from "@/lib/suggestions/parseBooking";

export interface SavedSegmentResult {
  segment: MobileSegment & { date: string; dayId: number };
  dayOrder: number[];
  itineraryRevision: number;
}

interface Draft {
  type: string;
  title: string;
  startTime: string;
  endTime: string;
  location: string;
  description: string;
  imagePath?: string | null;
  imageAlt?: string | null;
  idempotencyKey: string;
  savedAt: number;
}

const DRAFT_TTL_MS = 24 * 3600 * 1000;

const TYPES = [
  { value: "activity", label: "Activity" },
  { value: "meal", label: "Meal" },
  { value: "travel", label: "Travel" },
  { value: "free_day", label: "Free Day" },
] as const;

const CHIPS: Record<string, { label: string; title: string; startTime?: string }[]> = {
  activity: [
    { label: "Excursion", title: "Excursion" },
    { label: "Museum", title: "Museum" },
    { label: "Beach day", title: "Beach day" },
  ],
  meal: [
    { label: "Breakfast", title: "Breakfast", startTime: "08:00" },
    { label: "Lunch", title: "Lunch", startTime: "12:30" },
    { label: "Dinner", title: "Dinner", startTime: "19:00" },
  ],
  travel: [
    { label: "Transfer", title: "Transfer" },
    { label: "Drive", title: "Drive" },
    { label: "Train", title: "Train" },
  ],
  free_day: [],
};

function createDraftKey(itineraryId: number, date: string) {
  return `mct-draft-${itineraryId}-${date}`;
}
function editDraftKey(segmentId: number) {
  return `mct-draft-edit-${segmentId}`;
}

function readStoredDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as Draft;
    if (!draft.savedAt || Date.now() - draft.savedAt > DRAFT_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function readDraft(itineraryId: number, date: string): Draft | null {
  return readStoredDraft(createDraftKey(itineraryId, date));
}

export interface SegmentSheetProps {
  itineraryId: number;
  day: MobileDay;
  /** Trip date bounds for the move-to-day picker. */
  minDate: string;
  maxDate: string;
  /** Present in edit mode. */
  segment?: MobileSegment;
  /** Current itinerary revision for the stale-edit guard. */
  revision: number;
  onClose: () => void;
  onSaved: (result: SavedSegmentResult) => void;
  onRemoved: (segment: MobileSegment, tombstoneId: number | null) => void;
  onReordered: (dayId: number, dayOrder: number[], orderMode: string) => void;
  /** After a duplicate lands (slice D) — parent refetches. */
  onDuplicated?: () => void;
}

export default function SegmentSheet({
  itineraryId,
  day,
  minDate,
  maxDate,
  segment,
  revision,
  onClose,
  onSaved,
  onRemoved,
  onReordered,
  onDuplicated,
}: SegmentSheetProps) {
  const editing = !!segment;
  const draftKey = editing ? editDraftKey(segment.id) : createDraftKey(itineraryId, day.date);
  const existing = readStoredDraft(draftKey);

  const [type, setType] = useState(existing?.type ?? segment?.type ?? "activity");
  const [title, setTitle] = useState(existing?.title ?? segment?.title ?? "");
  const [startTime, setStartTime] = useState(existing?.startTime ?? segment?.startTime ?? "");
  const [endTime, setEndTime] = useState(existing?.endTime ?? segment?.endTime ?? "");
  const [location, setLocation] = useState(existing?.location ?? segment?.location ?? "");
  const [description, setDescription] = useState(
    existing?.description ?? segment?.description ?? ""
  );
  const [imagePath, setImagePath] = useState<string | null>(
    existing?.imagePath !== undefined
      ? existing.imagePath
      : segment?.imagePath ?? null
  );
  const [imageAlt, setImageAlt] = useState<string | null>(
    existing?.imageAlt !== undefined
      ? existing.imageAlt
      : segment?.imageAlt ?? null
  );
  const [showMore, setShowMore] = useState(
    !!(
      (existing?.endTime ?? segment?.endTime) ||
      (existing?.location ?? segment?.location) ||
      (existing?.description ?? segment?.description)
    )
  );
  const [moveDate, setMoveDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [titleSugg, setTitleSugg] = useState<SuggestionItem[]>([]);
  const [locationSugg, setLocationSugg] = useState<SuggestionItem[]>([]);
  const [pickedTitle, setPickedTitle] = useState<string | null>(null);
  const [pickedLocation, setPickedLocation] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [showSnippets, setShowSnippets] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const keyRef = useRef(existing?.idempotencyKey ?? crypto.randomUUID());

  // Suggestion memory, prefetched once at open; filtered + ranked
  // on-device as she types.
  useEffect(() => {
    let cancelled = false;
    const load = (field: string, set: (items: SuggestionItem[]) => void) => {
      fetch(`/api/m/suggestions?field=${field}`, {
        headers: { Accept: "application/json" },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!cancelled && d && Array.isArray(d.items)) {
            set(d.items as SuggestionItem[]);
          }
        })
        .catch(() => {});
    };
    load("segment_title", setTitleSugg);
    load("segment_location", setLocationSugg);
    return () => {
      cancelled = true;
    };
  }, []);

  const titleSuggestions = useMemo(
    () => filterAndRank(titleSugg, title),
    [titleSugg, title]
  );
  const locationSuggestions = useMemo(
    () => filterAndRank(locationSugg, location),
    [locationSugg, location]
  );

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  // Drafts live in localStorage (24h) so an Android activity kill or a
  // sign-in bounce never loses what she typed. The idempotency key
  // rides along so a restored draft replays safely.
  useEffect(() => {
    const draft: Draft = {
      type,
      title,
      startTime,
      endTime,
      location,
      description,
      imagePath,
      imageAlt,
      idempotencyKey: keyRef.current,
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {}
  }, [draftKey, type, title, startTime, endTime, location, description, imagePath, imageAlt]);

  const clearDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {}
  };

  const isFreeDay = type === "free_day";
  const canSave = online && !saving && (isFreeDay || title.trim() !== "");

  async function api(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      return await fetch(path, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const url = editing
        ? `/api/m/itineraries/${itineraryId}/segments/${segment.id}`
        : `/api/m/itineraries/${itineraryId}/segments`;
      const sugg = [
        ...(!isFreeDay && title.trim()
          ? [
              {
                field: "segment.title",
                event:
                  pickedTitle && title.trim() === pickedTitle
                    ? "accepted"
                    : "typed_fresh",
                value: title.trim(),
              },
            ]
          : []),
        ...(location.trim()
          ? [
              {
                field: "segment.location",
                event:
                  pickedLocation && location.trim() === pickedLocation
                    ? "accepted"
                    : "typed_fresh",
                value: location.trim(),
              },
            ]
          : []),
      ];
      const body: Record<string, unknown> = editing
        ? {
            type,
            title: title.trim(),
            startTime: isFreeDay ? null : startTime || null,
            endTime: isFreeDay ? null : endTime || null,
            location: location.trim() || null,
            description: description.trim() || null,
            imagePath,
            imageAlt,
            expectedRevision: revision,
            ...(moveDate && moveDate !== day.date ? { date: moveDate } : {}),
            ...(sugg.length ? { sugg } : {}),
          }
        : {
            date: day.date,
            type,
            title: isFreeDay ? title.trim() || undefined : title.trim(),
            startTime: isFreeDay ? null : startTime || null,
            endTime: isFreeDay ? null : endTime || null,
            location: location.trim() || null,
            description: description.trim() || null,
            imagePath,
            imageAlt,
            ...(sugg.length ? { sugg } : {}),
          };
      const res = await api(url, {
        method: editing ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if ((res.status === 201 || res.status === 200) && data?.segment) {
        clearDraft();
        onSaved({
          segment: data.segment,
          dayOrder: data.dayOrder ?? [],
          itineraryRevision: data.itineraryRevision,
        });
        return;
      }
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      setError(data?.error?.message ?? "Couldn't save. Check your connection and try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!segment) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/m/itineraries/${itineraryId}/segments/${segment.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        clearDraft();
        onRemoved(segment, data?.tombstoneId ?? null);
        return;
      }
      if (res.status === 401) setSessionExpired(true);
      else setError(data?.error?.message ?? "Couldn't remove it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function move(direction: "up" | "down" | "top" | "bottom") {
    if (!segment || day.dayId === null) return;
    const ids = day.segments.map((s) => s.id);
    const idx = ids.indexOf(segment.id);
    if (idx < 0) return;
    const next = [...ids];
    next.splice(idx, 1);
    const target =
      direction === "up" ? Math.max(0, idx - 1) :
      direction === "down" ? Math.min(ids.length - 1, idx + 1) :
      direction === "top" ? 0 : ids.length - 1;
    next.splice(target, 0, segment.id);
    if (next.join() === ids.join()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/m/itineraries/${itineraryId}/days/${day.dayId}/order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: next, expectedIds: ids }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.dayOrder) {
        onReordered(day.dayId, data.dayOrder, data.orderMode ?? "manual");
        return;
      }
      setError(data?.error?.message ?? "Couldn't move it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function duplicate() {
    if (!segment) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(
        `/api/m/itineraries/${itineraryId}/segments/${segment.id}/duplicate`,
        {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
        }
      );
      if (res.ok) {
        clearDraft();
        onDuplicated?.();
        return;
      }
      const data = await res.json().catch(() => null);
      if (res.status === 401) setSessionExpired(true);
      else setError(data?.error?.message ?? "Couldn't duplicate it. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Paste-a-booking apply (slice D): same parser as desktop; the
  // phone form takes the phone-visible fields (name, times,
  // route). Flight-leg detail stays desktop-edited, as before.
  function applyBooking(b: ParsedBooking, source: string) {
    if (source === "cruise" || source === "hotel-generic") {
      setPasteNote("That looks like a stay booking — add it under Stays, where Paste a booking fills the stay form.");
      return;
    }
    setPasteNote(null);
    const route =
      b.origin && b.destination ? `${b.origin} to ${b.destination}` : "";
    if (b.flightNumber || route) {
      setTitle([b.flightNumber, route].filter(Boolean).join(" "));
    }
    if (b.departureAt) setStartTime(b.departureAt.slice(11, 16));
    if (b.arrivalAt) setEndTime(b.arrivalAt.slice(11, 16));
    if (route) setLocation(route);
    setShowMore(true);
  }

  async function sortByTimeAgain() {
    if (day.dayId === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(
        `/api/m/itineraries/${itineraryId}/days/${day.dayId}/sort-by-time`,
        { method: "POST" }
      );
      const data = await res.json().catch(() => null);
      if (res.ok && data?.dayOrder) {
        onReordered(day.dayId, data.dayOrder, data.orderMode ?? "time");
        return;
      }
      setError(data?.error?.message ?? "Couldn't do that. Try again.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const dateLabel = new Date(day.date + "T12:00:00").toLocaleDateString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <Sheet
      title={editing ? "Edit plan item" : `Add to ${dateLabel}`}
      trailing={
        <IconButton
          icon={X}
          label="Cancel"
          onClick={() => {
            clearDraft();
            onClose();
          }}
          className="-mr-2"
        />
      }
      footer={
        sessionExpired ? undefined : (
          <div className="space-y-2">
            <button
              type="button"
              disabled={!canSave}
              onClick={save}
              className={CTA_PRIMARY}
            >
              {saving ? "Saving…" : online ? "Save" : "You're offline. Your entry is kept."}
            </button>
            {editing && (
              <button
                type="button"
                disabled={busy || !online}
                onClick={duplicate}
                className="w-full rounded-ui border border-ui-border-strong bg-surface text-ui-text font-medium py-3 font-sans min-h-11 transition duration-press active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Duplicate this item
              </button>
            )}
            {editing && (
              <button
                type="button"
                disabled={busy || !online}
                onClick={remove}
                className={CTA_DANGER}
              >
                Remove this item
              </button>
            )}
          </div>
        )
      }
    >

        <div className="grid grid-cols-4 gap-2 mb-3">
          {TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setType(t.value)}
              className={`rounded-ui border px-2 py-2 font-sans text-ui-secondary font-medium min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                type === t.value
                  ? "bg-primary text-[var(--color-on-primary)] border-primary"
                  : "bg-surface text-ui-text border-ui-border-strong"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {type === "travel" && (
          <div className="mb-3">
            <button
              type="button"
              onClick={() => setShowPaste(true)}
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Paste a booking instead
            </button>
            {pasteNote && (
              <p className="font-sans text-ui-caption text-ui-muted mt-1">{pasteNote}</p>
            )}
          </div>
        )}

        {!editing && CHIPS[type]?.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {CHIPS[type].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setTitle(chip.title);
                  if (chip.startTime) setStartTime(chip.startTime);
                }}
                className="rounded-full border border-ui-border-strong bg-canvas px-4 min-h-11 inline-flex items-center font-sans text-ui-secondary text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {!isFreeDay && (
          <>
            <label className={LABEL_CLASSES}>Name</label>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (pickedTitle && e.target.value !== pickedTitle) {
                  setPickedTitle(null);
                }
              }}
              placeholder="e.g. Dinner at Mario's"
              className={`${INPUT_CLASSES} mb-3`}
              maxLength={120}
            />
            <SuggestionList
              items={titleSuggestions}
              onPick={(item) => {
                setTitle(item.label);
                setPickedTitle(item.label);
              }}
            />
            <label className={LABEL_CLASSES}>Start time</label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className={`${INPUT_CLASSES} mb-3`}
            />
          </>
        )}

        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] mb-3 min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {showMore ? (<><Icon icon={Minus} size={16} /> Fewer details</>) : (<><Icon icon={Plus} size={16} /> Add end time, location, or note</>)}
        </button>

        <div className="mb-3">
          <PhotoField
            value={imagePath}
            onChange={(p, alt) => {
              setImagePath(p);
              if (alt && !imageAlt) setImageAlt(alt);
            }}
            uploadUrl="/api/m/itinerary-photos"
            uploadHeaders={{ "Idempotency-Key": crypto.randomUUID() }}
            uploadKind={kindForSegmentType(type)}
            uploadLabel={title}
            libraryUrl="/api/m/media"
            pickerVariant="mobile"
          />
        </div>

        {showMore && (
          <div>
            {!isFreeDay && (
              <>
                <label className={LABEL_CLASSES}>End time</label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className={`${INPUT_CLASSES} mb-3`}
                />
              </>
            )}
            <label className={LABEL_CLASSES}>Location</label>
            <input
              type="text"
              value={location}
              onChange={(e) => {
                setLocation(e.target.value);
                if (pickedLocation && e.target.value !== pickedLocation) {
                  setPickedLocation(null);
                }
              }}
              className={`${INPUT_CLASSES} mb-3`}
              maxLength={200}
            />
            <SuggestionList
              items={locationSuggestions}
              onPick={(item) => {
                setLocation(item.label);
                setPickedLocation(item.label);
              }}
            />
            <div className="flex items-center justify-between">
              <label className={LABEL_CLASSES}>Note</label>
              <button
                type="button"
                onClick={() => setShowSnippets(true)}
                className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Insert saved note
              </button>
            </div>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={`${TEXTAREA_CLASSES} mb-3`}
              rows={3}
              maxLength={2000}
            />
          </div>
        )}

        {editing && (
          <div className="border-t border-ui-border mt-2 pt-3 mb-3">
            <p className="font-sans text-ui-secondary font-medium text-ui-text mb-2">Move</p>
            <div className="grid grid-cols-4 gap-2 mb-3">
              {(
                [
                  ["up", "Up"],
                  ["down", "Down"],
                  ["top", "Top"],
                  ["bottom", "Bottom"],
                ] as const
              ).map(([dir, label]) => (
                <button
                  key={dir}
                  type="button"
                  disabled={busy || !online}
                  onClick={() => move(dir)}
                  className="rounded-ui border border-ui-border-strong bg-surface px-2 py-2 text-ui-secondary font-medium text-ui-text disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 inline-flex items-center justify-center gap-1"
                >
                  {dir === "up" && <Icon icon={ChevronUp} size={16} />}
                  {dir === "down" && <Icon icon={ChevronDown} size={16} />}
                  {label}
                </button>
              ))}
            </div>
            {day.orderMode === "manual" && (
              <div className="mb-3">
                <p className="text-ui-caption text-ui-muted mb-1">
                  This day is in your order. Times won't re-sort it.
                </p>
                <button
                  type="button"
                  disabled={busy || !online}
                  onClick={sortByTimeAgain}
                  className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] disabled:opacity-50 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Sort by time again
                </button>
              </div>
            )}
            <label className={LABEL_CLASSES}>
              Move to another day
            </label>
            <input
              type="date"
              value={moveDate}
              min={minDate}
              max={maxDate}
              onChange={(e) => setMoveDate(e.target.value)}
              className={INPUT_CLASSES}
            />
            {moveDate && moveDate !== day.date && (
              <p className="text-ui-caption text-ui-muted mt-1">
                Saving moves it to that day.
              </p>
            )}
          </div>
        )}

        {error && (
          <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
            Not saved yet. {error}
          </p>
        )}

        {showSnippets && (
          <SnippetSheet
            zClass="z-[60]"
            onClose={() => setShowSnippets(false)}
            onInsert={(content) => {
              setDescription((cur) => (cur ? cur + "\n" + content : content));
              setShowMore(true);
            }}
          />
        )}

        {showPaste && (
          <BookingPasteSheet
            zClass="z-[60]"
            onClose={() => setShowPaste(false)}
            onApply={applyBooking}
          />
        )}

        {sessionExpired ? (
          <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 text-ui-warning text-ui-secondary px-3 py-3 mb-3">
            <p className="mb-2">Your session timed out. Your entry is kept here.</p>
            <a
              href="/admin/login"
              className="inline-block rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Sign in
            </a>
          </div>
        ) : null}
    </Sheet>
  );
}
