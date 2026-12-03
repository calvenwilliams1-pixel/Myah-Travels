"use client";

import React, { useEffect, useState } from "react";
import type {
  DayByDayData,
  DayByDayState,
  DayByDayTransport,
  DayIndexEntry,
} from "@/lib/itineraries/derive";
import { computeTodayInTimezone } from "@/lib/itineraries/derive";
import { stayKindIcon, staySubline } from "@/lib/itineraries/stayDisplay";

export type { DayIndexEntry };

interface DayByDayViewProps {
  dayByDay: DayByDayState;
  itineraryTitle: string;
  dayIndex?: DayIndexEntry[];
  itineraryTz?: string | null;
  itineraryUrl?: string;
}

type RecomputedState =
  | { kind: "during-trip"; entry: DayIndexEntry }
  | { kind: "pre-trip"; daysUntil: number }
  | { kind: "post-trip" }
  | { kind: "no-plan-today" };

function daysBetweenUTC(fromISO: string, toISO: string): number {
  const from = Date.parse(fromISO + "T00:00:00Z");
  const to = Date.parse(toISO + "T00:00:00Z");
  return Math.round((to - from) / 86400000);
}

/**
 * Recompute the banner state from the day index at view time, so a
 * cached offline wall shows the right "today". Returns null when
 * the recompute agrees with the server state (render server content
 * untouched, segments and all).
 */
function recomputeToday(
  dayIndex: DayIndexEntry[],
  itineraryTz: string | null | undefined,
  server: DayByDayState
): RecomputedState | null {
  if (!dayIndex.length) return null;

  for (const entry of dayIndex) {
    if (entry.date === computeTodayInTimezone(entry.tz || null)) {
      if (server.state === "during-trip" && server.day.date === entry.date) {
        return null;
      }
      return { kind: "during-trip", entry };
    }
  }

  const dates = dayIndex.map((e) => e.date).sort();
  const earliest = dates[0];
  const latest = dates[dates.length - 1];
  const fallbackToday = computeTodayInTimezone(itineraryTz ?? null);

  if (fallbackToday < earliest) {
    const daysUntil = daysBetweenUTC(fallbackToday, earliest);
    if (server.state === "pre-trip" && server.daysUntil === daysUntil) return null;
    return { kind: "pre-trip", daysUntil };
  }
  if (fallbackToday > latest) {
    return server.state === "post-trip" ? null : { kind: "post-trip" };
  }
  return server.state === "no-plan-today" ? null : { kind: "no-plan-today" };
}

function sameRecomputed(
  a: RecomputedState | null,
  b: RecomputedState | null
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "during-trip" && b.kind === "during-trip") {
    return a.entry.date === b.entry.date;
  }
  if (a.kind === "pre-trip" && b.kind === "pre-trip") {
    return a.daysUntil === b.daysUntil;
  }
  return true;
}

function transportIcon(mode: DayByDayTransport["mode"]): string {
  switch (mode) {
    case "flight": return "✈️";
    case "train": return "🚆";
    case "bus": return "🚌";
    case "transfer": return "🚐";
    default: return "➡️";
  }
}

function formatTransport(t: DayByDayTransport): string {
  const parts: string[] = [];
  if (t.operator) parts.push(t.operator);
  if (t.identifier) parts.push(t.identifier);
  const base = parts.join(" ") || t.mode;
  const route = t.origin && t.destination ? ` (${t.origin} → ${t.destination})` : "";
  const connections = t.legCount > 1 ? ` +${t.legCount - 1}` : "";
  return `${base}${route}${connections}`;
}

function formatDate(raw: string): string {
  if (!raw) return "";
  try {
    const d = new Date(raw + "T00:00:00");
    // Locale pinned (pass3 R1): `undefined` let the browser format in
    // the visitor's locale ("Thursday 3 December") against the
    // server's en-CA ("Thursday, December 3") — a hydration text
    // mismatch (React #425) on every during-trip banner.
    return d.toLocaleDateString("en-CA", {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
  } catch {
    return raw;
  }
}

function formatTime(raw: string | null): string {
  if (!raw) return "";
  // "14:00" -> "2:00 PM"
  const [h, m] = raw.split(":");
  if (h === undefined || m === undefined) return raw;
  const hour = parseInt(h, 10);
  const ampm = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${m} ${ampm}`;
}

/**
 * The during-trip banner body: header + stay + segments. Shared by
 * the server-rendered state and the client-recomputed state so an
 * offline banner recomputed against the device clock shows the
 * same detail the server would have rendered that morning (the
 * recomputed form used to be title + link only — pwa R9). The
 * recomputed form also passes itineraryUrl for the "See today's
 * plan" link under the detail.
 */
function DuringTripBanner({
  day,
  itineraryTitle,
  itineraryUrl,
}: {
  day: DayByDayData;
  itineraryTitle: string;
  itineraryUrl?: string;
}) {
  return (
    <div className="day-by-day-banner day-card">
      <div className="bg-primary/5 border-b border-primary/20 px-4 sm:px-6 py-3">
        <p className="text-xs uppercase tracking-wider text-primary font-semibold">
          Today's Plan · {itineraryTitle}
        </p>
        <p className="text-lg font-semibold text-gray-900">
          {day.title === "At Sea"
            ? "Day at sea"
            : day.title
              ? `Day ${day.dayNumber}: ${day.title.replace(/^(Embark|Disembark) — /, "")}`
              : `Day ${day.dayNumber} · ${formatDate(day.date)}`}
        </p>
        <p className="text-xs text-gray-600">
          {day.title ? `${formatDate(day.date)} · ${day.sectionTitle}` : day.sectionTitle}
        </p>
      </div>

      <div className="p-4 sm:p-6 space-y-4">
        {day.stay && (
          <div className="flex items-start gap-3 pb-3 border-b border-gray-100">
            <span className="text-xl">{stayKindIcon(day.stay.kind)}</span>
            <div className="flex-1">
              <p className="font-medium text-gray-900">{day.stay.hotelName}</p>
              {staySubline(day.stay) && (
                <p className="text-xs text-gray-600">{staySubline(day.stay)}</p>
              )}
              {day.stay.kind === "resort" && day.stay.mealPlan && (
                <p className="text-xs text-gray-600">{day.stay.mealPlan}</p>
              )}
              {day.stay.departingCheckout && (
                <p className="text-xs text-gray-600">
                  {day.stay.departingCheckout.kind === "cruise"
                    ? "Disembark"
                    : "Check out of"}{" "}
                  {day.stay.departingCheckout.hotelName}
                  {day.stay.departingCheckout.checkOutTime &&
                    ` by ${formatTime(day.stay.departingCheckout.checkOutTime)}`}
                </p>
              )}
              <div className="text-xs text-gray-600 space-x-3">
                {day.stay.isCheckinDay && day.stay.checkInTime && (
                  <span>
                    {day.stay.kind === "cruise" ? "Boarding" : "Check-in"}{" "}
                    {formatTime(day.stay.checkInTime)}
                  </span>
                )}
                {day.stay.isCheckoutDay && day.stay.checkOutTime && (
                  <span>
                    {day.stay.kind === "cruise" ? "Disembark" : "Check-out"}{" "}
                    {formatTime(day.stay.checkOutTime)}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {day.segments.length === 0 ? (
          <p className="text-sm text-gray-600 italic">Nothing scheduled today.</p>
        ) : (
          <div className="space-y-3">
            {day.segments.map((seg, i) => (
              <div key={i} className="flex items-start gap-3">
                <span className="text-sm text-gray-600 w-16 shrink-0">
                  {formatTime(seg.startTime)}
                </span>
                <div className="flex-1">
                  <p className="font-medium text-gray-900">
                    {seg.transport && <span className="mr-2">{transportIcon(seg.transport.mode)}</span>}
                    {seg.title}
                  </p>
                  {seg.transport && (
                    <p className="text-xs text-gray-600">{formatTransport(seg.transport)}</p>
                  )}
                  {seg.location && (
                    <p className="text-xs text-gray-600">📍 {seg.location}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {itineraryUrl && (
        <div className="px-4 sm:px-6 pb-4 sm:pb-6">
          <a href={itineraryUrl} className="text-sm font-medium text-primary hover:underline">
            See today's plan
          </a>
        </div>
      )}
    </div>
  );
}

export default function DayByDayView({
  dayByDay,
  itineraryTitle,
  dayIndex,
  itineraryTz,
  itineraryUrl,
}: DayByDayViewProps) {
  const [recomputed, setRecomputed] = useState<RecomputedState | null>(null);

  useEffect(() => {
    if (!dayIndex || dayIndex.length === 0) return;
    const recompute = () => {
      const next = recomputeToday(dayIndex, itineraryTz, dayByDay);
      setRecomputed((prev) => (sameRecomputed(prev, next) ? prev : next));
    };
    recompute();
    // The installed app is often resumed the next morning without
    // a reload (pwa R9): re-run the recompute when the page
    // becomes visible again or regains focus, so "today" follows
    // the device clock instead of freezing at mount.
    const onVisible = () => {
      if (document.visibilityState === "visible") recompute();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", recompute);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", recompute);
    };
    // Server state is fixed per render; recompute against it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (recomputed?.kind === "post-trip") {
    return (
      <div className="day-by-day-banner bg-primary/5 border border-primary/20 rounded-lg p-4 sm:p-6 text-center">
        <p className="text-2xl mb-2">🌴</p>
        <p className="text-lg font-semibold text-gray-900">Welcome home</p>
        <p className="text-sm text-gray-600">Safe travels. See you on the next one.</p>
      </div>
    );
  }

  if (recomputed?.kind === "no-plan-today") {
    return (
      <div className="day-by-day-banner bg-gray-50 border border-gray-200 rounded-lg p-4 sm:p-6 text-center">
        <p className="text-sm text-gray-600">Nothing scheduled today. Enjoy the free time.</p>
      </div>
    );
  }

  if (recomputed?.kind === "pre-trip") {
    const destination =
      dayByDay.state === "pre-trip"
        ? dayByDay.destination
        : dayIndex?.[0]?.sectionTitle ?? "";
    return (
      <div className="day-by-day-banner bg-primary/5 border border-primary/20 rounded-lg p-4 sm:p-6">
        <p className="text-xs uppercase tracking-wider text-primary font-semibold mb-1">Coming up</p>
        <p className="text-2xl font-semibold text-gray-900 mb-1">
          {recomputed.daysUntil === 0
            ? "Your trip starts today"
            : recomputed.daysUntil === 1
              ? "1 day until your trip"
              : `${recomputed.daysUntil} days until your trip`}
        </p>
        <p className="text-sm text-gray-600">{destination}</p>
      </div>
    );
  }

  if (recomputed?.kind === "during-trip") {
    // Full detail from the day index (pwa R9): the same banner
    // body the server renders, plus the link through to the full
    // itinerary.
    return (
      <DuringTripBanner
        day={recomputed.entry.day}
        itineraryTitle={itineraryTitle}
        itineraryUrl={itineraryUrl}
      />
    );
  }

  if (dayByDay.state === "post-trip") {
    return (
      <div className="day-by-day-banner bg-primary/5 border border-primary/20 rounded-lg p-4 sm:p-6 text-center">
        <p className="text-2xl mb-2">🌴</p>
        <p className="text-lg font-semibold text-gray-900">Welcome home</p>
        <p className="text-sm text-gray-600">Safe travels. See you on the next one.</p>
      </div>
    );
  }

  if (dayByDay.state === "no-window") {
    return null;
  }

  if (dayByDay.state === "no-plan-today") {
    return (
      <div className="day-by-day-banner bg-gray-50 border border-gray-200 rounded-lg p-4 sm:p-6 text-center">
        <p className="text-sm text-gray-600">Nothing scheduled today. Enjoy the free time.</p>
      </div>
    );
  }

  if (dayByDay.state === "pre-trip") {
    return (
      <div className="day-by-day-banner bg-primary/5 border border-primary/20 rounded-lg p-4 sm:p-6">
        <p className="text-xs uppercase tracking-wider text-primary font-semibold mb-1">Coming up</p>
        <p className="text-2xl font-semibold text-gray-900 mb-1">
          {dayByDay.daysUntil === 0
            ? "Your trip starts today"
            : dayByDay.daysUntil === 1
              ? "1 day until your trip"
              : `${dayByDay.daysUntil} days until your trip`}
        </p>
        <p className="text-sm text-gray-600">{dayByDay.destination}</p>
      </div>
    );
  }

  // during-trip (server state)
  return <DuringTripBanner day={dayByDay.day} itineraryTitle={itineraryTitle} />;
}
