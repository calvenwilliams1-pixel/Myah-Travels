import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act } from "react";
import ItineraryGlanceView from "./ItineraryGlanceView";
import type { GlanceData } from "@/lib/itineraries/derive";

// Risky fix (bug-hunt seams R5, worklist #30): the glance view used to
// render the server's baked condensing forever — a cached offline wall
// kept showing finished days, and the server's itinerary-tz "today"
// could disagree with day-by-day's per-section today. The view now
// condenses against the server instant for first paint (hydration-safe)
// and recomputes per-section at view time on mount, mirroring
// DayByDayView.recomputeToday.

function glanceDay(dayNumber: number, date: string): GlanceData["days"][number] {
  return {
    dayNumber,
    date,
    tz: "Asia/Tokyo",
    sectionTitle: "Tokyo",
    stayName: null,
    stayKind: null,
    stayLine: null,
    transport: [],
    anchorActivity: null,
  };
}

const GLANCE: GlanceData = {
  itineraryTitle: "Japan Trip",
  days: [
    glanceDay(1, "2027-03-15"),
    glanceDay(2, "2027-03-16"),
    glanceDay(3, "2027-03-17"),
  ],
};

// Server rendered at Tokyo Mar 15 09:00 -> all three days upcoming.
const SERVER_NOW = "2027-03-15T00:00:00Z";
// Device views at Tokyo Mar 16 09:00 -> Mar 15 finished.
const DEVICE_NOW = new Date("2027-03-16T00:00:00Z");

describe("ItineraryGlanceView today recompute (R5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("SSR/first paint condenses against the server instant", () => {
    vi.setSystemTime(DEVICE_NOW); // device clock must not affect SSR paint
    const html = renderToString(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    ).replaceAll("<!-- -->", ""); // React SSR text separators
    expect(html).toContain("Day 1");
    expect(html).toContain("Day 2");
    expect(html).toContain("Day 3");
  });

  it("on mount, recomputes against the device clock and drops finished days", () => {
    vi.setSystemTime(DEVICE_NOW);
    const { container } = render(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    );
    expect(container.textContent).not.toContain("Day 1");
    expect(container.textContent).toContain("Day 2");
    expect(container.textContent).toContain("Day 3");
  });

  it("offline: cached wall viewed after the trip shows the empty state", () => {
    vi.setSystemTime(new Date("2027-03-20T00:00:00Z"));
    const { container } = render(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    );
    expect(container.textContent).toContain("No upcoming days to show.");
    expect(container.textContent).not.toContain("Day 3");
  });

  it("formats glance dates in the pinned en-CA locale (pass3 R1)", () => {
    vi.setSystemTime(new Date(SERVER_NOW));
    const html = renderToString(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    ).replaceAll("<!-- -->", "");
    // en-CA short form. An ambient-locale formatter renders the
    // en-GB "Mon 15 Mar" in a British browser against the server's
    // "Mon, Mar 15" — the text mismatch (React #425) that fired on
    // every portal wall.
    expect(html).toContain("Mon, Mar 15");
    expect(html).toContain("Tue, Mar 16");
    expect(html).toContain("Wed, Mar 17");
    expect(html).not.toContain("15 Mar");
  });

  it("hydrates without mismatch even when the device clock has moved on", () => {
    vi.setSystemTime(new Date(SERVER_NOW));
    const html = renderToString(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: any[]) => {
      errors.push(args.map(String).join(" "));
    });
    try {
      // Device clock is a day later at hydration: first client render
      // must still match SSR (serverNow), then the effect corrects it.
      vi.setSystemTime(DEVICE_NOW);
      act(() => {
        hydrateRoot(
          container,
          <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
        );
      });
    } finally {
      spy.mockRestore();
    }
    const hydrationErrors = errors.filter((e) =>
      /hydrat|did not match|server rendered/i.test(e)
    );
    expect(hydrationErrors).toEqual([]);
    // And the recompute landed: finished day gone after mount.
    expect(container.textContent).not.toContain("Day 1");
    expect(container.textContent).toContain("Day 2");
    container.remove();
  });

  it("without serverNow, shows all days until the mount recompute", () => {
    vi.setSystemTime(new Date(SERVER_NOW)); // Tokyo Mar 15: nothing finished
    const { container } = render(<ItineraryGlanceView glance={GLANCE} />);
    expect(container.textContent).toContain("Day 1");
    expect(container.textContent).toContain("Day 3");
  });
});

describe("ItineraryGlanceView resume recompute (pwa R9)", () => {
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

  it("drops newly-finished days on visibilitychange without reload", () => {
    vi.setSystemTime(DEVICE_NOW); // Tokyo Mar 16: Day 1 finished
    const { container } = render(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    );
    expect(container.textContent).toContain("Day 2");
    vi.setSystemTime(new Date("2027-03-17T00:00:00Z")); // Tokyo Mar 17
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(container.textContent).not.toContain("Day 2");
    expect(container.textContent).toContain("Day 3");
  });

  it("also recomputes on window focus", () => {
    vi.setSystemTime(DEVICE_NOW);
    const { container } = render(
      <ItineraryGlanceView glance={GLANCE} serverNow={SERVER_NOW} />
    );
    vi.setSystemTime(new Date("2027-03-20T00:00:00Z")); // after the trip
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(container.textContent).toContain("No upcoming days to show.");
  });
});
