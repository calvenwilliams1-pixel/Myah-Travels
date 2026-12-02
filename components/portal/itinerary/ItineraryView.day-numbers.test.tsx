import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ItineraryView from "./ItineraryView";

// Risky fix (bug-hunt math M1): the full itinerary view must display
// GLOBAL, BY-DATE day numbers — the same numbers glance and
// day-by-day show — not the stored per-section dayNumber (which
// restarts at 1 in every section). Display-only: stored values are
// untouched (editors keep using them).

const segBase = {
  startTime: null,
  endTime: null,
  location: null,
  instructions: null,
  confirmation: null,
  referenceType: null,
  referenceLabel: null,
  departureAirport: null,
  arrivalAirport: null,
  departureDatetime: null,
  arrivalDatetime: null,
  airline: null,
  flightNumber: null,
  isHighlighted: false,
};

function day(id: number, date: string, dayNumber: number, title: string) {
  return { id, date, dayNumber, title, segments: [], blocks: [] };
}

function render(itinerary: any): string {
  return renderToStaticMarkup(
    <ItineraryView
      itinerary={itinerary}
      portalSlug="test"
      mode="client"
      sitePalette={{ primary: "#111111", accent: "#222222" }}
      coverImage={null}
    />
  );
}

const twoSection = {
  id: 1,
  title: "Two Section Trip",
  themePreset: null,
  fontPairing: null,
  themePack: null,
  themeArt: null,
  sections: [
    {
      id: 1, title: "City A", baseCity: "A",
      startDate: "2026-01-01", endDate: "2026-01-02",
      themePresetOverride: null, stays: [],
      days: [day(11, "2026-01-01", 1, "Arrive"), day(12, "2026-01-02", 2, "Explore")],
    },
    {
      id: 2, title: "City B", baseCity: "B",
      startDate: "2026-01-03", endDate: "2026-01-04",
      themePresetOverride: null, stays: [],
      // Stored numbers restart at 1 — must NOT surface as Day 1/Day 2.
      days: [day(21, "2026-01-03", 1, "Transfer"), day(22, "2026-01-04", 2, "Depart")],
    },
  ],
};

describe("ItineraryView day numbers (M1: global by date)", () => {
  it("section 2 continues the trip count instead of restarting at Day 1", () => {
    const html = render(twoSection);
    expect(html).toContain("Day 3");
    expect(html).toContain("Day 4");
    // Exactly one "Day 1" and one "Day 2" on the page (section 1's).
    expect(html.match(/Day 1\b/g)).toHaveLength(1);
    expect(html.match(/Day 2\b/g)).toHaveLength(1);
  });

  it("reordered sections: numbers follow dates, not section position", () => {
    const reordered = {
      ...twoSection,
      sections: [twoSection.sections[1], twoSection.sections[0]],
    };
    const html = render(reordered);
    // City B (listed first) holds the later dates → Day 3 / Day 4.
    const cityB = html.indexOf("City B");
    const day3 = html.indexOf("Day 3");
    const cityA = html.indexOf("City A");
    const day1 = html.indexOf("Day 1");
    expect(cityB).toBeGreaterThanOrEqual(0);
    expect(day3).toBeGreaterThan(cityB);
    expect(day3).toBeLessThan(cityA);
    expect(day1).toBeGreaterThan(cityA);
  });

  it("single-section trips render stored numbers unchanged", () => {
    const single = {
      ...twoSection,
      sections: [twoSection.sections[0]],
    };
    const html = render(single);
    expect(html).toContain("Day 1");
    expect(html).toContain("Day 2");
    expect(html).not.toContain("Day 3");
  });
});
