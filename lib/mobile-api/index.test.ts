import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { and, asc, eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activityLog,
  idempotencyKeys,
  itineraries,
  itineraryDays,
  itinerarySegments,
  portals,
} from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary, createSection } from "@/lib/itineraries";
import {
  MobileApiError,
  createSegmentComposite,
  deleteSegmentComposite,
  getItineraryForMobile,
  hashBody,
  parseCreateSegment,
  withIdempotency,
} from "./index";

const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];

afterAll(async () => {
  for (const id of createdItineraryIds) {
    await db
      .delete(idempotencyKeys)
      .where(like(idempotencyKeys.endpoint, `%/itineraries/${id}/%`));
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makeTrip() {
  const [portal] = await createPortal({ name: `Mobile API test ${Date.now()}-${Math.random()}` });
  createdPortalIds.push(portal.id);
  const itinRows = await createItinerary(portal.id, "Test trip");
  const itinerary = itinRows[0];
  createdItineraryIds.push(itinerary.id);
  await createSection(itinerary.id, {
    title: "Main",
    startDate: "2027-03-04",
    endDate: "2027-03-10",
  });
  return { portal, itinerary };
}

function createViaApi(itineraryId: number, body: unknown, key = randomUUID()) {
  const input = parseCreateSegment(body);
  return withIdempotency({
    key,
    endpoint: `POST /api/m/itineraries/${itineraryId}/segments`,
    userId: 1,
    body: input,
    execute: (tx) => createSegmentComposite(tx, itineraryId, input),
  });
}

describe("parseCreateSegment", () => {
  it("accepts a valid meal and normalizes empties to null", () => {
    const v = parseCreateSegment({
      date: "2027-03-05",
      type: "meal",
      title: "  Dinner  ",
      startTime: "19:00",
      location: " ",
    });
    expect(v.title).toBe("Dinner");
    expect(v.location).toBeNull();
    expect(v.endTime).toBeNull();
  });

  it("defaults the free_day title and rejects free_day times", () => {
    expect(parseCreateSegment({ date: "2027-03-05", type: "free_day" }).title).toBe("Free day");
    expect(() =>
      parseCreateSegment({ date: "2027-03-05", type: "free_day", startTime: "09:00" })
    ).toThrow(MobileApiError);
  });

  it("rejects end <= start, missing title, unknown keys, fake dates", () => {
    const bad: unknown[] = [
      { date: "2027-03-05", type: "meal", title: "X", startTime: "19:00", endTime: "18:00" },
      { date: "2027-03-05", type: "meal" },
      { date: "2027-03-05", type: "meal", title: "X", bogus: 1 },
      { date: "2027-02-30", type: "meal", title: "X" },
      { date: "2027-03-05", type: "meal", title: "X", endTime: "20:00" },
    ];
    for (const b of bad) {
      expect(() => parseCreateSegment(b)).toThrow(MobileApiError);
    }
  });
});

describe("hashBody", () => {
  it("is key-order independent and treats blank as null", () => {
    expect(hashBody({ a: 1, b: " x " })).toBe(hashBody({ b: "x", a: 1 }));
    expect(hashBody({ a: "" })).toBe(hashBody({ a: null }));
  });
});

describe("createSegmentComposite via withIdempotency", () => {
  it("creates the day and segment, bumps revision, replays on retry", async () => {
    const { itinerary } = await makeTrip();
    const key = randomUUID();
    const body = { date: "2027-03-05", type: "meal", title: "Dinner", startTime: "19:00" };

    const first = createViaApi(itinerary.id, body, key);
    expect(first.status).toBe(201);
    expect(first.replayed).toBe(false);
    const payload = first.payload as any;
    expect(payload.day.created).toBe(true);
    expect(payload.segment.title).toBe("Dinner");
    expect(payload.itineraryRevision).toBeGreaterThan(1);

    const retry = createViaApi(itinerary.id, body, key);
    expect(retry.replayed).toBe(true);
    expect((retry.payload as any).segment.id).toBe(payload.segment.id);

    const segs = await db
      .select()
      .from(itinerarySegments)
      .where(eq(itinerarySegments.dayId, payload.day.id));
    expect(segs.length).toBe(1);
  });

  it("rejects the same key with a different body (409)", async () => {
    const { itinerary } = await makeTrip();
    const key = randomUUID();
    createViaApi(itinerary.id, { date: "2027-03-05", type: "meal", title: "Dinner" }, key);
    expect(() =>
      createViaApi(itinerary.id, { date: "2027-03-05", type: "meal", title: "Lunch" }, key)
    ).toThrowError(expect.objectContaining({ status: 409, code: "idempotency_conflict" }));
  });

  it("leaves no key row after a 4xx so the same key can be corrected", async () => {
    const { itinerary } = await makeTrip();
    const key = randomUUID();
    expect(() =>
      createViaApi(itinerary.id, { date: "2027-04-01", type: "meal", title: "Dinner" }, key)
    ).toThrowError(expect.objectContaining({ status: 422, code: "date_out_of_range" }));

    const fixed = createViaApi(itinerary.id, { date: "2027-03-06", type: "meal", title: "Dinner" }, key);
    expect(fixed.status).toBe(201);
  });

  it("reuses the day on the second segment for the same date", async () => {
    const { itinerary } = await makeTrip();
    const a = createViaApi(itinerary.id, { date: "2027-03-07", type: "activity", title: "Museum" });
    const b = createViaApi(itinerary.id, { date: "2027-03-07", type: "meal", title: "Lunch", startTime: "12:30" });
    expect((b.payload as any).day.created).toBe(false);
    expect((b.payload as any).day.id).toBe((a.payload as any).day.id);
    expect((b.payload as any).dayOrder.length).toBe(2);

    const days = await db
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.id, (a.payload as any).day.id));
    expect(days.length).toBe(1);
  });

  it("404s for a missing itinerary", async () => {
    expect(() =>
      createViaApi(999999, { date: "2027-03-05", type: "meal", title: "Dinner" })
    ).toThrowError(expect.objectContaining({ status: 404 }));
  });
});

describe("deleteSegmentComposite (undo)", () => {
  it("deletes, bumps revision again, and converges when already gone", async () => {
    const { itinerary } = await makeTrip();
    const created = createViaApi(itinerary.id, { date: "2027-03-08", type: "activity", title: "Spa" });
    const segId = (created.payload as any).segment.id;
    const revAfterCreate = (created.payload as any).itineraryRevision;

    const del = withIdempotency({
      key: randomUUID(),
      endpoint: `DELETE /api/m/itineraries/${itinerary.id}/segments/${segId}`,
      userId: 1,
      body: {},
      execute: (tx) => deleteSegmentComposite(tx, itinerary.id, segId),
    });
    expect((del.payload as any).deleted).toBe(true);
    expect((del.payload as any).itineraryRevision).toBeGreaterThan(revAfterCreate);
  });

  it("already-gone delete returns deleted:false through the wrapper", async () => {
    const { itinerary } = await makeTrip();
    const created = createViaApi(itinerary.id, { date: "2027-03-08", type: "activity", title: "Spa" });
    const segId = (created.payload as any).segment.id;
    const endpoint = `DELETE /api/m/itineraries/${itinerary.id}/segments/${segId}`;
    withIdempotency({
      key: randomUUID(),
      endpoint,
      userId: 1,
      body: {},
      execute: (tx) => deleteSegmentComposite(tx, itinerary.id, segId),
    });
    const second = withIdempotency({
      key: randomUUID(),
      endpoint,
      userId: 1,
      body: {},
      execute: (tx) => deleteSegmentComposite(tx, itinerary.id, segId),
    });
    expect(second.status).toBe(200);
    expect((second.payload as any).deleted).toBe(false);
  });

  it("404s when the segment belongs to another itinerary", async () => {
    const a = await makeTrip();
    const b = await makeTrip();
    const created = createViaApi(a.itinerary.id, { date: "2027-03-08", type: "activity", title: "Spa" });
    const segId = (created.payload as any).segment.id;
    expect(() =>
      withIdempotency({
        key: randomUUID(),
        endpoint: `DELETE /api/m/itineraries/${b.itinerary.id}/segments/${segId}`,
        userId: 1,
        body: {},
        execute: (tx) => deleteSegmentComposite(tx, b.itinerary.id, segId),
      })
    ).toThrowError(expect.objectContaining({ status: 404 }));
  });
});

describe("getItineraryForMobile", () => {
  it("lists every date in range, empty ones with dayId null", async () => {
    const { itinerary } = await makeTrip();
    createViaApi(itinerary.id, { date: "2027-03-06", type: "meal", title: "Lunch", startTime: "12:30" });
    const payload = await getItineraryForMobile(itinerary.id);
    expect(payload.days.length).toBe(7); // Mar 4..10
    expect(payload.days[0].date).toBe("2027-03-04");
    expect(payload.days[0].dayId).toBeNull();
    const withSeg = payload.days.find((d) => d.date === "2027-03-06");
    expect(withSeg?.segments.length).toBe(1);
    expect(withSeg?.segments[0].title).toBe("Lunch");
  });
});

// ---------------------------------------------------------------------
// Mobile full pass slice 1: edit, move, tombstone undo
// ---------------------------------------------------------------------

import {
  listRemovedForItinerary,
  parsePatchSegment,
  undoTombstoneComposite,
  updateSegmentComposite,
} from "./index";
import { itineraryTravelLegs, mobileUndoTombstones } from "@/drizzle/schema";

function patchViaApi(
  itineraryId: number,
  segmentId: number,
  body: unknown,
  key = randomUUID()
) {
  const input = parsePatchSegment(body);
  return withIdempotency({
    key,
    endpoint: `PATCH /api/m/itineraries/${itineraryId}/segments/${segmentId}`,
    userId: 1,
    body: input,
    execute: (tx) => updateSegmentComposite(tx, itineraryId, segmentId, input),
  });
}

function deleteViaApi(itineraryId: number, segmentId: number, key = randomUUID()) {
  return withIdempotency({
    key,
    endpoint: `DELETE /api/m/itineraries/${itineraryId}/segments/${segmentId}`,
    userId: 1,
    body: {},
    execute: (tx) => deleteSegmentComposite(tx, itineraryId, segmentId),
  });
}

function undoViaApi(tombstoneId: number, key = randomUUID()) {
  return withIdempotency({
    key,
    endpoint: `POST /api/m/undo/${tombstoneId}`,
    userId: 1,
    body: {},
    execute: (tx) => undoTombstoneComposite(tx, tombstoneId),
  });
}

describe("updateSegmentComposite (edit + move)", () => {
  it("edits only sent fields and never clobbers desktop-only fields", async () => {
    const { itinerary } = await makeTrip();
    const created = createViaApi(itinerary.id, {
      date: "2027-03-05",
      type: "travel",
      title: "Flight home",
      startTime: "10:00",
    });
    const seg = (created.payload as { segment: { id: number } }).segment;
    // Desktop-only fields set behind the phone's back.
    await db
      .update(itinerarySegments)
      .set({ airline: "Air Canada", flightNumber: "AC123", confirmation: "XYZ9" })
      .where(eq(itinerarySegments.id, seg.id));

    const res = patchViaApi(itinerary.id, seg.id, { title: "Flight home (new)" });
    expect(res.status).toBe(200);
    const row = await db
      .select()
      .from(itinerarySegments)
      .where(eq(itinerarySegments.id, seg.id))
      .get();
    expect(row?.title).toBe("Flight home (new)");
    expect(row?.airline).toBe("Air Canada");
    expect(row?.flightNumber).toBe("AC123");
    expect(row?.confirmation).toBe("XYZ9");
    expect(row?.startTime).toBe("10:00");
  });

  it("rejects a stale expectedRevision with 409", async () => {
    const { itinerary } = await makeTrip();
    const created = createViaApi(itinerary.id, {
      date: "2027-03-05",
      type: "meal",
      title: "Dinner",
    });
    const seg = (created.payload as { segment: { id: number } }).segment;
    expect(() =>
      patchViaApi(itinerary.id, seg.id, { title: "X", expectedRevision: 99999 })
    ).toThrow(MobileApiError);
  });

  it("moves to another day in range and appends last", async () => {
    const { itinerary } = await makeTrip();
    const a = createViaApi(itinerary.id, { date: "2027-03-05", type: "meal", title: "A" });
    const b = createViaApi(itinerary.id, { date: "2027-03-06", type: "meal", title: "B" });
    const segA = (a.payload as { segment: { id: number } }).segment;
    const segB = (b.payload as { segment: { id: number; dayId: number } }).segment;

    const res = patchViaApi(itinerary.id, segA.id, { date: "2027-03-06" });
    const payload = res.payload as {
      segment: { dayId: number; date: string };
      dayOrder: number[];
    };
    expect(payload.segment.dayId).toBe(segB.dayId);
    expect(payload.segment.date).toBe("2027-03-06");
    expect(payload.dayOrder).toEqual([segB.id, segA.id]);
  });

  it("refuses a move outside the trip range", async () => {
    const { itinerary } = await makeTrip();
    const a = createViaApi(itinerary.id, { date: "2027-03-05", type: "meal", title: "A" });
    const segA = (a.payload as { segment: { id: number } }).segment;
    expect(() => patchViaApi(itinerary.id, segA.id, { date: "2027-04-01" })).toThrow(
      MobileApiError
    );
  });
});

describe("tombstone undo", () => {
  it("round-trips a segment with legs, deep-equal", async () => {
    const { itinerary } = await makeTrip();
    const created = createViaApi(itinerary.id, {
      date: "2027-03-05",
      type: "travel",
      title: "Train to airport",
      startTime: "07:30",
    });
    const seg = (created.payload as { segment: { id: number } }).segment;
    await db.insert(itineraryTravelLegs).values({
      segmentId: seg.id,
      legOrder: 1,
      travelMode: "train",
      origin: "Union",
      destination: "Pearson",
    });
    const before = await db
      .select()
      .from(itinerarySegments)
      .where(eq(itinerarySegments.id, seg.id))
      .get();

    const del = deleteViaApi(itinerary.id, seg.id);
    const tombstoneId = (del.payload as { tombstoneId: number }).tombstoneId;
    expect(tombstoneId).toBeGreaterThan(0);
    expect(
      await db.select().from(itinerarySegments).where(eq(itinerarySegments.id, seg.id)).get()
    ).toBeUndefined();

    const removed = await listRemovedForItinerary(itinerary.id);
    expect(removed.map((r) => r.tombstoneId)).toContain(tombstoneId);

    const undo = undoViaApi(tombstoneId);
    expect((undo.payload as { restored: boolean }).restored).toBe(true);
    const after = await db
      .select()
      .from(itinerarySegments)
      .where(eq(itinerarySegments.id, seg.id))
      .get();
    expect(after).toEqual(before);
    const legs = await db
      .select()
      .from(itineraryTravelLegs)
      .where(eq(itineraryTravelLegs.segmentId, seg.id));
    expect(legs).toHaveLength(1);
    expect(legs[0].origin).toBe("Union");
    // Tombstone consumed.
    expect(
      await db
        .select()
        .from(mobileUndoTombstones)
        .where(eq(mobileUndoTombstones.id, tombstoneId))
        .get()
    ).toBeUndefined();
  });

  it("410s on an expired tombstone", async () => {
    const { itinerary } = await makeTrip();
    const created = createViaApi(itinerary.id, {
      date: "2027-03-05",
      type: "meal",
      title: "Old",
    });
    const seg = (created.payload as { segment: { id: number } }).segment;
    const del = deleteViaApi(itinerary.id, seg.id);
    const tombstoneId = (del.payload as { tombstoneId: number }).tombstoneId;
    await db
      .update(mobileUndoTombstones)
      .set({ expiresAt: "2020-01-01T00:00:00.000Z" })
      .where(eq(mobileUndoTombstones.id, tombstoneId));
    expect(() => undoViaApi(tombstoneId)).toThrow(MobileApiError);
    const removed = await listRemovedForItinerary(itinerary.id);
    expect(removed.map((r) => r.tombstoneId)).not.toContain(tombstoneId);
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): phone segment writes log
// through the same transaction; replays and no-ops stay silent.
// ---------------------------------------------------------------------

const segActor = { userId: 2, via: "m" as const };
const loggedSegmentIds: number[] = [];

async function segmentActivity(segmentId: number) {
  return db
    .select()
    .from(activityLog)
    .where(
      and(
        eq(activityLog.entityType, "itinerary_segment"),
        eq(activityLog.entityId, segmentId)
      )
    )
    .orderBy(asc(activityLog.id));
}

afterAll(async () => {
  for (const id of loggedSegmentIds) {
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary_segment"),
          eq(activityLog.entityId, id)
        )
      );
  }
});

describe("segment activity logging (Risky fix #47)", () => {
  it("logs create, edit, delete and undo; no-op edits stay silent", async () => {
    const { itinerary } = await makeTrip();
    const created = withIdempotency({
      key: randomUUID(),
      endpoint: `POST /api/m/itineraries/${itinerary.id}/segments`,
      userId: 2,
      body: { date: "2027-03-05", type: "activity", title: "Museum" },
      execute: (tx) =>
        createSegmentComposite(
          tx,
          itinerary.id,
          parseCreateSegment({
            date: "2027-03-05",
            type: "activity",
            title: "Museum",
          }),
          segActor
        ),
    });
    const segId = (created.payload as any).segment.id;
    loggedSegmentIds.push(segId);

    let rows = await segmentActivity(segId);
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("create");
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({
      via: "m",
      label: "Museum",
    });

    const patch = (title: string) =>
      withIdempotency({
        key: randomUUID(),
        endpoint: `PATCH /api/m/itineraries/${itinerary.id}/segments/${segId}`,
        userId: 2,
        body: { title },
        execute: (tx) =>
          updateSegmentComposite(
            tx,
            itinerary.id,
            segId,
            parsePatchSegment({ title }),
            segActor
          ),
      });
    patch("Museum (updated)");
    rows = await segmentActivity(segId);
    expect(rows).toHaveLength(2);
    expect(JSON.parse(rows[1].details ?? "{}").changes).toEqual(["title"]);

    patch("Museum (updated)");
    rows = await segmentActivity(segId);
    expect(rows).toHaveLength(2);

    const del = withIdempotency({
      key: randomUUID(),
      endpoint: `DELETE /api/m/itineraries/${itinerary.id}/segments/${segId}`,
      userId: 2,
      body: {},
      execute: (tx) =>
        deleteSegmentComposite(tx, itinerary.id, segId, segActor),
    });
    const tombstoneId = (del.payload as { tombstoneId: number }).tombstoneId;
    rows = await segmentActivity(segId);
    expect(rows).toHaveLength(3);
    expect(rows[2].actionType).toBe("delete");

    withIdempotency({
      key: randomUUID(),
      endpoint: `POST /api/m/undo/${tombstoneId}`,
      userId: 2,
      body: {},
      execute: (tx) => undoTombstoneComposite(tx, tombstoneId, segActor),
    });
    rows = await segmentActivity(segId);
    expect(rows).toHaveLength(4);
    expect(rows[3].actionType).toBe("restore");
  });
});
