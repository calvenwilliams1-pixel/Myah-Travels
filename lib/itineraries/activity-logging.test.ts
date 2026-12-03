// Activity logging for itinerary writes (Risky fix #47): every
// lib/itineraries mutation takes an optional actor; with one it
// writes a diff-only activity row (field names, never values),
// without one it writes nothing (internal composition stays
// silent, so helpers log once at the outer edge).

import { describe, it, expect, afterAll } from "vitest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, itineraries, itinerarySegments, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import type { ActivityActor } from "@/lib/logging";
import {
  createDay,
  createItinerary,
  createSection,
  createSegment,
  createSegmentsBulk,
  createStay,
  deleteDay,
  deleteSection,
  deleteSegment,
  deleteStay,
  duplicateSegment,
  reorderSections,
  updateDay,
  updateItinerary,
  updateSection,
  updateSegment,
  updateStay,
} from "./index";

const actor: ActivityActor = { userId: 2, via: "desktop" };

const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];
const loggedEntities: Array<[string, number]> = [];

afterAll(async () => {
  for (const [entityType, entityId] of loggedEntities) {
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, entityType),
          eq(activityLog.entityId, entityId)
        )
      );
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
    name: `Activity test ${Date.now()}-${Math.random()}`,
  });
  createdPortalIds.push(portal.id);
  const [itinerary] = await createItinerary(portal.id, "Activity test trip");
  createdItineraryIds.push(itinerary.id);
  loggedEntities.push(["itinerary", itinerary.id]);
  return { portal, itinerary };
}

async function rowsFor(entityType: string, entityId: number) {
  return db
    .select()
    .from(activityLog)
    .where(
      and(
        eq(activityLog.entityType, entityType),
        eq(activityLog.entityId, entityId)
      )
    )
    .orderBy(asc(activityLog.id));
}

function detailsOf(row: { details: string | null }) {
  return JSON.parse(row.details ?? "{}") as {
    via?: string;
    label?: string;
    changes?: string[];
  };
}

describe("itinerary activity logging (Risky fix #47)", () => {
  it("logs section create/update/delete, diff-only", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(
      itinerary.id,
      { title: "Japan", startDate: "2027-03-04", endDate: "2027-03-08" },
      actor
    );
    loggedEntities.push(["itinerary_section", section.id]);

    let rows = await rowsFor("itinerary_section", section.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("create");
    expect(rows[0].userId).toBe(2);
    expect(detailsOf(rows[0])).toMatchObject({ via: "desktop", label: "Japan" });

    await updateSection(section.id, { title: "Japan leg" }, actor);
    rows = await rowsFor("itinerary_section", section.id);
    expect(rows).toHaveLength(2);
    expect(rows[1].actionType).toBe("update");
    expect(detailsOf(rows[1]).changes).toEqual(["title"]);

    // Same value again: no row (autosave noise stays out).
    await updateSection(section.id, { title: "Japan leg" }, actor);
    rows = await rowsFor("itinerary_section", section.id);
    expect(rows).toHaveLength(2);

    await deleteSection(section.id, actor);
    rows = await rowsFor("itinerary_section", section.id);
    expect(rows).toHaveLength(3);
    expect(rows[2].actionType).toBe("delete");
    expect(detailsOf(rows[2]).label).toBe("Japan leg");
  });

  it("writes nothing without an actor", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, { title: "Silent" });
    loggedEntities.push(["itinerary_section", section.id]);
    expect(await rowsFor("itinerary_section", section.id)).toHaveLength(0);
    expect(await rowsFor("itinerary", itinerary.id)).toHaveLength(0);
  });

  it("logs day and segment writes; update values never reach the log", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, { title: "Main" });
    loggedEntities.push(["itinerary_section", section.id]);
    const [day] = await createDay(
      section.id,
      { date: "2027-03-04", dayNumber: 1 },
      actor
    );
    loggedEntities.push(["itinerary_day", day.id]);
    let dayRows = await rowsFor("itinerary_day", day.id);
    expect(dayRows).toHaveLength(1);
    expect(detailsOf(dayRows[0]).label).toBe("2027-03-04");

    await updateDay(day.id, { title: "Arrival" }, actor);
    dayRows = await rowsFor("itinerary_day", day.id);
    expect(dayRows).toHaveLength(2);
    expect(detailsOf(dayRows[1]).changes).toEqual(["title"]);

    const [segment] = await createSegment(
      day.id,
      { type: "activity", title: "Museum", startTime: "10:00" },
      actor
    );
    loggedEntities.push(["itinerary_segment", segment.id]);
    let segRows = await rowsFor("itinerary_segment", segment.id);
    expect(segRows).toHaveLength(1);
    expect(detailsOf(segRows[0]).label).toBe("Museum");

    await updateSegment(
      segment.id,
      { confirmation: "SECRET-CODE-123" },
      actor
    );
    segRows = await rowsFor("itinerary_segment", segment.id);
    expect(segRows).toHaveLength(2);
    expect(detailsOf(segRows[1]).changes).toEqual(["confirmation"]);
    expect(segRows[1].details).not.toContain("SECRET-CODE-123");

    await deleteSegment(segment.id, actor);
    segRows = await rowsFor("itinerary_segment", segment.id);
    expect(segRows).toHaveLength(3);
    expect(segRows[2].actionType).toBe("delete");

    await deleteDay(day.id, actor);
    dayRows = await rowsFor("itinerary_day", day.id);
    expect(dayRows[dayRows.length - 1].actionType).toBe("delete");
  });

  it("logs stay writes", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, { title: "Main" });
    loggedEntities.push(["itinerary_section", section.id]);
    const [stay] = await createStay(
      section.id,
      {
        hotelName: "Hotel Test",
        checkInDate: "2027-03-04",
        checkOutDate: "2027-03-08",
      },
      actor
    );
    loggedEntities.push(["itinerary_stay", stay.id]);
    let rows = await rowsFor("itinerary_stay", stay.id);
    expect(rows).toHaveLength(1);
    expect(detailsOf(rows[0]).label).toBe("Hotel Test");

    await updateStay(stay.id, { hotelName: "Hotel Test 2" }, actor);
    rows = await rowsFor("itinerary_stay", stay.id);
    expect(rows).toHaveLength(2);
    expect(detailsOf(rows[1]).changes).toEqual(["hotelName"]);

    await deleteStay(stay.id, actor);
    rows = await rowsFor("itinerary_stay", stay.id);
    expect(rows).toHaveLength(3);
    expect(rows[2].actionType).toBe("delete");
  });

  it("logs itinerary title edits, not no-op saves", async () => {
    const { itinerary } = await makeTrip();
    await updateItinerary(itinerary.id, { title: "Renamed trip" }, actor);
    let rows = await rowsFor("itinerary", itinerary.id);
    expect(rows).toHaveLength(1);
    expect(detailsOf(rows[0]).changes).toEqual(["title"]);

    await updateItinerary(itinerary.id, { title: "Renamed trip" }, actor);
    rows = await rowsFor("itinerary", itinerary.id);
    expect(rows).toHaveLength(1);
  });

  it("duplicateSegment logs exactly one create row", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, { title: "Main" });
    loggedEntities.push(["itinerary_section", section.id]);
    const [day] = await createDay(section.id, {
      date: "2027-03-04",
      dayNumber: 1,
    });
    loggedEntities.push(["itinerary_day", day.id]);
    const [segment] = await createSegment(
      day.id,
      { type: "meal", title: "Lunch" },
      actor
    );
    loggedEntities.push(["itinerary_segment", segment.id]);

    await duplicateSegment(segment.id, actor);

    const daySegments = await db
      .select({ id: itinerarySegments.id })
      .from(itinerarySegments)
      .where(eq(itinerarySegments.dayId, day.id));
    expect(daySegments).toHaveLength(2);
    for (const s of daySegments) {
      loggedEntities.push(["itinerary_segment", s.id]);
    }
    const createRows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_segment"),
          eq(activityLog.actionType, "create"),
          inArray(
            activityLog.entityId,
            daySegments.map((s) => s.id)
          )
        )
      );
    // One for the original create, one for the duplicate — the
    // helper's internal insert does not double-log.
    expect(createRows).toHaveLength(2);
  });

  it("reorderSections logs only when the order actually changes", async () => {
    const { itinerary } = await makeTrip();
    const [a] = await createSection(itinerary.id, { title: "A" });
    const [b] = await createSection(itinerary.id, { title: "B" });
    loggedEntities.push(["itinerary_section", a.id], ["itinerary_section", b.id]);

    await reorderSections(itinerary.id, [b.id, a.id], actor);
    let rows = await rowsFor("itinerary", itinerary.id);
    expect(rows).toHaveLength(1);
    expect(detailsOf(rows[0]).label).toBe("section order");

    await reorderSections(itinerary.id, [b.id, a.id], actor);
    rows = await rowsFor("itinerary", itinerary.id);
    expect(rows).toHaveLength(1);
  });

  it("createSegmentsBulk logs one row for the batch", async () => {
    const { itinerary } = await makeTrip();
    const [section] = await createSection(itinerary.id, { title: "Main" });
    loggedEntities.push(["itinerary_section", section.id]);
    const [day] = await createDay(section.id, {
      date: "2027-03-04",
      dayNumber: 1,
    });
    loggedEntities.push(["itinerary_day", day.id]);

    const ids = await createSegmentsBulk(
      day.id,
      [
        { type: "activity", title: "One" },
        { type: "meal", title: "Two" },
      ],
      actor
    );
    expect(ids).toHaveLength(2);
    for (const id of ids) loggedEntities.push(["itinerary_segment", id]);

    const rows = await rowsFor("itinerary_day", day.id);
    expect(rows).toHaveLength(1);
    expect(detailsOf(rows[0]).label).toContain("added 2");
  });
});
