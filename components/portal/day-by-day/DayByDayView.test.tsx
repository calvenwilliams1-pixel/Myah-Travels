import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import DayByDayView from "./DayByDayView";
import { deriveDayByDay, deriveDayIndex } from "@/lib/itineraries/derive";

// Offline "today" banner (bug-hunt pwa R9): the banner recomputed
// against the device clock used to render title + link only — the
// day index was compact and carried no stay/segments. The index now
// ships each day's full banner detail, and the view recomputes on
// resume (visibilitychange/focus) as well as on mount, so a cached
// wall in the installed app follows the trip day by day.

function trip(): any {
  return {
    id: 1,
    title: "Probe Trip",
    timezone: "UTC",
    sections: [
      {
        id: 1,
        title: "Probe City",
        timezone: "UTC",
        days: [
          {
            id: 1, date: "2026-01-01", dayNumber: 1, title: "Arrival",
            segments: [
              { id: 1, type: "activity", title: "D1 Walk", startTime: "09:00", endTime: null, location: "Park", legs: [] },
            ],
          },
          {
            id: 2, date: "2026-01-02", dayNumber: 2, title: "Middle",
            segments: [
              { id: 2, type: "activity", title: "D2 Tour", startTime: "08:30", endTime: null, location: "Tower", legs: [] },
              {
                id: 3, type: "travel", title: "D2 Flight", startTime: "13:00", endTime: null, location: null,
                legs: [{ id: 1, travelMode: "flight", operator: "ProbeAir", identifier: "PA123", origin: "AAA", destination: "BBB" }],
              },
            ],
          },
          {
            id: 3, date: "2026-01-03", dayNumber: 3, title: "Departure",
            segments: [
              { id: 4, type: "activity", title: "D3 Brunch", startTime: "10:00", endTime: null, location: null, legs: [] },
            ],
          },
        ],
        stays: [
          {
            id: 1, hotelName: "Probe Hotel", kind: "resort", resortBrand: "Probe Resorts",
            mealPlan: "All inclusive", checkInDate: "2026-01-01", checkOutDate: "2026-01-03",
            checkInTime: "15:00", checkOutTime: "11:00",
          },
        ],
      },
    ],
  };
}

const FULL = trip();
const DAY_INDEX = deriveDayIndex(FULL);
const SERVER_D1 = deriveDayByDay(FULL, new Date("2026-01-01T12:00:00Z"), "Probe City");
const SERVER_D2 = deriveDayByDay(FULL, new Date("2026-01-02T12:00:00Z"), "Probe City");

function bannerText(container: HTMLElement): string {
  const el = container.querySelector(".day-by-day-banner");
  return (el?.textContent ?? "").replace(/\s+/g, " ");
}

describe("DayByDayView offline recompute (pwa R9)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("recomputed banner shows stay, meal plan, and segments for the new today", () => {
    vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
    const { container } = render(
      <DayByDayView
        dayByDay={SERVER_D1}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
        itineraryUrl="/portal/x/itinerary/1"
      />
    );
    const text = bannerText(container);
    expect(text).toContain("Day 2: Middle");
    expect(text).toContain("Probe Hotel");
    expect(text).toContain("All inclusive");
    expect(text).toContain("D2 Tour");
    expect(text).toContain("ProbeAir PA123");
    expect(text).toContain("See today's plan");
    expect(text).not.toContain("D1 Walk");
  });

  it("recomputed detail matches the server-rendered banner for that day", () => {
    vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
    const server = render(
      <DayByDayView
        dayByDay={SERVER_D2}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
        itineraryUrl="/portal/x/itinerary/1"
      />
    );
    const recomputed = render(
      <DayByDayView
        dayByDay={SERVER_D1}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
        itineraryUrl="/portal/x/itinerary/1"
      />
    );
    // Identical apart from the recomputed form's "See today's plan" link.
    expect(bannerText(recomputed.container).replace("See today's plan", "").trim()).toBe(
      bannerText(server.container).trim()
    );
  });

  it("resume next day recomputes without reload (visibilitychange)", () => {
    vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
    const { container } = render(
      <DayByDayView
        dayByDay={SERVER_D1}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
        itineraryUrl="/portal/x/itinerary/1"
      />
    );
    expect(bannerText(container)).toContain("Day 2: Middle");
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const text = bannerText(container);
    expect(text).toContain("Day 3: Departure");
    expect(text).toContain("D3 Brunch");
    // Checkout day: the departing stay + checkout time still show.
    expect(text).toContain("Probe Hotel");
    expect(text).toContain("Check-out 11:00 AM");
  });

  it("resume also recomputes on window focus", () => {
    vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
    const { container } = render(
      <DayByDayView
        dayByDay={SERVER_D1}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
      />
    );
    vi.setSystemTime(new Date("2026-01-04T12:00:00Z"));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(bannerText(container)).toContain("Welcome home");
  });

  it("formats the banner date in the pinned en-CA locale (pass3 R1)", () => {
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const html = renderToString(
      <DayByDayView
        dayByDay={SERVER_D1}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
      />
    ).replaceAll("<!-- -->", "");
    // en-CA long form. Ambient locale gave en-GB browsers
    // "Thursday 1 January" against the server's "Thursday,
    // January 1" — React #425 on every during-trip banner.
    expect(html).toContain("Thursday, January 1");
    expect(html).not.toContain("1 January");
  });

  it("hydrates without mismatch when the device clock has moved on", () => {
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const html = renderToString(
      <DayByDayView
        dayByDay={SERVER_D1}
        itineraryTitle="Probe Trip"
        dayIndex={DAY_INDEX}
        itineraryTz="UTC"
        itineraryUrl="/portal/x/itinerary/1"
      />
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: any[]) => {
      errors.push(args.map(String).join(" "));
    });
    try {
      vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
      act(() => {
        hydrateRoot(
          container,
          <DayByDayView
            dayByDay={SERVER_D1}
            itineraryTitle="Probe Trip"
            dayIndex={DAY_INDEX}
            itineraryTz="UTC"
            itineraryUrl="/portal/x/itinerary/1"
          />
        );
      });
    } finally {
      spy.mockRestore();
    }
    const hydrationErrors = errors.filter((e) =>
      /hydrat|did not match|server rendered/i.test(e)
    );
    expect(hydrationErrors).toEqual([]);
    expect(bannerText(container)).toContain("Day 2: Middle");
    expect(bannerText(container)).toContain("Probe Hotel");
    container.remove();
  });
});
