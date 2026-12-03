import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, itineraries, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary, createSection, getStaysForSection } from "@/lib/itineraries";
import { undoTombstoneComposite, withIdempotency } from "./index";
import {
  createStayComposite,
  deleteStayComposite,
  getMobileCatalogs,
  parsePatchStay,
  parseStay,
  updateStayComposite,
} from "./stays";

const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];

afterAll(async () => {
  for (const id of createdItineraryIds) {
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makeTrip() {
  const [portal] = await createPortal({
    name: `Stays test ${Date.now()}-${Math.random()}`,
  });
  createdPortalIds.push(portal.id);
  const [itinerary] = await createItinerary(portal.id, "Test trip");
  createdItineraryIds.push(itinerary.id);
  const [section] = await createSection(itinerary.id, {
    title: "Main",
    startDate: "2027-03-04",
    endDate: "2027-03-10",
  });
  return { portal, itinerary, section };
}

describe("stays composites", () => {
  it("creates, edits, deletes with tombstone, and undoes a stay", async () => {
    const { itinerary, section } = await makeTrip();
    const res = await createStayComposite(
      itinerary.id,
      parseStay({
        kind: "hotel",
        hotelName: "Hotel Test",
        checkInDate: "2027-03-05",
        checkOutDate: "2027-03-08",
      })
    );
    expect(res.status).toBe(201);
    const stay = (res.payload as { stay: { id: number; sectionId: number } }).stay;
    expect(stay.sectionId).toBe(section.id);

    const edited = await updateStayComposite(itinerary.id, stay.id, {
      mealPlan: "Breakfast included",
    });
    expect((edited.payload as { stay: { mealPlan: string } }).stay.mealPlan).toBe(
      "Breakfast included"
    );

    const del = await deleteStayComposite(itinerary.id, stay.id);
    const tombstoneId = (del.payload as { tombstoneId: number }).tombstoneId;
    expect(await getStaysForSection(section.id)).toHaveLength(0);

    const undo = withIdempotency({
      key: randomUUID(),
      endpoint: `POST /api/m/undo/${tombstoneId}`,
      userId: 1,
      body: {},
      execute: (tx) => undoTombstoneComposite(tx, tombstoneId),
    });
    expect((undo.payload as { restored: boolean }).restored).toBe(true);
    const stays = await getStaysForSection(section.id);
    expect(stays).toHaveLength(1);
    expect(stays[0].id).toBe(stay.id);
  });

  it("stores resort transfers, toggles them off, and clears on kind switch", async () => {
    const { itinerary } = await makeTrip();
    const res = await createStayComposite(
      itinerary.id,
      parseStay({
        kind: "resort",
        hotelName: "Resort Test",
        checkInDate: "2027-03-05",
        checkOutDate: "2027-03-08",
        mealPlan: "All-inclusive",
        transfersIncluded: true,
        transfersNote: "Shared shuttle",
      })
    );
    expect(res.status).toBe(201);
    const stay = (res.payload as { stay: { id: number; transfersIncluded: boolean | null; transfersNote: string | null } }).stay;
    expect(stay.transfersIncluded).toBe(true);
    expect(stay.transfersNote).toBe("Shared shuttle");

    const off = await updateStayComposite(itinerary.id, stay.id, {
      transfersIncluded: false,
      transfersNote: null,
    });
    const offStay = (off.payload as { stay: { transfersIncluded: boolean | null; transfersNote: string | null } }).stay;
    expect(offStay.transfersIncluded).toBe(false);
    expect(offStay.transfersNote).toBeNull();

    // Switching away from resort clears the fields (sheet sends null).
    await updateStayComposite(itinerary.id, stay.id, { transfersIncluded: true, transfersNote: "Van" });
    const switched = await updateStayComposite(itinerary.id, stay.id, {
      kind: "hotel",
      transfersIncluded: null,
      transfersNote: null,
    });
    const switchedStay = (switched.payload as { stay: { kind: string; transfersIncluded: boolean | null } }).stay;
    expect(switchedStay.kind).toBe("hotel");
    expect(switchedStay.transfersIncluded).toBeNull();
  });

  it("rejects check-out before check-in", () => {
    expect(() =>
      parseStay({
        hotelName: "X",
        checkInDate: "2027-03-08",
        checkOutDate: "2027-03-05",
      })
    ).toThrow();
  });

  it("serves catalogs with recents", async () => {
    const catalogs = await getMobileCatalogs();
    expect(Array.isArray(catalogs.cruiseLines)).toBe(true);
    expect(Array.isArray(catalogs.resortBrands)).toBe(true);
    expect(catalogs.recentStays).toContain("Hotel Test");
  });
});


describe("stay stale-edit guard (pass2 R1 remainder)", () => {
  async function revisionOf(itineraryId: number) {
    const row = await db
      .select({ revision: itineraries.revision })
      .from(itineraries)
      .where(eq(itineraries.id, itineraryId))
      .get();
    return row?.revision ?? 1;
  }

  async function makeStay() {
    const { itinerary, section } = await makeTrip();
    const created = await createStayComposite(
      itinerary.id,
      parseStay({
        kind: "hotel",
        hotelName: "Guard Hotel",
        checkInDate: "2027-03-05",
        checkOutDate: "2027-03-08",
      })
    );
    const stay = (created.payload as { stay: { id: number } }).stay;
    return { itinerary, section, stay, created };
  }

  it("create returns the new itineraryRevision", async () => {
    const { itinerary, created } = await makeStay();
    const rev = (created.payload as { itineraryRevision: number }).itineraryRevision;
    expect(rev).toBe(await revisionOf(itinerary.id));
  });

  it("rejects a stale expectedRevision with 409 and writes nothing", async () => {
    const { itinerary, section, stay } = await makeStay();
    const loaded = await revisionOf(itinerary.id);
    // A newer edit lands first and moves the revision.
    await updateStayComposite(itinerary.id, stay.id, { hotelName: "Newer Name" });
    const before = await revisionOf(itinerary.id);
    expect(before).toBeGreaterThan(loaded);

    await expect(
      updateStayComposite(
        itinerary.id,
        stay.id,
        parsePatchStay({ hotelName: "Stale Name", expectedRevision: loaded })
      )
    ).rejects.toMatchObject({ status: 409, code: "stale_edit" });

    const stays = await getStaysForSection(section.id);
    expect(stays[0].hotelName).toBe("Newer Name");
    expect(await revisionOf(itinerary.id)).toBe(before);
  });

  it("accepts the current revision and returns the new one", async () => {
    const { itinerary, stay } = await makeStay();
    const loaded = await revisionOf(itinerary.id);
    const res = await updateStayComposite(
      itinerary.id,
      stay.id,
      parsePatchStay({ mealPlan: "Half board", expectedRevision: loaded })
    );
    expect(res.status).toBe(200);
    const payload = res.payload as {
      stay: { mealPlan: string };
      itineraryRevision: number;
    };
    expect(payload.stay.mealPlan).toBe("Half board");
    expect(payload.itineraryRevision).toBe(await revisionOf(itinerary.id));
    expect(payload.itineraryRevision).toBeGreaterThan(loaded);
  });

  it("absent expectedRevision keeps the old behaviour", async () => {
    const { itinerary, stay } = await makeStay();
    const res = await updateStayComposite(itinerary.id, stay.id, {
      hotelName: "No Guard Name",
    });
    expect(res.status).toBe(200);
    expect(
      (res.payload as { stay: { hotelName: string } }).stay.hotelName
    ).toBe("No Guard Name");
  });

  it("an expectedRevision-only patch is a 200 no-op", async () => {
    const { itinerary, stay } = await makeStay();
    const loaded = await revisionOf(itinerary.id);
    const res = await updateStayComposite(
      itinerary.id,
      stay.id,
      parsePatchStay({ expectedRevision: loaded })
    );
    expect(res.status).toBe(200);
    expect(
      (res.payload as { stay: { hotelName: string } }).stay.hotelName
    ).toBe("Guard Hotel");
    expect(await revisionOf(itinerary.id)).toBe(loaded);
  });

  it("create schema stays strict: expectedRevision is not a create field", () => {
    expect(() =>
      parseStay({
        hotelName: "X",
        checkInDate: "2027-03-05",
        checkOutDate: "2027-03-08",
        expectedRevision: 1,
      })
    ).toThrow();
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): composites forward the actor.
// ---------------------------------------------------------------------

describe("stay activity logging (Risky fix #47)", () => {
  it("createStayComposite with an actor writes a via-m row", async () => {
    const { itinerary } = await makeTrip();
    const res = await createStayComposite(
      itinerary.id,
      parseStay({
        kind: "hotel",
        hotelName: "Logged Hotel",
        checkInDate: "2027-03-05",
        checkOutDate: "2027-03-08",
      }),
      { userId: 2, via: "m" }
    );
    const stay = (res.payload as { stay: { id: number } }).stay;
    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_stay"),
          eq(activityLog.entityId, stay.id)
        )
      );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({
      via: "m",
      label: "Logged Hotel",
    });
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_stay"),
          eq(activityLog.entityId, stay.id)
        )
      );
  });
});
