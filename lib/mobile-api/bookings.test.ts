// Mobile booking sheets tests (parity fix slice E, 2026-12-01).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).
// The point of the slice: the phone and the computer share ONE
// booking record — copied marks and edits made through either
// surface show on the other.

import { describe, it, expect, afterAll } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, bookings, bookingReservations } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  createBookingForMobile,
  deleteBookingForMobile,
  getBookingForMobile,
  listBookingsForMobile,
  parseBookingUpdate,
  parseCopiedToggle,
  parseCreateBooking,
  resetCopiedForMobile,
  setCopiedForMobile,
  updateBookingForMobile,
} from "./bookings";
import { getBooking, setFieldCopied } from "@/lib/bookings";
import { parseCopied } from "@/lib/bookings/fields";

const createdIds: number[] = [];

afterAll(async () => {
  for (const id of createdIds) {
    db.delete(bookingReservations).where(eq(bookingReservations.bookingId, id)).run();
    db.delete(bookings).where(eq(bookings.id, id)).run();
    db.delete(activityLog)
      .where(and(eq(activityLog.entityType, "booking"), eq(activityLog.entityId, id)))
      .run();
  }
});

function expectMobileError(fn: () => unknown, status: number, code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
    return;
  }
  throw new Error(`Expected MobileApiError ${status}, but nothing was thrown`);
}

async function expectMobileErrorAsync(fn: () => Promise<unknown>, status: number, code?: string) {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
    return;
  }
  throw new Error(`Expected MobileApiError ${status}, but nothing was thrown`);
}

describe("booking input parsing (phone)", () => {
  it("accepts a blank create and a from-itinerary create", () => {
    expect(parseCreateBooking({})).toEqual({});
    expect(parseCreateBooking({ fromItineraryId: 9 })).toEqual({ fromItineraryId: 9 });
    expect(parseCreateBooking(null)).toEqual({});
  });

  it("rejects a bad itinerary id", () => {
    expectMobileError(() => parseCreateBooking({ fromItineraryId: -1 }), 422, "validation_failed");
    expectMobileError(() => parseCreateBooking({ fromItineraryId: "9" }), 422, "validation_failed");
  });

  it("accepts a full editor update incl. agent-only pricing", () => {
    const input = parseBookingUpdate({
      bookedBy: "Myah",
      clientName: "Test Client",
      paxNames: "Test Client, Plus One",
      tripStart: "2027-03-20",
      tripEnd: "2027-04-03",
      reservations: [
        {
          id: null,
          supplierName: "Air Canada",
          confirmationNumber: "ABC123",
          productType: "Flight",
          departDate: "2027-03-20",
          publishedFare: 1200.5,
          sellingFare: 1150,
          taxAmount: 88.25,
          commission: 40,
        },
      ],
    });
    expect(input.clientName).toBe("Test Client");
    expect(input.reservations?.[0].commission).toBe(40);
  });

  it("never carries passport/DOB/citizenship/card fields through", () => {
    const input = parseBookingUpdate({
      clientName: "Test Client",
      passportNumber: "XX123456",
      dateOfBirth: "1990-01-01",
      citizenship: "Canadian",
      cardNumber: "4111111111111111",
      reservations: [{ supplierName: "Hotel", passport: "YY999" }],
    }) as Record<string, unknown>;
    expect(input).not.toHaveProperty("passportNumber");
    expect(input).not.toHaveProperty("dateOfBirth");
    expect(input).not.toHaveProperty("citizenship");
    expect(input).not.toHaveProperty("cardNumber");
    const res = (input.reservations as Array<Record<string, unknown>>)[0];
    expect(res).not.toHaveProperty("passport");
  });

  it("rejects oversized reservation lists and out-of-range money", () => {
    expectMobileError(
      () => parseBookingUpdate({ reservations: Array.from({ length: 51 }, () => ({})) }),
      422,
      "validation_failed"
    );
    expectMobileError(
      () => parseBookingUpdate({ reservations: [{ sellingFare: 2000000 }] }),
      422,
      "validation_failed"
    );
  });

  it("parses copied toggles and rejects malformed ones", () => {
    expect(parseCopiedToggle({ fieldKey: "client_name", copied: true })).toEqual({
      fieldKey: "client_name",
      copied: true,
    });
    expectMobileError(() => parseCopiedToggle({ copied: true }), 422, "validation_failed");
    expectMobileError(
      () => parseCopiedToggle({ fieldKey: "client_name", copied: "yes" }),
      422,
      "validation_failed"
    );
  });
});

describe("booking composites (phone) against the real DB", () => {
  it("creates a blank sheet defaulting booked_by to Myah", async () => {
    const result = await createBookingForMobile({});
    expect(result.status).toBe(201);
    const id = (result.payload as { id: number }).id;
    createdIds.push(id);

    const found = await getBookingForMobile(id);
    expect(found.booking.bookedBy).toBe("Myah");
    expect(found.booking.clientName).toBeNull();
    expect(found.booking.itineraryId).toBeNull();
    expect(found.reservations).toEqual([]);
    expect(parseCopied(found.booking.copiedFields)).toEqual([]);
  });

  it("updates with reservations + pricing, upserting by id", async () => {
    const created = await createBookingForMobile({});
    const id = (created.payload as { id: number }).id;
    createdIds.push(id);

    await updateBookingForMobile(id, {
      clientName: "Phone Test Client",
      tripStart: "2027-03-20",
      tripEnd: "2027-04-03",
      reservations: [
        {
          supplierName: "Air Canada",
          confirmationNumber: "AC-TEST",
          productType: "Flight",
          departDate: "2027-03-20",
          departCity: "Toronto",
          returnCity: "Tokyo",
          publishedFare: 1200.5,
          sellingFare: 1150,
          taxAmount: 88.25,
          commission: 40,
        },
      ],
    });

    let found = await getBookingForMobile(id);
    expect(found.booking.clientName).toBe("Phone Test Client");
    expect(found.reservations).toHaveLength(1);
    expect(found.reservations[0].supplierName).toBe("Air Canada");
    expect(found.reservations[0].publishedFare).toBe(1200.5);
    expect(found.reservations[0].commission).toBe(40);
    const resId = found.reservations[0].id;

    // Edit the same reservation by id (copied marks keyed on it survive).
    await setCopiedForMobile(id, { fieldKey: `res:${resId}:supplier_name`, copied: true });
    await updateBookingForMobile(id, {
      reservations: [
        { id: resId, supplierName: "Air Canada", confirmationNumber: "AC-TEST-2" },
      ],
    });
    found = await getBookingForMobile(id);
    expect(found.reservations).toHaveLength(1);
    expect(found.reservations[0].id).toBe(resId);
    expect(found.reservations[0].confirmationNumber).toBe("AC-TEST-2");
    expect(parseCopied(found.booking.copiedFields)).toContain(`res:${resId}:supplier_name`);
  });

  it("shares copied marks with the desktop surface (one record)", async () => {
    const created = await createBookingForMobile({});
    const id = (created.payload as { id: number }).id;
    createdIds.push(id);

    // Mark on the phone → visible through the desktop read path.
    await setCopiedForMobile(id, { fieldKey: "client_name", copied: true });
    const viaDesktop = await getBooking(id);
    expect(parseCopied(viaDesktop?.booking.copiedFields)).toContain("client_name");

    // Mark on the computer → visible through the phone read path.
    await setFieldCopied(id, "trip_start", true);
    const viaPhone = await getBookingForMobile(id);
    expect(parseCopied(viaPhone.booking.copiedFields)).toEqual(
      expect.arrayContaining(["client_name", "trip_start"])
    );

    // Reset on the phone clears both.
    await resetCopiedForMobile(id);
    const afterReset = await getBooking(id);
    expect(parseCopied(afterReset?.booking.copiedFields)).toEqual([]);
  });

  it("lists sheets with reservation and copied counts", async () => {
    const created = await createBookingForMobile({});
    const id = (created.payload as { id: number }).id;
    createdIds.push(id);
    await updateBookingForMobile(id, {
      clientName: "List Test",
      reservations: [{ supplierName: "Hotel Niwa" }],
    });
    await setCopiedForMobile(id, { fieldKey: "client_name", copied: true });

    const { bookings: rows } = await listBookingsForMobile();
    const row = rows.find((r) => r.id === id);
    expect(row?.clientName).toBe("List Test");
    expect(row?.reservationCount).toBe(1);
    expect(row?.copiedCount).toBe(1);
  });

  it("404s on missing sheets for read, update, copied and reset", async () => {
    await expectMobileErrorAsync(() => getBookingForMobile(999999), 404, "not_found");
    await expectMobileErrorAsync(
      () => updateBookingForMobile(999999, { clientName: "Nope" }),
      404,
      "not_found"
    );
    await expectMobileErrorAsync(
      () => setCopiedForMobile(999999, { fieldKey: "client_name", copied: true }),
      404,
      "not_found"
    );
    await expectMobileErrorAsync(() => resetCopiedForMobile(999999), 404, "not_found");
  });

  it("deletes a sheet and its reservations", async () => {
    const created = await createBookingForMobile({});
    const id = (created.payload as { id: number }).id;
    await updateBookingForMobile(id, {
      reservations: [{ supplierName: "Hotel Niwa" }],
    });
    await deleteBookingForMobile(id);
    await expectMobileErrorAsync(() => getBookingForMobile(id), 404, "not_found");
    const leftovers = db
      .select()
      .from(bookingReservations)
      .where(eq(bookingReservations.bookingId, id))
      .all();
    expect(leftovers).toEqual([]);
  });
});

describe("booking activity logging (phone, Risky fix #47)", () => {
  async function bookingRows(id: number) {
    return db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityType, "booking"), eq(activityLog.entityId, id)))
      .orderBy(asc(activityLog.id));
  }

  it("logs create/update/delete via phone when a user id is passed", async () => {
    const created = await createBookingForMobile({}, 2);
    const id = (created.payload as { id: number }).id;
    createdIds.push(id);

    let rows = await bookingRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("create");
    expect(JSON.parse(rows[0].details!).via).toBe("m");

    await updateBookingForMobile(id, { clientName: "Phone Logged Client" }, 2);
    rows = await bookingRows(id);
    expect(rows).toHaveLength(2);
    expect(JSON.parse(rows[1].details!).changes).toEqual(["clientName"]);

    await deleteBookingForMobile(id, 2);
    createdIds.splice(createdIds.indexOf(id), 1);
    rows = await bookingRows(id);
    expect(rows).toHaveLength(3);
    expect(rows[2].actionType).toBe("delete");
    expect(JSON.parse(rows[2].details!).label).toBe("Phone Logged Client");
    db.delete(activityLog)
      .where(and(eq(activityLog.entityType, "booking"), eq(activityLog.entityId, id)))
      .run();
  });

  it("writes no rows without a user id", async () => {
    const created = await createBookingForMobile({});
    const id = (created.payload as { id: number }).id;
    createdIds.push(id);
    await updateBookingForMobile(id, { clientName: "Quiet Phone Client" });
    await deleteBookingForMobile(id);
    createdIds.splice(createdIds.indexOf(id), 1);
    expect(await bookingRows(id)).toHaveLength(0);
  });
});
