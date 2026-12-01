import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { itineraries, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary, createSection, getStaysForSection } from "@/lib/itineraries";
import { undoTombstoneComposite, withIdempotency } from "./index";
import {
  createStayComposite,
  deleteStayComposite,
  getMobileCatalogs,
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
