import { describe, it, expect } from "vitest";
import { deriveGlance, deriveDayByDay, condenseGlanceDays } from "./derive";
import { todayISOInTimezone } from "./dates";

// Risky fix (bug-hunt seams R5, worklist #30): the glance used to
// condense against "today" in the ITINERARY timezone only, while
// day-by-day and the itinerary page judge each day against today in
// its own SECTION's timezone. On a multi-timezone trip the tiles on
// the same wall disagreed about which day is today for hours, and the
// baked server date never recomputed offline. Fix: deriveGlance takes
// `now` and condenses per-section (same clock as deriveDayByDay);
// each GlanceDay carries its resolved section tz so the client can
// recompute with condenseGlanceDays at view time. The legacy
// single-date `todayISO` form is unchanged.

function fixture(overrides: any = {}): any {
  return { id: 1, title: "Test Itinerary", sections: [], ...overrides };
}
function section(overrides: any = {}): any {
  return { id: 1, title: "Section", position: 0, days: [], stays: [], ...overrides };
}
function day(overrides: any = {}): any {
  return {
    id: 1, sectionId: 1, date: "2027-03-15", dayNumber: 1,
    orderMode: "time", segments: [], blocks: [], ...overrides,
  };
}

// Itinerary tz America/Toronto; traveller in a Tokyo section.
// Instant: 2027-03-16T00:00:00Z = Mar 15 20:00 Toronto (EDT) = Mar 16 09:00 Tokyo.
const BOUNDARY = new Date("2027-03-16T00:00:00Z");

function tokyoTrip(): any {
  return fixture({
    timezone: "America/Toronto",
    sections: [
      section({
        id: 1, title: "Tokyo", timezone: "Asia/Tokyo",
        days: [
          day({ id: 11, date: "2027-03-15", dayNumber: 1 }),
          day({ id: 12, date: "2027-03-16", dayNumber: 2 }),
          day({ id: 13, date: "2027-03-17", dayNumber: 3 }),
        ],
      }),
    ],
  });
}

describe("R5: glance condenses per-section like day-by-day", () => {
  it("repro: at the boundary instant the finished Tokyo day drops out", () => {
    const full = tokyoTrip();
    const glance = deriveGlance(full, { now: BOUNDARY });
    expect(glance.days.map((d) => d.date)).toEqual(["2027-03-16", "2027-03-17"]);
    // Day numbers stay the trip's own.
    expect(glance.days.map((d) => d.dayNumber)).toEqual([2, 3]);
  });

  it("glance first remaining day is day-by-day's today at the boundary", () => {
    const full = tokyoTrip();
    const dbd = deriveDayByDay(full, BOUNDARY, "Tokyo");
    expect(dbd.state).toBe("during-trip");
    const glance = deriveGlance(full, { now: BOUNDARY });
    if (dbd.state === "during-trip") {
      expect(glance.days[0]?.date).toBe(dbd.day.date);
    }
  });

  it("agreement sweep: whenever day-by-day is during-trip, glance leads with its today", () => {
    const full = tokyoTrip();
    // Every 3 hours across the trip window and beyond.
    const start = Date.parse("2027-03-13T00:00:00Z");
    for (let h = 0; h <= 24 * 7; h += 3) {
      const now = new Date(start + h * 3600_000);
      const dbd = deriveDayByDay(full, now, "Tokyo");
      const glance = deriveGlance(full, { now });
      if (dbd.state === "during-trip") {
        expect(glance.days[0]?.date).toBe(dbd.day.date);
      }
      // Glance never lists a day finished in its own section's tz.
      for (const d of glance.days) {
        expect(d.date >= todayISOInTimezone(d.tz || null, now)).toBe(true);
      }
    }
  });

  it("each section condenses by its own clock at the same instant", () => {
    // Toronto section day Mar 15 is still "today" in Toronto at
    // BOUNDARY; the Tokyo section's Mar 15 is finished. Same date,
    // opposite fates — judged per section.
    const full = fixture({
      timezone: "America/Toronto",
      sections: [
        section({
          id: 1, title: "Toronto", timezone: "America/Toronto",
          days: [day({ id: 11, sectionId: 1, date: "2027-03-15", dayNumber: 1 })],
        }),
        section({
          id: 2, title: "Tokyo", timezone: "Asia/Tokyo",
          days: [
            day({ id: 21, sectionId: 2, date: "2027-03-15", dayNumber: 1 }),
            day({ id: 22, sectionId: 2, date: "2027-03-16", dayNumber: 2 }),
          ],
        }),
      ],
    });
    const glance = deriveGlance(full, { now: BOUNDARY });
    expect(glance.days.map((d) => `${d.sectionTitle}:${d.date}`)).toEqual([
      "Toronto:2027-03-15",
      "Tokyo:2027-03-16",
    ]);
  });

  it("single-timezone trips: now-form matches the old itinerary-tz form", () => {
    const full = fixture({
      timezone: "America/Toronto",
      sections: [
        section({
          id: 1, title: "Home", // no section tz -> itinerary tz
          days: [
            day({ id: 11, date: "2027-03-15", dayNumber: 1 }),
            day({ id: 12, date: "2027-03-16", dayNumber: 2 }),
          ],
        }),
      ],
    });
    const viaNow = deriveGlance(full, { now: BOUNDARY });
    const viaLegacy = deriveGlance(full, {
      todayISO: todayISOInTimezone("America/Toronto", BOUNDARY),
    });
    expect(viaNow.days.map((d) => d.date)).toEqual(viaLegacy.days.map((d) => d.date));
    expect(viaNow.days.map((d) => d.date)).toEqual(["2027-03-15", "2027-03-16"]);
  });

  it("legacy todayISO unchanged; now takes precedence when both given", () => {
    const full = tokyoTrip();
    expect(
      deriveGlance(full, { todayISO: "2027-03-16" }).days.map((d) => d.date)
    ).toEqual(["2027-03-16", "2027-03-17"]);
    // todayISO would keep Mar 15; now (Tokyo Mar 16) drops it.
    expect(
      deriveGlance(full, { todayISO: "2027-03-15", now: BOUNDARY }).days.map((d) => d.date)
    ).toEqual(["2027-03-16", "2027-03-17"]);
    // No options: never condenses (admin tools, older callers).
    expect(deriveGlance(full).days).toHaveLength(3);
  });

  it("each day carries its resolved section timezone", () => {
    const full = fixture({
      timezone: "America/Toronto",
      sections: [
        section({
          id: 1, title: "Tokyo", timezone: "Asia/Tokyo",
          days: [day({ id: 11, sectionId: 1, date: "2027-03-15" })],
        }),
        section({
          id: 2, title: "Inherits", // no tz -> itinerary tz
          days: [day({ id: 21, sectionId: 2, date: "2027-03-16" })],
        }),
      ],
    });
    const days = deriveGlance(full).days;
    expect(days.find((d) => d.date === "2027-03-15")?.tz).toBe("Asia/Tokyo");
    expect(days.find((d) => d.date === "2027-03-16")?.tz).toBe("America/Toronto");
    // No tz anywhere -> "" (UTC fallback convention, like DayIndexEntry).
    const bare = fixture({
      sections: [section({ days: [day({ date: "2027-03-15" })] })],
    });
    expect(deriveGlance(bare).days[0].tz).toBe("");
  });
});

describe("R5: condenseGlanceDays (client recompute / offline)", () => {
  it("a cached full list drops newly finished days at a later view time", () => {
    const full = deriveGlance(tokyoTrip()); // uncondensed, as shipped
    const cachedAt = new Date("2027-03-15T00:00:00Z"); // Tokyo Mar 15 09:00
    expect(condenseGlanceDays(full.days, cachedAt).map((d) => d.date)).toEqual([
      "2027-03-15", "2027-03-16", "2027-03-17",
    ]);
    // Viewed offline a day later: Mar 15 is finished in Tokyo.
    expect(condenseGlanceDays(full.days, BOUNDARY).map((d) => d.date)).toEqual([
      "2027-03-16", "2027-03-17",
    ]);
    // Viewed after the trip: nothing remains.
    expect(
      condenseGlanceDays(full.days, new Date("2027-03-20T00:00:00Z"))
    ).toHaveLength(0);
  });

  it("client recompute matches server derivation for the same instant", () => {
    const full = tokyoTrip();
    const shipped = deriveGlance(full);
    for (const iso of ["2027-03-14T12:00:00Z", "2027-03-16T00:00:00Z", "2027-03-17T20:00:00Z"]) {
      const now = new Date(iso);
      expect(condenseGlanceDays(shipped.days, now).map((d) => d.date)).toEqual(
        deriveGlance(full, { now }).days.map((d) => d.date)
      );
    }
  });

  it("undated days are kept (historical rule)", () => {
    const days = deriveGlance(
      fixture({ sections: [section({ days: [day({ date: null })] })] })
    ).days;
    expect(condenseGlanceDays(days, BOUNDARY)).toHaveLength(1);
  });
});
