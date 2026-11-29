import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import {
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
