"use client";

import React, { useEffect, useRef, useState } from "react";
import type { MobileDay, MobileSegment } from "@/lib/mobile-api";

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
  idempotencyKey: string;
}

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

function draftKey(itineraryId: number, date: string) {
  return `mct-draft-${itineraryId}-${date}`;
}

export function readDraft(itineraryId: number, date: string): Draft | null {
  try {
    const raw = sessionStorage.getItem(draftKey(itineraryId, date));
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

export default function QuickAddSheet({
  itineraryId,
  day,
  onClose,
  onSaved,
}: {
  itineraryId: number;
  day: MobileDay;
  onClose: () => void;
  onSaved: (result: SavedSegmentResult) => void;
}) {
  const existing = readDraft(itineraryId, day.date);
  const [type, setType] = useState(existing?.type ?? "activity");
  const [title, setTitle] = useState(existing?.title ?? "");
  const [startTime, setStartTime] = useState(existing?.startTime ?? "");
  const [endTime, setEndTime] = useState(existing?.endTime ?? "");
  const [location, setLocation] = useState(existing?.location ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [showMore, setShowMore] = useState(
    !!(existing?.endTime || existing?.location || existing?.description)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [online, setOnline] = useState(true);
  const keyRef = useRef(existing?.idempotencyKey ?? crypto.randomUUID());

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

  // Persist the draft (with its idempotency key) so a session-expiry
  // bounce to the login page never loses what she typed.
  useEffect(() => {
    const draft: Draft = {
      type,
      title,
      startTime,
      endTime,
      location,
      description,
      idempotencyKey: keyRef.current,
    };
    try {
      sessionStorage.setItem(draftKey(itineraryId, day.date), JSON.stringify(draft));
    } catch {}
  }, [itineraryId, day.date, type, title, startTime, endTime, location, description]);

  const clearDraft = () => {
    try {
      sessionStorage.removeItem(draftKey(itineraryId, day.date));
    } catch {}
  };

  const isFreeDay = type === "free_day";
  const canSave = online && !saving && (isFreeDay || title.trim() !== "");

  async function save() {
    setSaving(true);
    setError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(`/api/m/itineraries/${itineraryId}/segments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({
          date: day.date,
          type,
          title: isFreeDay ? title.trim() || undefined : title.trim(),
          startTime: isFreeDay ? null : startTime || null,
          endTime: isFreeDay ? null : endTime || null,
          location: location.trim() || null,
          description: description.trim() || null,
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201 && data?.segment) {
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
      setError(
        data?.error?.message ?? "Couldn't save. Check your connection and try again."
      );
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
      setSaving(false);
    }
  }

  const dateLabel = new Date(day.date + "T12:00:00").toLocaleDateString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">Add to {dateLabel}</h2>
          <button
            type="button"
            onClick={() => {
              clearDraft();
              onClose();
            }}
            className="text-gray-500 text-xl leading-none px-2"
            aria-label="Cancel"
          >
            ×
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2 mb-3">
          {TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setType(t.value)}
              className={`rounded-lg border px-2 py-2.5 text-sm font-medium ${
                type === t.value
                  ? "bg-primary text-white border-primary"
                  : "bg-white text-gray-700 border-gray-300"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {CHIPS[type]?.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {CHIPS[type].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setTitle(chip.title);
                  if (chip.startTime) setStartTime(chip.startTime);
                }}
                className="rounded-full border border-gray-300 bg-gray-50 px-3 py-1.5 text-sm text-gray-700"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {!isFreeDay && (
          <>
            <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Dinner at Mario's"
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
              maxLength={120}
            />
            <label className="block text-sm font-medium text-gray-700 mb-1">Start time</label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
            />
          </>
        )}

        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className="text-sm font-medium text-primary mb-3"
        >
          {showMore ? "− Fewer details" : "+ Add end time, location, or note"}
        </button>

        {showMore && (
          <div>
            {!isFreeDay && (
              <>
                <label className="block text-sm font-medium text-gray-700 mb-1">End time</label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
                />
              </>
            )}
            <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
              maxLength={200}
            />
            <label className="block text-sm font-medium text-gray-700 mb-1">Note</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 mb-3"
              rows={3}
              maxLength={2000}
            />
          </div>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3">
            Not saved yet. {error}
          </p>
        )}

        {sessionExpired ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm px-3 py-3 mb-3">
            <p className="mb-2">Your session timed out. Your entry is kept here.</p>
            <a
              href="/admin/login"
              className="inline-block rounded-lg bg-primary text-white font-medium px-4 py-2"
            >
              Sign in
            </a>
          </div>
        ) : (
          <button
            type="button"
            disabled={!canSave}
            onClick={save}
            className="w-full rounded-lg bg-primary text-white font-medium py-3 disabled:opacity-50"
          >
            {saving ? "Saving…" : online ? "Save" : "You're offline. Your entry is kept."}
          </button>
        )}
      </div>
    </div>
  );
}
