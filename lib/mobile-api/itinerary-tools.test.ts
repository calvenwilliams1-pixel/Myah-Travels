import { describe, it, expect, afterAll } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activityLog,
  instructionSnippets,
  itineraries,
  itineraryBlocks,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraryStays,
  portalItems,
  portals,
} from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import {
  createDay,
  createItinerary,
  createSection,
  createSegment,
  createStay,
  getSegmentsForDay,
  updateItinerary,
} from "@/lib/itineraries";
import {
  listRemovedForItinerary,
  snapshotSegmentTombstoneTx,
  undoTombstoneComposite,
} from "./index";
import {
  bulkAddComposite,
  copySegmentComposite,
  createSnippetComposite,
  duplicateSegmentComposite,
  duplicateToPortalComposite,
  getTripChecksForMobile,
  listSnippetsForMobile,
  parseBulkAdd,
  parseCopySegment,
  parseCreateSnippet,
  parseDuplicateToPortal,
  useSnippetComposite,
} from "./itinerary-tools";

const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];
const createdSnippetTitles: string[] = [];

afterAll(async () => {
  for (const title of createdSnippetTitles) {
    await db.delete(instructionSnippets).where(eq(instructionSnippets.title, title));
  }
  for (const id of createdPortalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
  }
  for (const id of createdItineraryIds) {
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makeTrip() {
  const [portal] = await createPortal({
    name: `Tools test ${Date.now()}-${Math.random()}`,
  });
  createdPortalIds.push(portal.id);
  const [itinerary] = await createItinerary(portal.id, "Tools test trip");
  createdItineraryIds.push(itinerary.id);
  const [section] = await createSection(itinerary.id, {
    title: "Main",
    startDate: "2027-03-04",
    endDate: "2027-03-10",
  });
  const [day] = await createDay(section.id, { date: "2027-03-04", dayNumber: 1 });
  return { portal, itinerary, section, day };
}

describe("itinerary tools (slice D)", () => {
  it("bulk-adds segments with a leg, all-or-nothing", async () => {
    const { itinerary, day } = await makeTrip();
    const res = await bulkAddComposite(
      itinerary.id,
      parseBulkAdd({
        date: "2027-03-04",
        segments: [
          { type: "activity", startTime: "08:00", endTime: "10:00", title: "Museum", location: "Ueno" },
          {
            type: "travel",
            startTime: "12:00",
            endTime: "13:00",
            title: "AC0020 YYZ to NRT",
            leg: { travelMode: "flight", origin: "YYZ", destination: "NRT", identifier: "AC0020" },
          },
        ],
      })
    );
    expect(res.status).toBe(201);
    expect((res.payload as { count: number }).count).toBe(2);
    const segments = await getSegmentsForDay(day.id);
    expect(segments.map((s) => s.title)).toContain("Museum");
    const travel = segments.find((s) => s.type === "travel") as { legs?: unknown[] };
    expect(travel.legs).toHaveLength(1);
  });

  it("bulk add creates the day when it doesn't exist yet", async () => {
    const { itinerary, section } = await makeTrip();
    const res = await bulkAddComposite(
      itinerary.id,
      parseBulkAdd({
        date: "2027-03-06",
        segments: [{ type: "meal", title: "Dinner" }],
      })
    );
    expect(res.status).toBe(201);
    const days = await db
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.sectionId, section.id));
    expect(days.map((d) => d.date)).toContain("2027-03-06");
  });

  it("duplicates a segment on the same day", async () => {
    const { itinerary, day } = await makeTrip();
    const [seg] = await createSegment(day.id, {
      type: "activity",
      title: "Shrine visit",
      startTime: "09:00",
    });
    const res = await duplicateSegmentComposite(itinerary.id, seg.id);
    expect(res.status).toBe(201);
    const copy = (res.payload as { segment: { id: number; title: string } }).segment;
    expect(copy.id).not.toBe(seg.id);
    expect(copy.title).toBe("Shrine visit");
    const segments = await getSegmentsForDay(day.id);
    expect(segments).toHaveLength(2);
  });

  it("copies a segment from another trip into a day", async () => {
    const source = await makeTrip();
    const target = await makeTrip();
    const [seg] = await createSegment(source.day.id, {
      type: "meal",
      title: "Ramen lunch",
      startTime: "12:30",
    });
    const res = await copySegmentComposite(
      target.itinerary.id,
      parseCopySegment({ sourceSegmentId: seg.id, date: "2027-03-04" })
    );
    expect(res.status).toBe(201);
    const copy = (res.payload as { segment: { id: number } }).segment;
    expect(copy.id).not.toBe(seg.id);
    const targetSegments = await getSegmentsForDay(target.day.id);
    expect(targetSegments.map((s) => s.title)).toEqual(["Ramen lunch"]);
    // Source untouched.
    expect(await getSegmentsForDay(source.day.id)).toHaveLength(1);
  });

  it("trip checks flag a night with no stay (advisory data only)", async () => {
    const { itinerary, section } = await makeTrip();
    await createDay(section.id, { date: "2027-03-05", dayNumber: 2 });
    await createDay(section.id, { date: "2027-03-06", dayNumber: 3 });
    await createStay(section.id, {
      hotelName: "Hotel A",
      checkInDate: "2027-03-04",
      checkOutDate: "2027-03-05",
    });
    const checks = await getTripChecksForMobile(itinerary.id);
    expect(checks.totalNights).toBe(2);
    expect(checks.accountedNights).toBe(1);
    expect(checks.warnings.some((w) => w.includes("no stay"))).toBe(true);
  });

  it("use-as-template copies structure without dates or references", async () => {
    const source = await makeTrip();
    await createSegment(source.day.id, {
      type: "activity",
      title: "Castle tour",
      confirmation: "SECRET1",
    });
    // A second day in the same section: regression guard for the
    // UNIQUE(section_id, date) break (migration 0038) that made
    // multi-day template copies fail.
    await createDay(source.section.id, { date: "2027-03-05", dayNumber: 2 });
    const [targetPortal] = await createPortal({
      name: `Template target ${Date.now()}-${Math.random()}`,
    });
    createdPortalIds.push(targetPortal.id);

    const res = await duplicateToPortalComposite(
      source.itinerary.id,
      parseDuplicateToPortal({ portalId: targetPortal.id, title: "Copied trip" })
    );
    expect(res.status).toBe(201);
    const newId = (res.payload as { itinerary: { id: number } }).itinerary.id;
    createdItineraryIds.push(newId);

    const sections = await db
      .select()
      .from(itinerarySections)
      .where(eq(itinerarySections.itineraryId, newId));
    expect(sections).toHaveLength(1);
    expect(sections[0].startDate).toBeNull();
    const days = await db
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.sectionId, sections[0].id));
    expect(days).toHaveLength(2);
    // Placeholder dates: distinct, ordered, not the source dates.
    expect(new Set(days.map((d) => d.date)).size).toBe(2);
    expect(days.every((d) => !d.date.startsWith("2027"))).toBe(true);
    const segments = await db
      .select()
      .from(itinerarySegments)
      .where(inArray(itinerarySegments.dayId, days.map((d) => d.id)));
    expect(segments.map((s) => s.title)).toEqual(["Castle tour"]);
    expect(segments[0].confirmation).toBeNull();
  });


  it("use-as-template preserves cruise/resort stays, flight fields, blocks, timezone and day order", async () => {
    const source = await makeTrip();
    await updateItinerary(source.itinerary.id, { timezone: "America/Toronto" });
    await createStay(source.section.id, {
      hotelName: "Wonder of the Seas",
      checkInDate: "2027-03-04",
      checkOutDate: "2027-03-11",
      kind: "cruise",
      cruiseLine: "Royal Caribbean",
      cabin: "Balcony 8123",
      deck: "Deck 8",
      embarkPort: "Miami",
      disembarkPort: "Miami",
      portsList: "Nassau\nCozumel",
    });
    await createStay(source.section.id, {
      hotelName: "Sandals Grande",
      checkInDate: "2027-03-11",
      checkOutDate: "2027-03-14",
      kind: "resort",
      resortBrand: "Sandals",
      mealPlan: "All-inclusive",
      transfersIncluded: true,
      transfersNote: "Airport shuttle included",
    });
    const [flight] = await createSegment(source.day.id, {
      type: "travel",
      title: "AC0020 YYZ to NRT",
      confirmation: "SECRET2",
      airline: "Air Canada",
      flightNumber: "AC0020",
      departureAirport: "YYZ",
      arrivalAirport: "NRT",
      departureDatetime: "2027-03-04T13:00",
      arrivalDatetime: "2027-03-05T16:30",
    });
    // Manually-ordered day + manual segment position (structure, must carry).
    await db
      .update(itineraryDays)
      .set({ orderMode: "manual", position: 5 })
      .where(eq(itineraryDays.id, source.day.id));
    await db
      .update(itinerarySegments)
      .set({ manualPosition: 3 })
      .where(eq(itinerarySegments.id, flight.id));
    // One day-anchored block, one section-anchored block.
    await db.insert(itineraryBlocks).values([
      {
        itineraryId: source.itinerary.id,
        dayId: source.day.id,
        blockType: "image",
        slot: "before-day",
        position: 1,
        imageUrl: "itinerary-photos/abc123.webp",
        imageAlt: "Harbour at dawn",
        size: "full",
      },
      {
        itineraryId: source.itinerary.id,
        sectionId: source.section.id,
        blockType: "callout",
        slot: "after-morning",
        position: 2,
        textContent: "Pack reef-safe sunscreen",
        variant: "tip",
        size: "medium",
      },
    ]);
    const [targetPortal] = await createPortal({
      name: `Template target ${Date.now()}-${Math.random()}`,
    });
    createdPortalIds.push(targetPortal.id);

    const res = await duplicateToPortalComposite(
      source.itinerary.id,
      parseDuplicateToPortal({ portalId: targetPortal.id, title: "Cruise copy" })
    );
    expect(res.status).toBe(201);
    const newId = (res.payload as { itinerary: { id: number } }).itinerary.id;
    createdItineraryIds.push(newId);

    const [copy] = await db
      .select()
      .from(itineraries)
      .where(eq(itineraries.id, newId));
    expect(copy.timezone).toBe("America/Toronto");

    const sections = await db
      .select()
      .from(itinerarySections)
      .where(eq(itinerarySections.itineraryId, newId));
    expect(sections).toHaveLength(1);
    expect(sections[0].startDate).toBeNull();

    const stays = await db
      .select()
      .from(itineraryStays)
      .where(eq(itineraryStays.sectionId, sections[0].id));
    expect(stays).toHaveLength(2);
    const cruise = stays.find((s) => s.kind === "cruise");
    expect(cruise?.cruiseLine).toBe("Royal Caribbean");
    expect(cruise?.cabin).toBe("Balcony 8123");
    expect(cruise?.deck).toBe("Deck 8");
    expect(cruise?.embarkPort).toBe("Miami");
    expect(cruise?.disembarkPort).toBe("Miami");
    expect(cruise?.portsList).toBe("Nassau\nCozumel");
    expect(cruise?.checkInDate).toBe("");
    const resort = stays.find((s) => s.kind === "resort");
    expect(resort?.resortBrand).toBe("Sandals");
    expect(resort?.mealPlan).toBe("All-inclusive");
    expect(resort?.transfersIncluded).toBe(true);
    expect(resort?.transfersNote).toBe("Airport shuttle included");

    const days = await db
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.sectionId, sections[0].id));
    expect(days).toHaveLength(1);
    expect(days[0].date.startsWith("2000-")).toBe(true);
    expect(days[0].orderMode).toBe("manual");
    expect(days[0].position).toBe(5);

    const segments = await db
      .select()
      .from(itinerarySegments)
      .where(eq(itinerarySegments.dayId, days[0].id));
    expect(segments).toHaveLength(1);
    expect(segments[0].airline).toBe("Air Canada");
    expect(segments[0].flightNumber).toBe("AC0020");
    expect(segments[0].departureAirport).toBe("YYZ");
    expect(segments[0].arrivalAirport).toBe("NRT");
    expect(segments[0].departureDatetime).toBe("2027-03-04T13:00");
    expect(segments[0].arrivalDatetime).toBe("2027-03-05T16:30");
    expect(segments[0].manualPosition).toBe(3);
    expect(segments[0].confirmation).toBeNull();

    const blocks = await db
      .select()
      .from(itineraryBlocks)
      .where(eq(itineraryBlocks.itineraryId, newId));
    expect(blocks).toHaveLength(2);
    const dayBlock = blocks.find((b) => b.dayId != null);
    expect(dayBlock?.dayId).toBe(days[0].id);
    expect(dayBlock?.blockType).toBe("image");
    expect(dayBlock?.imageUrl).toBe("itinerary-photos/abc123.webp");
    expect(dayBlock?.imageAlt).toBe("Harbour at dawn");
    expect(dayBlock?.size).toBe("full");
    const sectionBlock = blocks.find((b) => b.sectionId != null);
    expect(sectionBlock?.sectionId).toBe(sections[0].id);
    expect(sectionBlock?.textContent).toBe("Pack reef-safe sunscreen");
    expect(sectionBlock?.variant).toBe("tip");

    // Auto-attach (slice D): a template copy made from the phone
    // lands on the target portal's wall — full + glance + today.
    const wallRows = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.itineraryId, newId));
    expect(wallRows.map((r) => r.sourceType).sort()).toEqual([
      "itinerary",
      "itinerary_glance",
      "itinerary_today",
    ]);
    expect(wallRows.every((r) => r.portalId === targetPortal.id)).toBe(true);
    expect(wallRows.every((r) => r.isVisible !== false)).toBe(true);
  });

  it("desktop tombstone snapshot restores the segment with its id", async () => {
    const { itinerary, day } = await makeTrip();
    const [seg] = await createSegment(day.id, {
      type: "activity",
      title: "Restore me",
      startTime: "10:00",
    });
    // Same transaction shape as the desktop DELETE route.
    const tombstoneId = db.transaction((tx) => {
      const tid = snapshotSegmentTombstoneTx(tx, itinerary.id, seg);
      tx.delete(itinerarySegments).where(eq(itinerarySegments.id, seg.id)).run();
      return tid;
    });
    expect(await getSegmentsForDay(day.id)).toHaveLength(0);
    const removed = await listRemovedForItinerary(itinerary.id);
    expect(removed.map((r) => r.tombstoneId)).toContain(tombstoneId);

    const restored = db.transaction((tx) => undoTombstoneComposite(tx, tombstoneId));
    expect(restored.status).toBe(200);
    const segments = await getSegmentsForDay(day.id);
    expect(segments.map((s) => s.id)).toEqual([seg.id]);
  });

  it("snippets create, list and bump use count", async () => {
    const title = `Lobby meet ${Date.now()}-${Math.random()}`;
    createdSnippetTitles.push(title);
    const res = await createSnippetComposite(
      parseCreateSnippet({ title, content: "Meet in the lobby 15 min early." })
    );
    expect(res.status).toBe(201);
    const snippet = (res.payload as { snippet: { id: number; useCount: number } }).snippet;
    await useSnippetComposite(snippet.id);
    const listed = await listSnippetsForMobile();
    const found = listed.find((s) => s.id === snippet.id);
    expect(found?.useCount).toBe(snippet.useCount + 1);
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): composites forward the actor.
// ---------------------------------------------------------------------

describe("tools activity logging (Risky fix #47)", () => {
  it("bulkAddComposite with an actor logs one batch row on the day", async () => {
    const { itinerary, day } = await makeTrip();
    const res = await bulkAddComposite(
      itinerary.id,
      parseBulkAdd({
        date: "2027-03-04",
        segments: [
          { type: "activity", startTime: "08:00", endTime: "10:00", title: "Logged Museum" },
        ],
      }),
      { userId: 2, via: "m" }
    );
    expect(res.status).toBe(201);
    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_day"),
          eq(activityLog.entityId, day.id)
        )
      );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].details ?? "{}").label).toContain("added 1");
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_day"),
          eq(activityLog.entityId, day.id)
        )
      );
  });
});
