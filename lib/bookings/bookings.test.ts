// Booking sheets (Step A, 2026-12-01): prefill mapping, sheet
// row building, copied-state helpers (all pure), plus a DB
// round-trip against the clone's real site.db. Fixture rows are
// hard-deleted after (children first — real FKs have no cascade).

import { describe, it, expect, afterAll } from "vitest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activityLog,
  bookings,
  bookingReservations,
  itineraries,
  itinerarySections,
  portalMembers,
  portals,
} from "@/drizzle/schema";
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
  createBookingFromItinerary,
  deleteBooking,
  getBooking,
  resetCopied,
  setFieldCopied,
  updateBooking,
} from "./index";

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdIds: number[] = [];
const fixturePortalIds: number[] = [];
const fixtureItineraryIds: number[] = [];

afterAll(async () => {
  for (const id of createdIds) {
    db.delete(bookingReservations).where(eq(bookingReservations.bookingId, id)).run();
    db.delete(bookings).where(eq(bookings.id, id)).run();
    db.delete(activityLog)
      .where(and(eq(activityLog.entityType, "booking"), eq(activityLog.entityId, id)))
      .run();
  }
  // Booking rows first (they reference the itineraries), then the
  // trip fixtures children-first.
  if (fixtureItineraryIds.length > 0) {
    db.delete(itinerarySections)
      .where(inArray(itinerarySections.itineraryId, fixtureItineraryIds))
      .run();
    db.delete(itineraries).where(inArray(itineraries.id, fixtureItineraryIds)).run();
  }
  if (fixturePortalIds.length > 0) {
    db.delete(portalMembers).where(inArray(portalMembers.portalId, fixturePortalIds)).run();
    db.delete(portals).where(inArray(portals.id, fixturePortalIds)).run();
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

  it("prefers the itinerary's own dates over stale portal dates", () => {
    const draft = buildBookingFromItinerary(
      fakeItinerary,
      { name: "Japan in Bloom — Demo", departureDate: "2027-03-19", returnDate: "2027-04-03" },
      [{ name: "Sam Traveller" }]
    );
    expect(draft.tripStart).toBe("2027-03-20");
    expect(draft.tripEnd).toBe("2027-03-30");
    // Per-reservation dates are untouched by the trip-date choice.
    expect(draft.reservations[0].departDate).toBe("2027-03-20");
    expect(draft.reservations[1].returnDate).toBe("2027-03-25");
  });

  it("uses dated days when sections carry no dates, still ahead of portal dates", () => {
    const dayDated = {
      ...fakeItinerary,
      sections: [
        {
          id: 9,
          title: "Tokyo",
          baseCity: "Tokyo",
          startDate: null,
          endDate: null,
          stays: [],
          days: [
            { id: 1, date: "2027-05-02", segments: [] },
            { id: 2, date: "2027-05-06", segments: [] },
          ],
        },
      ],
    };
    const draft = buildBookingFromItinerary(
      dayDated,
      { name: "Demo", departureDate: "2027-01-01", returnDate: "2027-01-31" },
      []
    );
    expect(draft.tripStart).toBe("2027-05-02");
    expect(draft.tripEnd).toBe("2027-05-06");
  });

  it("falls back per side: itinerary start with portal end when only a start is dated", () => {
    const startOnly = {
      ...fakeItinerary,
      sections: [
        {
          id: 9,
          title: "Tokyo",
          baseCity: "Tokyo",
          startDate: "2027-08-10",
          endDate: null,
          stays: [],
          days: [],
        },
      ],
    };
    const draft = buildBookingFromItinerary(
      startOnly,
      { name: "Demo", departureDate: "2027-01-01", returnDate: "2027-08-20" },
      []
    );
    expect(draft.tripStart).toBe("2027-08-10");
    expect(draft.tripEnd).toBe("2027-08-20");
  });

  it("falls back to portal name and portal dates when the itinerary is undated; never invents pricing", () => {
    const undated = {
      ...fakeItinerary,
      sections: fakeItinerary.sections.map((s) => ({
        ...s,
        startDate: null,
        endDate: null,
        days: [],
      })),
    };
    const draft = buildBookingFromItinerary(
      undated,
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

// Risky fix (pass1-booking R8): the passengers prefill must include
// banned/paused members (portal access state is not travel state),
// and the itinerary's own dates must win over portal dates.
async function makeTripFixture(opts: {
  portalDates?: { departureDate: string | null; returnDate: string | null };
  members: Array<{ name: string; status?: string; deleted?: boolean }>;
  sectionDates?: { startDate: string | null; endDate: string | null } | null;
}) {
  const tag = uniq();
  const [portal] = await db
    .insert(portals)
    .values({
      name: `Prefill Portal ${tag}`,
      slug: `prefill-${tag}`,
      departureDate: opts.portalDates?.departureDate ?? null,
      returnDate: opts.portalDates?.returnDate ?? null,
    })
    .returning();
  fixturePortalIds.push(portal.id);
  for (const m of opts.members) {
    await db.insert(portalMembers).values({
      portalId: portal.id,
      email: `${uniq()}@example.test`,
      name: m.name,
      status: m.status ?? "active",
      deletedAt: m.deleted ? "2026-12-01 00:00:00" : null,
    });
  }
  const [itin] = await db
    .insert(itineraries)
    .values({ portalId: portal.id, title: `Prefill Trip ${tag}` })
    .returning();
  fixtureItineraryIds.push(itin.id);
  if (opts.sectionDates !== null) {
    await db.insert(itinerarySections).values({
      itineraryId: itin.id,
      title: "Leg",
      startDate: opts.sectionDates?.startDate ?? null,
      endDate: opts.sectionDates?.endDate ?? null,
    });
  }
  return { portalId: portal.id, itineraryId: itin.id };
}

describe("createBookingFromItinerary", () => {
  it("includes banned/paused members, excludes deleted, prefers itinerary dates", async () => {
    const { itineraryId } = await makeTripFixture({
      portalDates: { departureDate: "2027-01-01", returnDate: "2027-01-31" },
      members: [
        { name: "Active Ana" },
        { name: "Paused Pete", status: "banned" },
        { name: "Gone Gail", deleted: true },
      ],
      sectionDates: { startDate: "2027-03-20", endDate: "2027-03-30" },
    });
    const id = await createBookingFromItinerary(itineraryId);
    createdIds.push(id);
    const found = await getBooking(id);
    expect(found).not.toBeNull();
    expect(found!.booking.paxNames).toBe("Active Ana, Paused Pete");
    expect(found!.booking.clientName).toBe("Active Ana");
    expect(found!.booking.tripStart).toBe("2027-03-20");
    expect(found!.booking.tripEnd).toBe("2027-03-30");
  });

  it("active-only portal prefills exactly as before", async () => {
    const { itineraryId } = await makeTripFixture({
      members: [{ name: "First Fred" }, { name: "Second Sue" }],
      sectionDates: { startDate: "2027-06-01", endDate: "2027-06-05" },
    });
    const id = await createBookingFromItinerary(itineraryId);
    createdIds.push(id);
    const found = await getBooking(id);
    expect(found!.booking.paxNames).toBe("First Fred, Second Sue");
    expect(found!.booking.clientName).toBe("First Fred");
    expect(found!.booking.tripStart).toBe("2027-06-01");
    expect(found!.booking.tripEnd).toBe("2027-06-05");
  });

  it("falls back to portal dates when the itinerary has no dated sections", async () => {
    const { itineraryId } = await makeTripFixture({
      portalDates: { departureDate: "2027-02-02", returnDate: "2027-02-12" },
      members: [{ name: "Solo Sam" }],
      sectionDates: { startDate: null, endDate: null },
    });
    const id = await createBookingFromItinerary(itineraryId);
    createdIds.push(id);
    const found = await getBooking(id);
    expect(found!.booking.paxNames).toBe("Solo Sam");
    expect(found!.booking.tripStart).toBe("2027-02-02");
    expect(found!.booking.tripEnd).toBe("2027-02-12");
  });
});

describe("booking activity logging (Risky fix #47)", () => {
  const actor = { userId: 2, via: "desktop" as const };

  async function bookingRows(id: number) {
    return db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityType, "booking"), eq(activityLog.entityId, id)))
      .orderBy(asc(activityLog.id));
  }

  function reservationInput(r: {
    id: number;
    supplierName: string | null;
    confirmationNumber: string | null;
    productType: string | null;
    departDate: string | null;
    departTime: string | null;
    departCity: string | null;
    returnDate: string | null;
    returnTime: string | null;
    returnCity: string | null;
    propertyName: string | null;
    roomServiceText: string | null;
    flightDetails: string | null;
    remarks: string | null;
    publishedFare: number | null;
    sellingFare: number | null;
    taxAmount: number | null;
    commission: number | null;
  }) {
    return {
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
      publishedFare: r.publishedFare,
      sellingFare: r.sellingFare,
      taxAmount: r.taxAmount,
      commission: r.commission,
    };
  }

  it("logs create/update/delete with an actor; update is diff-only with keys, never values", async () => {
    const draft = buildBookingFromItinerary(fakeItinerary, null, [{ name: `Tester ${uniq()}` }]);
    draft.itineraryId = null;
    const id = await createBooking(draft, actor);
    createdIds.push(id);

    let rows = await bookingRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("create");
    expect(rows[0].userId).toBe(2);
    const createdDetails = JSON.parse(rows[0].details!);
    expect(createdDetails.via).toBe("desktop");
    expect(createdDetails.label).toBe(draft.clientName);

    // No-op update (same values sent back) writes no row.
    const found = await getBooking(id);
    await updateBooking(
      id,
      {
        clientName: found!.booking.clientName,
        reservations: found!.reservations.map(reservationInput),
      },
      actor
    );
    rows = await bookingRows(id);
    expect(rows).toHaveLength(1);

    // Real change: rename + a fare change. Keys only — the fare
    // value itself must never reach the log.
    await updateBooking(
      id,
      {
        clientName: "Logged Client",
        reservations: found!.reservations.map((r, i) => ({
          ...reservationInput(r),
          publishedFare: i === 0 ? 123.45 : r.publishedFare,
        })),
      },
      actor
    );
    rows = await bookingRows(id);
    expect(rows).toHaveLength(2);
    expect(rows[1].actionType).toBe("update");
    expect(JSON.parse(rows[1].details!).changes).toEqual(["clientName", "reservations"]);
    expect(rows[1].details).not.toContain("123");

    await deleteBooking(id, actor);
    createdIds.splice(createdIds.indexOf(id), 1);
    rows = await bookingRows(id);
    expect(rows).toHaveLength(3);
    expect(rows[2].actionType).toBe("delete");
    expect(JSON.parse(rows[2].details!).label).toBe("Logged Client");
    db.delete(activityLog)
      .where(and(eq(activityLog.entityType, "booking"), eq(activityLog.entityId, id)))
      .run();
  });

  it("writes no rows without an actor", async () => {
    const draft = buildBookingFromItinerary(fakeItinerary, null, [{ name: `Tester ${uniq()}` }]);
    draft.itineraryId = null;
    const id = await createBooking(draft);
    createdIds.push(id);
    await updateBooking(id, { clientName: "Quiet Client" });
    await deleteBooking(id);
    createdIds.splice(createdIds.indexOf(id), 1);
    expect(await bookingRows(id)).toHaveLength(0);
  });
});
