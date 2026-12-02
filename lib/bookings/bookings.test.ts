// Booking sheets (Step A, 2026-12-01): prefill mapping, sheet
// row building, copied-state helpers (all pure), plus a DB
// round-trip against the clone's real site.db. Fixture rows are
// hard-deleted after (children first — real FKs have no cascade).

import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { bookings, bookingReservations } from "@/drizzle/schema";
import {
  buildBookingFromItinerary,
  emptyReservation,
  splitDateTime,
} from "./prefill";
import {
  buildSheetSections,
  copyableRows,
  nextUncopiedKey,
  parseCopied,
  serializeCopied,
  toggleCopiedKey,
} from "./fields";
import {
  createBooking,
  deleteBooking,
  getBooking,
  resetCopied,
  setFieldCopied,
  updateBooking,
} from "./index";

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdIds: number[] = [];

afterAll(async () => {
  for (const id of createdIds) {
    db.delete(bookingReservations).where(eq(bookingReservations.bookingId, id)).run();
    db.delete(bookings).where(eq(bookings.id, id)).run();
  }
});

const fakeItinerary = {
  id: 4242,
  title: "Japan in Bloom — 14 Days",
  portalId: 20,
  sections: [
    {
      id: 9,
      title: "Tokyo",
      baseCity: "Tokyo",
      startDate: "2027-03-20",
      endDate: "2027-03-24",
      stays: [
        {
          hotelName: "Hotel Niwa Tokyo",
          kind: "hotel",
          checkInDate: "2027-03-20",
          checkOutDate: "2027-03-25",
          checkInTime: "15:00",
          checkOutTime: "11:00",
          notes: "Quiet room",
        },
      ],
      days: [
        {
          id: 1,
          date: "2027-03-20",
          segments: [
            {
              id: 10,
              type: "travel",
              title: "Flight to Tokyo Haneda",
              confirmation: "AC-EXAMPLE",
              airline: "Air Canada",
              flightNumber: "AC001",
              startTime: "13:05",
              endTime: "16:20",
              legs: [
                {
                  travelMode: "flight",
                  origin: "Toronto (YYZ)",
                  destination: "Tokyo Haneda (HND)",
                  departureAt: "2027-03-20T13:05:00",
                  arrivalAt: "2027-03-21T16:20:00",
                  operator: "Air Canada",
                  identifier: "AC001",
                  reference: null,
                },
              ],
            },
            { id: 11, type: "meal", title: "Dinner", legs: [] },
          ],
        },
      ],
    },
    {
      id: 10,
      title: "Kyoto",
      baseCity: "Kyoto",
      startDate: "2027-03-27",
      endDate: "2027-03-30",
      stays: [
        {
          hotelName: "Ship of Dreams",
          kind: "cruise",
          cruiseLine: "Example Cruises",
          cabin: "8123",
          deck: "8",
          embarkPort: "Yokohama",
          disembarkPort: "Kobe",
          checkInDate: "2027-03-27",
          checkOutDate: "2027-03-30",
        },
      ],
      days: [],
    },
  ],
};

describe("splitDateTime", () => {
  it("splits ISO datetimes, space datetimes, and plain dates", () => {
    expect(splitDateTime("2027-03-20T13:05:00")).toEqual({ date: "2027-03-20", time: "13:05" });
    expect(splitDateTime("2027-03-20 09:00")).toEqual({ date: "2027-03-20", time: "09:00" });
    expect(splitDateTime("2027-03-20")).toEqual({ date: "2027-03-20", time: null });
    expect(splitDateTime(null)).toEqual({ date: null, time: null });
    expect(splitDateTime("  ")).toEqual({ date: null, time: null });
  });
});

describe("buildBookingFromItinerary", () => {
  it("prefills client, dates, stays and travel; skips meals", () => {
    const draft = buildBookingFromItinerary(
      fakeItinerary,
      { name: "Japan in Bloom — Demo", departureDate: null, returnDate: null },
      [{ name: "Sam Traveller" }, { name: null, canonicalName: "Jo Traveller" }]
    );
    expect(draft.clientName).toBe("Sam Traveller");
    expect(draft.paxNames).toBe("Sam Traveller, Jo Traveller");
    expect(draft.tripStart).toBe("2027-03-20");
    expect(draft.tripEnd).toBe("2027-03-30");
    expect(draft.itineraryId).toBe(4242);
    expect(draft.reservations).toHaveLength(3);

    const flight = draft.reservations[0];
    expect(flight.productType).toBe("Flight");
    expect(flight.supplierName).toBe("Air Canada");
    expect(flight.confirmationNumber).toBe("AC-EXAMPLE");
    expect(flight.departDate).toBe("2027-03-20");
    expect(flight.departTime).toBe("13:05");
    expect(flight.departCity).toBe("Toronto (YYZ)");
    expect(flight.returnDate).toBe("2027-03-21");
    expect(flight.returnCity).toBe("Tokyo Haneda (HND)");
    expect(flight.flightDetails).toContain("AC001");
    expect(flight.flightDetails).toContain("Toronto (YYZ) → Tokyo Haneda (HND)");

    const hotel = draft.reservations[1];
    expect(hotel.productType).toBe("Hotel");
    expect(hotel.supplierName).toBe("Hotel Niwa Tokyo");
    expect(hotel.propertyName).toBe("Hotel Niwa Tokyo");
    expect(hotel.departDate).toBe("2027-03-20");
    expect(hotel.returnDate).toBe("2027-03-25");
    expect(hotel.remarks).toBe("Quiet room");

    const cruise = draft.reservations[2];
    expect(cruise.productType).toBe("Cruise");
    expect(cruise.supplierName).toBe("Example Cruises");
    expect(cruise.propertyName).toBe("Ship of Dreams");
    expect(cruise.departCity).toBe("Yokohama");
    expect(cruise.returnCity).toBe("Kobe");
    expect(cruise.roomServiceText).toBe("Cabin 8123, Deck 8");
  });

  it("falls back to portal name and portal dates; never invents pricing", () => {
    const draft = buildBookingFromItinerary(
      fakeItinerary,
      { name: "Japan in Bloom — Demo", departureDate: "2027-03-19", returnDate: "2027-04-03" },
      []
    );
    expect(draft.clientName).toBe("Japan in Bloom — Demo");
    expect(draft.paxNames).toBeNull();
    expect(draft.tripStart).toBe("2027-03-19");
    expect(draft.tripEnd).toBe("2027-04-03");
    for (const r of draft.reservations) {
      expect(r.publishedFare).toBeNull();
      expect(r.sellingFare).toBeNull();
      expect(r.taxAmount).toBeNull();
      expect(r.commission).toBeNull();
    }
  });
});

describe("buildSheetSections", () => {
  const booking = {
    clientName: "Sam Traveller",
    paxNames: "Sam Traveller, Jo Traveller",
    tripStart: "2027-03-20",
    tripEnd: "2027-03-30",
  };
  const reservations = [
    {
      id: 7,
      ...emptyReservation(),
      supplierName: "Air Canada",
      confirmationNumber: "ABC123",
      productType: "Flight",
      departDate: "2027-03-20",
      publishedFare: 1200,
      taxAmount: 180.5,
    },
  ];

  it("orders sections ClientLinq-style, flags dropdowns, skips empties", () => {
    const sections = buildSheetSections(booking, reservations);
    expect(sections.map((s) => s.id)).toEqual(["client", "trip", "res-7", "pricing"]);

    const client = sections[0];
    expect(client.rows.map((r) => r.key)).toEqual(["client_name", "pax_names", "pii_lookup"]);
    expect(client.rows[2].info).toBe(true);

    const res = sections[2];
    expect(res.rows.map((r) => r.key)).toEqual([
      "res:7:supplier_name",
      "res:7:confirmation_number",
      "res:7:product_type",
      "res:7:depart_date",
    ]);
    expect(res.rows[0].dropdown).toBe(true);
    expect(res.rows[2].dropdown).toBe(true);
    expect(res.rows[1].dropdown).toBeUndefined();

    const pricing = sections[3];
    expect(pricing.rows.map((r) => r.key)).toEqual(["res:7:published_fare", "res:7:tax_amount"]);
    expect(pricing.rows[0].value).toBe("1200.00");
    expect(pricing.rows[1].value).toBe("180.50");
  });

  it("omits the pricing block entirely when no pricing exists", () => {
    const sections = buildSheetSections(booking, [
      { id: 7, ...emptyReservation(), supplierName: "Air Canada" },
    ]);
    expect(sections.map((s) => s.id)).toEqual(["client", "trip", "res-7"]);
  });
});

describe("copied-state helpers", () => {
  it("parses, toggles and serializes", () => {
    expect(parseCopied(null)).toEqual([]);
    expect(parseCopied("not json")).toEqual([]);
    expect(parseCopied('["a", 3, "b"]')).toEqual(["a", "b"]);
    expect(toggleCopiedKey(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleCopiedKey(["a", "b"], "a", false)).toEqual(["b"]);
    expect(serializeCopied(["a", "a", "b"])).toBe('["a","b"]');
  });

  it("advances to the next uncopied row and wraps", () => {
    const rows = copyableRows(
      buildSheetSections(
        { clientName: "Sam", paxNames: null, tripStart: "2027-03-20", tripEnd: null },
        []
      )
    );
    expect(rows.map((r) => r.key)).toEqual(["client_name", "trip_start"]);
    expect(nextUncopiedKey(rows, new Set())).toBe("client_name");
    expect(nextUncopiedKey(rows, new Set(["client_name"]), "client_name")).toBe("trip_start");
    expect(nextUncopiedKey(rows, new Set(["trip_start"]), "trip_start")).toBe("client_name");
    expect(nextUncopiedKey(rows, new Set(["client_name", "trip_start"]))).toBeNull();
  });
});

describe("booking DB round-trip", () => {
  it("creates, persists copied marks, updates in place, deletes", async () => {
    const draft = buildBookingFromItinerary(fakeItinerary, null, [{ name: `Tester ${uniq()}` }]);
    draft.itineraryId = null; // fake itinerary id would violate the FK
    const id = await createBooking(draft);
    createdIds.push(id);

    const found = await getBooking(id);
    expect(found).not.toBeNull();
    expect(found!.reservations).toHaveLength(3);
    const firstResId = found!.reservations[0].id;

    const afterCopy = await setFieldCopied(id, "client_name", true);
    expect(afterCopy).toContain("client_name");
    const reloaded = await getBooking(id);
    expect(parseCopied(reloaded!.booking.copiedFields)).toContain("client_name");

    // Edit: rename client, change a fare on the first reservation,
    // drop the last reservation. Reservation ids must survive so
    // copied keys stay valid.
    await updateBooking(id, {
      clientName: "Renamed Client",
      reservations: reloaded!.reservations.slice(0, 2).map((r, i) => ({
        id: r.id,
        supplierName: r.supplierName,
        confirmationNumber: r.confirmationNumber,
        productType: r.productType,
        departDate: r.departDate,
        departTime: r.departTime,
        departCity: r.departCity,
        returnDate: r.returnDate,
        returnTime: r.returnTime,
        returnCity: r.returnCity,
        propertyName: r.propertyName,
        roomServiceText: r.roomServiceText,
        flightDetails: r.flightDetails,
        remarks: r.remarks,
        publishedFare: i === 0 ? 999.99 : r.publishedFare,
        sellingFare: r.sellingFare,
        taxAmount: r.taxAmount,
        commission: r.commission,
      })),
    });
    const updated = await getBooking(id);
    expect(updated!.booking.clientName).toBe("Renamed Client");
    expect(updated!.reservations).toHaveLength(2);
    expect(updated!.reservations[0].id).toBe(firstResId);
    expect(updated!.reservations[0].publishedFare).toBe(999.99);
    expect(parseCopied(updated!.booking.copiedFields)).toContain("client_name");

    await resetCopied(id);
    const cleared = await getBooking(id);
    expect(parseCopied(cleared!.booking.copiedFields)).toEqual([]);

    await deleteBooking(id);
    createdIds.splice(createdIds.indexOf(id), 1);
    expect(await getBooking(id)).toBeNull();
    const orphans = await db
      .select()
      .from(bookingReservations)
      .where(eq(bookingReservations.bookingId, id));
    expect(orphans).toHaveLength(0);
  });

  it("trims text at commit — spaces survive inside words, not around them", async () => {
    const draft = buildBookingFromItinerary(fakeItinerary, null, [{ name: `Tester ${uniq()}` }]);
    draft.itineraryId = null; // fake itinerary id would violate the FK
    draft.clientName = "  Draft Client  ";
    draft.reservations[0].supplierName = "  West Jet  ";
    const id = await createBooking(draft);
    createdIds.push(id);

    const created = await getBooking(id);
    expect(created!.booking.clientName).toBe("Draft Client");
    expect(created!.reservations[0].supplierName).toBe("West Jet");

    await updateBooking(id, {
      bookedBy: "   ",
      clientName: "  Spaced Client  ",
      reservations: created!.reservations.map((r, i) => ({
        id: r.id,
        supplierName: i === 0 ? "  Air Canada  " : r.supplierName,
        confirmationNumber: i === 0 ? "   " : r.confirmationNumber,
        productType: r.productType,
        departDate: r.departDate,
        departTime: r.departTime,
        departCity: r.departCity,
        returnDate: r.returnDate,
        returnTime: r.returnTime,
        returnCity: r.returnCity,
        propertyName: r.propertyName,
        roomServiceText: r.roomServiceText,
        flightDetails: r.flightDetails,
        remarks: r.remarks,
        publishedFare: r.publishedFare,
        sellingFare: r.sellingFare,
        taxAmount: r.taxAmount,
        commission: r.commission,
      })),
    });
    const updated = await getBooking(id);
    expect(updated!.booking.bookedBy).toBe("Myah");
    expect(updated!.booking.clientName).toBe("Spaced Client");
    expect(updated!.reservations[0].supplierName).toBe("Air Canada");
    expect(updated!.reservations[0].confirmationNumber).toBeNull();

    await deleteBooking(id);
    createdIds.splice(createdIds.indexOf(id), 1);
  });
});
