"use client";

import React, { useEffect, useState } from "react";
import type { GlanceData, GlanceTransport } from "@/lib/itineraries/derive";
import { condenseGlanceDays } from "@/lib/itineraries/derive";
import { stayKindIcon, staySleepName } from "@/lib/itineraries/stayDisplay";

interface ItineraryGlanceViewProps {
  glance: GlanceData;
  /** Server render instant (ISO). First paint condenses against it
   * (the same value SSR used); the mount effect then recomputes
   * "today" from the device clock. Absent = show all days until the
   * effect runs. */
  serverNow?: string;
}

function transportIcon(mode: GlanceTransport["mode"]): string {
  switch (mode) {
    case "flight":
      return "✈️";
    case "train":
      return "🚆";
    case "bus":
      return "🚌";
    case "transfer":
      return "🚐";
    default:
      return "➡️";
  }
}

function formatTransport(t: GlanceTransport): string {
  const parts: string[] = [];
  if (t.operator) parts.push(t.operator);
  if (t.identifier) parts.push(t.identifier);
  const base = parts.join(" ") || t.mode;
  return t.legCount > 1 ? `${base} (+${t.legCount - 1} connection${t.legCount > 2 ? "s" : ""})` : base;
}

function formatDate(raw: string): string {
  if (!raw) return "";
  try {
    const d = new Date(raw + "T00:00:00");
    // Locale pinned (pass3 R1): with `undefined` the server formats in
    // its own locale (en-CA: "Thu, Dec 3") and the browser in the
    // visitor's (en-GB: "Thu 3 Dec") — every glance date mismatched at
    // hydration (React #425). en-CA matches the server's output, so
    // first paint is identical on both sides.
    return d.toLocaleDateString("en-CA", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  } catch {
    return raw;
  }
}

export default function ItineraryGlanceView({ glance, serverNow }: ItineraryGlanceViewProps) {
  // First paint condenses against the server's render instant (same
  // value SSR used — no hydration mismatch). On mount, recompute
  // against the device's current instant, per-section timezone, so a
  // cached offline wall drops days that finished since it was saved
  // (mirrors DayByDayView.recomputeToday; seams R5).
  const [days, setDays] = useState(() =>
    serverNow ? condenseGlanceDays(glance.days, new Date(serverNow)) : glance.days
  );

  useEffect(() => {
    const recompute = () => {
      const next = condenseGlanceDays(glance.days, new Date());
      setDays((prev) =>
        prev.length === next.length && prev.every((d, i) => d.date === next[i].date)
          ? prev
          : next
      );
    };
    recompute();
    // The installed app is often resumed the next morning without
    // a reload (pwa R9): re-condense when the page becomes
    // visible again or regains focus, so finished days drop
    // instead of freezing at mount-time "today".
    const onVisible = () => {
      if (document.visibilityState === "visible") recompute();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", recompute);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", recompute);
    };
    // Server data is fixed per render; recompute against it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="glance-view day-card p-4 sm:p-6">
      <div className="flex items-center justify-between mb-1 print:hidden">
        <p className="text-xs uppercase tracking-wider text-primary font-semibold">
          Trip Summary · At a Glance
        </p>
        <button
          type="button"
          onClick={() => window.print()}
          className="px-4 py-2 bg-primary text-white text-sm font-medium rounded hover:opacity-90"
          aria-label="Print itinerary glance"
        >
          Print
        </button>
      </div>
      <h2 className="text-2xl font-semibold text-gray-900 mb-4">
        {glance.itineraryTitle}
      </h2>

      {days.length === 0 && (
        <p className="text-gray-600 italic">No upcoming days to show.</p>
      )}

      <div className="space-y-4">
        {days.map((day) => (
          <div
            key={day.dayNumber}
            className="glance-day border-l-4 border-primary/40 pl-4 py-1"
          >
            <div className="flex items-baseline gap-3 mb-1">
              <span className="font-semibold text-gray-900">
                Day {day.dayNumber}
              </span>
              <span className="text-sm text-gray-600">
                {formatDate(day.date)}
              </span>
            </div>
            <p className="text-xs text-gray-600 uppercase tracking-wide mb-1">
              {day.sectionTitle}
            </p>
            <ul className="space-y-1 text-sm text-gray-700">
              {day.stayName && (
                <li>
                  <span className="mr-2">{stayKindIcon(day.stayKind)}</span>
                  {staySleepName({ hotelName: day.stayName, kind: day.stayKind })}
                  {day.stayKind === "cruise" && day.stayLine && (
                    <span className="text-gray-600"> · {day.stayLine}</span>
                  )}
                </li>
              )}
              {day.transport.map((t, i) => (
                <li key={i}>
                  <span className="mr-2">{transportIcon(t.mode)}</span>
                  {formatTransport(t)}
                </li>
              ))}
              {day.anchorActivity && (
                <li>
                  <span className="mr-2">•</span>
                  {day.anchorActivity}
                </li>
              )}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
