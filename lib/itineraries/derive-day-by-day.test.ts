import { describe, it, expect } from "vitest";
import {
  deriveDayByDay,
  deriveDayIndex,
  formatDateISOInTimezone,
  computeTodayInTimezone,
} from "./derive";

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
function stay(overrides: any = {}): any {
  return {
    id: 1, sectionId: 1, hotelName: "Hotel",
    checkInDate: "2026-01-01", checkOutDate: "2026-01-03",
    checkInTime: "15:00", checkOutTime: "11:00",
    ...overrides,
  };
}
function seg(overrides: any = {}): any {
  return {
    id: 1, dayId: 1, type: "activity",
    title: "Activity", startTime: null, endTime: null,
    location: null, instructions: null, confirmation: null,
    airline: null, flightNumber: null, legs: [],
    ...overrides,
  };
}

function now(dateStr: string): Date {
  // Midday UTC — avoids midnight boundary issues in any timezone
  return new Date(dateStr + "T12:00:00Z");
}

describe("formatDateISOInTimezone", () => {
  it("returns YYYY-MM-DD in given timezone", () => {
    const d = new Date("2026-01-15T12:00:00Z");
    expect(formatDateISOInTimezone(d, "America/Toronto")).toBe("2026-01-15");
    expect(formatDateISOInTimezone(d, "Asia/Tokyo")).toBe("2026-01-15");
  });

  it("different timezones produce different dates at same instant", () => {
    const d = new Date("2026-01-15T03:00:00Z");
    expect(formatDateISOInTimezone(d, "America/Toronto")).toBe("2026-01-14");
    expect(formatDateISOInTimezone(d, "Asia/Tokyo")).toBe("2026-01-15");
  });

  it("null timezone falls back to UTC", () => {
    const d = new Date("2026-01-15T23:30:00Z");
    expect(formatDateISOInTimezone(d, null)).toBe("2026-01-15");
  });

  it("invalid timezone falls back to UTC", () => {
    const d = new Date("2026-01-15T23:30:00Z");
    expect(formatDateISOInTimezone(d, "Invalid/Zone")).toBe("2026-01-15");
  });
});

describe("computeTodayInTimezone", () => {
  it("uses now parameter", () => {
    const d = new Date("2026-03-15T10:00:00Z");
    expect(computeTodayInTimezone("America/Toronto", d)).toBe("2026-03-15");
  });
});

describe("deriveDayByDay", () => {
  it("pre-trip: today before earliest", () => {
    const full = fixture({
      sections: [section({ days: [day({ date: "2026-01-15" })] })],
    });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    expect(r.state).toBe("pre-trip");
    if (r.state === "pre-trip") {
      expect(r.daysUntil).toBe(14);
      expect(r.destination).toBe("Tokyo");
    }
  });

  it("pre-trip across month boundary", () => {
    const full = fixture({
      sections: [section({ days: [day({ date: "2026-02-05" })] })],
    });
    const r = deriveDayByDay(full, now("2026-01-28"), "Tokyo");
    if (r.state === "pre-trip") expect(r.daysUntil).toBe(8);
  });

  it("during-trip: today matches a day", () => {
    const full = fixture({
      sections: [section({ days: [day({ date: "2026-01-01" })] })],
    });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    expect(r.state).toBe("during-trip");
    if (r.state === "during-trip") {
      expect(r.day.dayNumber).toBe(1);
      expect(r.day.date).toBe("2026-01-01");
    }
  });

  it("no-plan-today: today in window but no day row", () => {
    const full = fixture({
      sections: [section({
        days: [day({ date: "2026-01-01" }), day({ id: 3, date: "2026-01-03" })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-02"), "Tokyo");
    expect(r.state).toBe("no-plan-today");
  });

  it("post-trip: today after latest", () => {
    const full = fixture({
      sections: [section({ days: [day({ date: "2026-01-01" })] })],
    });
    const r = deriveDayByDay(full, now("2026-02-01"), "Tokyo");
    expect(r.state).toBe("post-trip");
  });

  it("no-window: no days", () => {
    const full = fixture({ sections: [] });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    expect(r.state).toBe("no-window");
  });

  it("segments ordered by startTime, null last", () => {
    const full = fixture({
      sections: [section({
        days: [day({
          date: "2026-01-01",
          segments: [
            seg({ id: 1, title: "Late", startTime: "14:00" }),
            seg({ id: 2, title: "Early", startTime: "08:00" }),
            seg({ id: 3, title: "NullTime", startTime: null }),
          ],
        })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    if (r.state === "during-trip") {
      expect(r.day.segments.map(s => s.title)).toEqual(["Early", "Late", "NullTime"]);
    }
  });

  it("medium detail included: title, times, location", () => {
    const full = fixture({
      sections: [section({
        days: [day({
          date: "2026-01-01",
          segments: [seg({
            title: "Museum",
            startTime: "09:00",
            endTime: "17:00",
            location: "Shibuya",
          })],
        })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    if (r.state === "during-trip") {
      expect(r.day.segments[0].title).toBe("Museum");
      expect(r.day.segments[0].startTime).toBe("09:00");
      expect(r.day.segments[0].endTime).toBe("17:00");
      expect(r.day.segments[0].location).toBe("Shibuya");
    }
  });

  it("data leakage: no instructions, no confirmation, no references", () => {
    const full = fixture({
      sections: [section({
        days: [day({
          date: "2026-01-01",
          segments: [seg({
            title: "Flight",
            type: "travel",
            instructions: "Meet at gate 5",
            confirmation: "ABC123",
            referenceLabel: "Booking",
            legs: [{ travelMode: "flight", operator: "AC", identifier: "AC1" }],
          })],
        })],
        stays: [stay({ notes: "Call ahead", address: "123 Main St" })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    const s = JSON.stringify(r);
    expect(s).not.toContain("Meet at gate");
    expect(s).not.toContain("ABC123");
    expect(s).not.toContain("Booking");
    expect(s).not.toContain("Call ahead");
    expect(s).not.toContain("123 Main St");
  });

  it("stay: isCheckinDay and isCheckoutDay flags", () => {
    const full = fixture({
      sections: [section({
        days: [day({ date: "2026-01-01" }), day({ id: 2, date: "2026-01-02" })],
        stays: [stay({ checkInDate: "2026-01-01", checkOutDate: "2026-01-02" })],
      })],
    });
    const checkin = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    if (checkin.state === "during-trip") {
      expect(checkin.day.stay?.isCheckinDay).toBe(true);
      expect(checkin.day.stay?.isCheckoutDay).toBe(false);
    }
    const checkout = deriveDayByDay(full, now("2026-01-02"), "Tokyo");
    expect(checkout.state).toBe("during-trip");
    if (checkout.state === "during-trip") {
      // Checkout morning: the departing stay shows so the traveller
      // sees the hotel name and checkout time (bug-hunt math M2).
      expect(checkout.day.stay?.hotelName).toBe("Hotel");
      expect(checkout.day.stay?.isCheckoutDay).toBe(true);
      expect(checkout.day.stay?.isCheckinDay).toBe(false);
      expect(checkout.day.stay?.checkOutTime).toBe("11:00");
      expect(checkout.day.stay?.departingCheckout ?? null).toBeNull();
    }
  });

  it("stay: mid-stay day unchanged (both flags false)", () => {
    const full = fixture({
      sections: [section({
        days: [day({ date: "2026-01-02" })],
        stays: [stay({ checkInDate: "2026-01-01", checkOutDate: "2026-01-04" })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-02"), "Tokyo");
    expect(r.state).toBe("during-trip");
    if (r.state === "during-trip") {
      expect(r.day.stay?.hotelName).toBe("Hotel");
      expect(r.day.stay?.isCheckinDay).toBe(false);
      expect(r.day.stay?.isCheckoutDay).toBe(false);
      expect(r.day.stay?.departingCheckout ?? null).toBeNull();
    }
  });

  it("stay: turnover day shows tonight's stay plus departing checkout", () => {
    const full = fixture({
      sections: [section({
        days: [day({ date: "2026-01-03" })],
        stays: [
          stay({ id: 1, hotelName: "Old Hotel", checkInDate: "2026-01-01", checkOutDate: "2026-01-03", checkOutTime: "11:00" }),
          stay({ id: 2, hotelName: "New Hotel", checkInDate: "2026-01-03", checkOutDate: "2026-01-05", checkInTime: "15:00" }),
        ],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-03"), "Tokyo");
    expect(r.state).toBe("during-trip");
    if (r.state === "during-trip") {
      expect(r.day.stay?.hotelName).toBe("New Hotel");
      expect(r.day.stay?.isCheckinDay).toBe(true);
      expect(r.day.stay?.isCheckoutDay).toBe(false);
      expect(r.day.stay?.departingCheckout?.hotelName).toBe("Old Hotel");
      expect(r.day.stay?.departingCheckout?.checkOutTime).toBe("11:00");
    }
  });

  it("stay: day after checkout has no stay (past stay not resurrected)", () => {
    const full = fixture({
      sections: [section({
        days: [day({ date: "2026-01-04" })],
        stays: [stay({ checkInDate: "2026-01-01", checkOutDate: "2026-01-03" })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-04"), "Tokyo");
    expect(r.state).toBe("during-trip");
    if (r.state === "during-trip") {
      expect(r.day.stay).toBeNull();
    }
  });

  it("stay: same-day check-in/check-out shows as departing", () => {
    const full = fixture({
      sections: [section({
        days: [day({ date: "2026-01-02" })],
        stays: [stay({ checkInDate: "2026-01-02", checkOutDate: "2026-01-02" })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-02"), "Tokyo");
    expect(r.state).toBe("during-trip");
    if (r.state === "during-trip") {
      expect(r.day.stay?.hotelName).toBe("Hotel");
      expect(r.day.stay?.isCheckoutDay).toBe(true);
    }
  });

  it("stay: departing stay in another section is not shown (section scope)", () => {
    const full = fixture({
      sections: [
        section({ id: 1, title: "Tokyo", days: [day({ id: 1, date: "2026-01-01" })], stays: [stay({ checkInDate: "2026-01-01", checkOutDate: "2026-01-03" })] }),
        section({ id: 2, title: "Kyoto", days: [day({ id: 2, date: "2026-01-03" })], stays: [] }),
      ],
    });
    const r = deriveDayByDay(full, now("2026-01-03"), "Japan");
    expect(r.state).toBe("during-trip");
    if (r.state === "during-trip") {
      expect(r.day.stay).toBeNull();
    }
  });

  it("travel segment gets transport object with legCount", () => {
    const full = fixture({
      sections: [section({
        days: [day({
          date: "2026-01-01",
          segments: [seg({
            type: "travel",
            title: "Flight",
            legs: [
              { travelMode: "flight", operator: "AC", identifier: "AC1", origin: "YYZ", destination: "NRT" },
              { travelMode: "flight", operator: "AC", identifier: "AC2", origin: "NRT", destination: "HND" },
            ],
          })],
        })],
      })],
    });
    const r = deriveDayByDay(full, now("2026-01-01"), "Tokyo");
    if (r.state === "during-trip") {
      expect(r.day.segments[0].transport?.legCount).toBe(2);
      expect(r.day.segments[0].transport?.operator).toBe("AC");
      expect(r.day.segments[0].transport?.origin).toBe("YYZ");
    }
  });

  it("multi-section: correct day lookup", () => {
    const full = fixture({
      sections: [
        section({ id: 1, title: "Tokyo", days: [
          day({ id: 1, date: "2026-01-01", dayNumber: 1 }),
          day({ id: 2, date: "2026-01-02", dayNumber: 2 }),
        ]}),
        section({ id: 2, title: "Kyoto", days: [
          day({ id: 3, date: "2026-01-03", dayNumber: 1 }),
        ]}),
      ],
    });
    const r = deriveDayByDay(full, now("2026-01-03"), "Japan");
    if (r.state === "during-trip") {
      expect(r.day.sectionTitle).toBe("Kyoto");
      expect(r.day.dayNumber).toBe(3); // global counter
    }
  });
});

describe("deriveDayIndex (pwa R9)", () => {
  function trip(): any {
    return fixture({
      timezone: "UTC",
      sections: [
        section({
          id: 1, title: "Probe City", timezone: "UTC",
          days: [
            day({ id: 1, date: "2026-01-01", dayNumber: 1, title: "Arrival", segments: [
              seg({ id: 1, title: "Walk", startTime: "09:00", location: "Park", instructions: "SECRET", confirmation: "CONF1" }),
            ]}),
            day({ id: 2, date: "2026-01-02", dayNumber: 2, title: "Middle", segments: [
              seg({ id: 2, title: "Tour", startTime: "08:30", location: "Tower" }),
              seg({ id: 3, type: "travel", title: "Flight", startTime: "13:00", legs: [
                { id: 1, travelMode: "flight", operator: "ProbeAir", identifier: "PA123", origin: "AAA", destination: "BBB" },
              ]}),
            ]}),
            day({ id: 3, date: "2026-01-03", dayNumber: 3, title: "Departure", segments: [
              seg({ id: 4, title: "Brunch", startTime: "10:00" }),
            ]}),
          ],
          stays: [stay({ kind: "resort", mealPlan: "All inclusive", resortBrand: "Probe Resorts" })],
        }),
      ],
    });
  }

  it("each entry's detail equals the server banner for that day", () => {
    const full = trip();
    const index = deriveDayIndex(full);
    expect(index.map((e) => e.date)).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
    for (const entry of index) {
      const server = deriveDayByDay(full, now(entry.date), "Probe City");
      expect(server.state).toBe("during-trip");
      if (server.state === "during-trip") {
        expect(entry.day).toEqual(server.day);
      }
    }
  });

  it("checkout day carries the departing stay + checkout time", () => {
    const index = deriveDayIndex(trip());
    const last = index[2];
    expect(last.day.stay?.hotelName).toBe("Hotel");
    expect(last.day.stay?.isCheckoutDay).toBe(true);
    expect(last.day.stay?.checkOutTime).toBe("11:00");
  });

  it("detail stays whitelisted: no instructions/confirmation anywhere", () => {
    const json = JSON.stringify(deriveDayIndex(trip()));
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("CONF1");
    expect(json).not.toContain("instructions");
    expect(json).not.toContain("confirmation");
  });

  it("carries per-section tz + global day numbers", () => {
    const index = deriveDayIndex(trip());
    expect(index.map((e) => e.dayNumber)).toEqual([1, 2, 3]);
    expect(index[0].tz).toBe("UTC");
    expect(index[1].day.segments[1].transport?.operator).toBe("ProbeAir");
  });
});
