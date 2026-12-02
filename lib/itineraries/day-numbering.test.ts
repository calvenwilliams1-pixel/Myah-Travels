import { describe, it, expect } from "vitest";
import { deriveGlance, deriveDayByDay } from "./derive";

// Risky fix (bug-hunt math M1): "Day N" must mean the same day in
// every client view. One rule everywhere: GLOBAL, BY DATE — the
// day-by-day rule. Stored per-section dayNumber is an editing
// artifact and must never surface in client views.

function fixture(overrides: any = {}): any {
  return { id: 1, title: "Test Itinerary", sections: [], ...overrides };
}
function section(overrides: any = {}): any {
  return { id: 1, title: "Section", position: 0, days: [], stays: [], ...overrides };
}
function day(overrides: any = {}): any {
  return {
    id: 1, sectionId: 1, date: "2026-01-01", dayNumber: 1,
    orderMode: "time", segments: [], blocks: [], ...overrides,
  };
}
function now(dateStr: string): Date {
  return new Date(dateStr + "T12:00:00Z");
}

// Two sections, stored dayNumbers restart at 1 in section 2 (the
// per-section storage rule). Dates run 01-01..01-04.
function twoSectionTrip(sectionOrder: "chronological" | "reordered"): any {
  const s1 = section({
    id: 1, title: "City A", position: 0,
    days: [
      day({ id: 11, sectionId: 1, date: "2026-01-01", dayNumber: 1 }),
      day({ id: 12, sectionId: 1, date: "2026-01-02", dayNumber: 2 }),
    ],
  });
  const s2 = section({
    id: 2, title: "City B", position: 1,
    days: [
      day({ id: 21, sectionId: 2, date: "2026-01-03", dayNumber: 1 }),
      day({ id: 22, sectionId: 2, date: "2026-01-04", dayNumber: 2 }),
    ],
  });
  return fixture({
    sections: sectionOrder === "chronological" ? [s1, s2] : [s2, s1],
  });
}

function glanceNumberFor(full: any, date: string): number | undefined {
  return deriveGlance(full).days.find((d) => d.date === date)?.dayNumber;
}
function dayByDayNumberFor(full: any, date: string): number | undefined {
  const r = deriveDayByDay(full, now(date));
  return r.state === "during-trip" ? r.day.dayNumber : undefined;
}

describe("M1: one day-numbering rule (global, by date)", () => {
  it("glance numbers section 2's first day globally, not per-section", () => {
    const full = twoSectionTrip("chronological");
    expect(glanceNumberFor(full, "2026-01-03")).toBe(3);
    expect(glanceNumberFor(full, "2026-01-04")).toBe(4);
  });

  it("reordered sections: glance and day-by-day agree on every date", () => {
    const full = twoSectionTrip("reordered");
    for (const date of ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"]) {
      expect(glanceNumberFor(full, date)).toBe(dayByDayNumberFor(full, date));
    }
    // And the agreed rule is by date: 01-01 is Day 1 even though its
    // section is listed second.
    expect(glanceNumberFor(full, "2026-01-01")).toBe(1);
    expect(glanceNumberFor(full, "2026-01-03")).toBe(3);
  });

  it("glance lists days chronologically with ascending numbers", () => {
    const full = twoSectionTrip("reordered");
    const result = deriveGlance(full);
    expect(result.days.map((d) => d.date)).toEqual([
      "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04",
    ]);
    expect(result.days.map((d) => d.dayNumber)).toEqual([1, 2, 3, 4]);
  });

  it("condensing keeps global-by-date numbers after reorder", () => {
    const full = twoSectionTrip("reordered");
    const result = deriveGlance(full, { todayISO: "2026-01-03" });
    expect(result.days.map((d) => d.date)).toEqual(["2026-01-03", "2026-01-04"]);
    expect(result.days.map((d) => d.dayNumber)).toEqual([3, 4]);
  });

  it("single-section trips are unchanged", () => {
    const full = fixture({
      sections: [
        section({
          days: [
            day({ id: 1, date: "2026-01-01", dayNumber: 1 }),
            day({ id: 2, date: "2026-01-02", dayNumber: 2 }),
            day({ id: 3, date: "2026-01-03", dayNumber: 3 }),
          ],
        }),
      ],
    });
    expect(deriveGlance(full).days.map((d) => d.dayNumber)).toEqual([1, 2, 3]);
    expect(dayByDayNumberFor(full, "2026-01-02")).toBe(2);
  });

  it("sailing section (stored numbers renumbered 1..N in-section) displays globally", () => {
    // Sailing layout renumbers stored dayNumber within the section;
    // display derivation by date must still continue the trip count.
    const full = fixture({
      sections: [
        section({
          id: 1, title: "Port city", position: 0,
          days: [
            day({ id: 11, sectionId: 1, date: "2026-02-01", dayNumber: 1 }),
            day({ id: 12, sectionId: 1, date: "2026-02-02", dayNumber: 2 }),
          ],
        }),
        section({
          id: 2, title: "Cruise", position: 1,
          days: [
            day({ id: 21, sectionId: 2, date: "2026-02-03", dayNumber: 1, title: "Embark — Miami" }),
            day({ id: 22, sectionId: 2, date: "2026-02-04", dayNumber: 2, title: "At Sea" }),
            day({ id: 23, sectionId: 2, date: "2026-02-05", dayNumber: 3, title: "Disembark — Miami" }),
          ],
        }),
      ],
    });
    expect(glanceNumberFor(full, "2026-02-03")).toBe(3);
    expect(glanceNumberFor(full, "2026-02-05")).toBe(5);
    expect(dayByDayNumberFor(full, "2026-02-04")).toBe(4);
  });
});
