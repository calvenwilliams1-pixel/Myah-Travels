// @vitest-environment node
// Risky fix #7 (2026-12-02, bug-hunt pass2 R2): desktop itinerary
// PATCHes accepted garbage /api/m rejects. The stay/segment routes
// passed the raw JSON body straight into Drizzle .set() — invalid
// dates stored with a 200, and any real column name (sectionId, dayId)
// was mass-assignable (an FK 500 was the only guard). The section/day/
// leg/itinerary routes validated, but with non-strict schemas and no
// real-date checks, so impossible dates stored there too.
//
// Desktop PATCH routes now validate with strict zod schemas mirroring
// /api/m (lib/validation/itinerary.ts): unknown fields → 400, invalid
// dates/times/values → 422 with plain words, nothing written. The
// conflict guard still runs first (stale → 409, expectedRevision
// stripped), success shapes are unchanged (itineraryRevision), and the
// editor's real payloads — one field at a time, "" to clear nullable
// fields — still save. Real DB, tagged fixtures, cleaned up
// children-first (no FK cascades).

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  fieldValues,
  itineraries,
  itineraryBlocks,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraryStays,
  itineraryTravelLegs,
  portals,
} from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import {
  createDay,
  createItinerary,
  createSection,
  createSegment,
  createStay,
} from "@/lib/itineraries";
import { createBlock } from "@/lib/itineraries/blocks";
import { createLeg } from "@/lib/itineraries/travelLegs";
import { PATCH as patchSegmentRoute } from "@/app/api/segments/[id]/route";
import { PATCH as patchStayRoute } from "@/app/api/stays/[id]/route";
import { PATCH as patchSectionRoute } from "@/app/api/sections/[id]/route";
import { PATCH as patchDayRoute } from "@/app/api/days/[id]/route";
import { PATCH as patchLegRoute } from "@/app/api/legs/[id]/route";
import { PATCH as patchItineraryRoute } from "@/app/api/itineraries/[id]/route";
import { PATCH as patchBlockRoute } from "@/app/api/itinerary-blocks/[blockId]/route";

const mockUserId = 2;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: mockUserId, username: "dev" }),
  };
});

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const TAG = uniq();

let portalId = 0;
let itineraryId = 0;
let sectionId = 0;
let dayId = 0;
let segmentId = 0;
let stayId = 0;
let legId = 0;
let blockId = 0;

type Handler = (
  req: NextRequest,
  ctx: { params: { id: string } }
) => Promise<Response>;

async function patch(
  handler: Handler,
  id: number,
  body: Record<string, unknown>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const req = new NextRequest(`http://localhost/api/test/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await handler(req, { params: { id: String(id) } });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

async function patchRaw(
  handler: Handler,
  id: number,
  rawBody: string
): Promise<{ status: number; json: Record<string, unknown> }> {
  const req = new NextRequest(`http://localhost/api/test/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: rawBody,
  });
  const res = await handler(req, { params: { id: String(id) } });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

async function patchBlock(
  body: Record<string, unknown>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const req = new NextRequest(`http://localhost/api/test/${blockId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await patchBlockRoute(req, { params: { blockId: String(blockId) } });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

async function currentRevision(): Promise<number> {
  const [row] = await db
    .select({ revision: itineraries.revision })
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  return row.revision;
}

async function stayRow() {
  const [row] = await db
    .select()
    .from(itineraryStays)
    .where(eq(itineraryStays.id, stayId))
    .limit(1);
  return row;
}

async function segmentRow() {
  const [row] = await db
    .select()
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, segmentId))
    .limit(1);
  return row;
}

beforeAll(async () => {
  const [portal] = await createPortal({ name: `Risky7 validation ${TAG}` });
  portalId = portal.id;
  const [itinerary] = await createItinerary(portalId, `Risky7 trip ${TAG}`);
  itineraryId = itinerary.id;
  const [section] = await createSection(itineraryId, {
    title: `Risky7 section ${TAG}`,
    startDate: "2027-05-01",
    endDate: "2027-05-10",
  });
  sectionId = section.id;
  const [day] = await createDay(sectionId, { date: "2027-05-01", dayNumber: 1 });
  dayId = day.id;
  const [segment] = await createSegment(dayId, {
    type: "activity",
    title: `Risky7 segment ${TAG}`,
  });
  segmentId = segment.id;
  const [stay] = await createStay(sectionId, {
    hotelName: `Risky7 hotel ${TAG}`,
    checkInDate: "2027-05-01",
    checkOutDate: "2027-05-03",
  });
  stayId = stay.id;
  const [leg] = await createLeg(segmentId, {
    travelMode: "flight",
    operator: `Risky7 Air ${TAG}`,
  });
  legId = leg.id;
  const block = await createBlock({
    itineraryId,
    dayId,
    blockType: "callout",
    slot: "after-morning",
    textContent: `Risky7 block ${TAG}`,
    variant: "tip",
  });
  blockId = block.id;
});

afterAll(async () => {
  await db.delete(fieldValues).where(like(fieldValues.value, `%${TAG}%`));
  await db.delete(itineraryBlocks).where(eq(itineraryBlocks.id, blockId));
  await db.delete(itineraryTravelLegs).where(eq(itineraryTravelLegs.id, legId));
  await db.delete(itinerarySegments).where(eq(itinerarySegments.id, segmentId));
  await db.delete(itineraryStays).where(eq(itineraryStays.id, stayId));
  await db.delete(itineraryDays).where(eq(itineraryDays.id, dayId));
  await db.delete(itinerarySections).where(eq(itinerarySections.id, sectionId));
  await db.delete(itineraries).where(eq(itineraries.id, itineraryId));
  await db.delete(portals).where(eq(portals.id, portalId));
});

describe("desktop itinerary PATCH validation (Risky fix #7)", () => {
  // ---------------------------------------------------------------
  // Stays — the reported repro
  // ---------------------------------------------------------------
  it("stay: impossible check-in date is 422 and nothing is stored", async () => {
    const res = await patch(patchStayRoute, stayId, { checkInDate: "2027-13-45" });
    expect(res.status).toBe(422);
    expect(String(res.json.error)).toContain("That date doesn't exist.");
    expect((await stayRow()).checkInDate).toBe("2027-05-01");
  });

  it("stay: garbage check-in date is 422", async () => {
    const res = await patch(patchStayRoute, stayId, { checkInDate: "not-a-date" });
    expect(res.status).toBe(422);
    expect((await stayRow()).checkInDate).toBe("2027-05-01");
  });

  it("stay: check-out before check-in (both sent) is 422", async () => {
    const res = await patch(patchStayRoute, stayId, {
      checkInDate: "2027-05-05",
      checkOutDate: "2027-05-02",
    });
    expect(res.status).toBe(422);
    expect(String(res.json.error)).toContain("Check-out has to be after check-in.");
    expect((await stayRow()).checkInDate).toBe("2027-05-01");
  });

  it("stay: mass-assigned sectionId is 400, never 500, section unchanged", async () => {
    const res = await patch(patchStayRoute, stayId, { sectionId: 999999 });
    expect(res.status).toBe(400);
    expect((await stayRow()).sectionId).toBe(sectionId);
  });

  it("stay: unknown field is 400", async () => {
    const res = await patch(patchStayRoute, stayId, { bogusField: 1 });
    expect(res.status).toBe(400);
  });

  it("stay: phone-only sugg field is 400 on desktop", async () => {
    const res = await patch(patchStayRoute, stayId, { sugg: [] });
    expect(res.status).toBe(400);
  });

  it("stay: wrong-typed hotelName is 422", async () => {
    const res = await patch(patchStayRoute, stayId, { hotelName: 12345 });
    expect(res.status).toBe(422);
  });

  it("stay: empty hotelName is 422 (a stay keeps its name)", async () => {
    const res = await patch(patchStayRoute, stayId, { hotelName: "" });
    expect(res.status).toBe(422);
    expect((await stayRow()).hotelName).toBe(`Risky7 hotel ${TAG}`);
  });

  it("stay: overlong hotelName is 422", async () => {
    const res = await patch(patchStayRoute, stayId, { hotelName: "x".repeat(161) });
    expect(res.status).toBe(422);
  });

  it("stay: impossible check-in time is 422", async () => {
    const res = await patch(patchStayRoute, stayId, { checkInTime: "25:00" });
    expect(res.status).toBe(422);
  });

  it("stay: garbage photo path is 422", async () => {
    const res = await patch(patchStayRoute, stayId, { imagePath: "not-a-photo" });
    expect(res.status).toBe(422);
  });

  it("stay: valid editor payloads still save, including clears", async () => {
    const name = await patch(patchStayRoute, stayId, {
      hotelName: `Risky7 hotel v2 ${TAG}`,
    });
    expect(name.status).toBe(200);
    expect((await stayRow()).hotelName).toBe(`Risky7 hotel v2 ${TAG}`);

    const addr = await patch(patchStayRoute, stayId, { address: "1 Main St" });
    expect(addr.status).toBe(200);
    expect((await stayRow()).address).toBe("1 Main St");
    // Desktop autosave clears with "" — stored as null, never "".
    const clearAddr = await patch(patchStayRoute, stayId, { address: "" });
    expect(clearAddr.status).toBe(200);
    expect((await stayRow()).address).toBeNull();

    const time = await patch(patchStayRoute, stayId, { checkInTime: "15:00" });
    expect(time.status).toBe(200);
    expect((await stayRow()).checkInTime).toBe("15:00");
    const clearTime = await patch(patchStayRoute, stayId, { checkInTime: "" });
    expect(clearTime.status).toBe(200);
    expect((await stayRow()).checkInTime).toBeNull();
  });

  it("stay: expectedRevision flow still works and returns the new revision", async () => {
    const baseline = await currentRevision();
    const res = await patch(patchStayRoute, stayId, {
      hotelName: `Risky7 hotel v3 ${TAG}`,
      expectedRevision: baseline,
    });
    expect(res.status).toBe(200);
    expect(res.json.itineraryRevision).toBe(baseline + 1);
  });

  it("stay: stale save still 409s, and conflict wins over validation", async () => {
    const stale = await patch(patchStayRoute, stayId, {
      hotelName: "Stale write",
      expectedRevision: 1,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("stale_edit");

    const staleInvalid = await patch(patchStayRoute, stayId, {
      checkInDate: "2027-13-45",
      expectedRevision: 1,
    });
    expect(staleInvalid.status).toBe(409);
    expect((await stayRow()).checkInDate).toBe("2027-05-01");
  });

  it("stay: empty patch is a 200 no-op (no revision bump)", async () => {
    const baseline = await currentRevision();
    const res = await patch(patchStayRoute, stayId, {});
    expect(res.status).toBe(200);
    expect(await currentRevision()).toBe(baseline);
  });

  it("stay: missing stay is 404, not 200/500", async () => {
    const res = await patch(patchStayRoute, 999999, { hotelName: "Ghost" });
    expect(res.status).toBe(404);
  });

  it("stay: non-object and malformed bodies are 400", async () => {
    const arr = await patchRaw(patchStayRoute, stayId, JSON.stringify([1, 2]));
    expect(arr.status).toBe(400);
    const bad = await patchRaw(patchStayRoute, stayId, "not json");
    expect(bad.status).toBe(400);
  });

  // ---------------------------------------------------------------
  // Segments
  // ---------------------------------------------------------------
  it("segment: garbage start time is 422", async () => {
    const res = await patch(patchSegmentRoute, segmentId, { startTime: "9am" });
    expect(res.status).toBe(422);
    expect((await segmentRow()).startTime).toBeNull();
  });

  it("segment: end at/before start (both sent) is 422", async () => {
    const res = await patch(patchSegmentRoute, segmentId, {
      startTime: "11:00",
      endTime: "11:00",
    });
    expect(res.status).toBe(422);
  });

  it("segment: mass-assigned dayId/id/position are 400", async () => {
    for (const body of [{ dayId: 999999 }, { id: 1 }, { position: 5 }, { manualPosition: 5 }]) {
      const res = await patch(patchSegmentRoute, segmentId, body);
      expect(res.status).toBe(400);
    }
    expect((await segmentRow()).dayId).toBe(dayId);
  });

  it("segment: overlong title is 422", async () => {
    const res = await patch(patchSegmentRoute, segmentId, { title: "x".repeat(121) });
    expect(res.status).toBe(422);
  });

  it("segment: legacy garbage referenceType is 422", async () => {
    const res = await patch(patchSegmentRoute, segmentId, { referenceType: "flight" });
    expect(res.status).toBe(422);
  });

  it("segment: impossible flight datetime is 422", async () => {
    const res = await patch(patchSegmentRoute, segmentId, {
      departureDatetime: "2027-02-30T10:00",
    });
    expect(res.status).toBe(422);
  });

  it("segment: arrival before departure (both sent) is 422", async () => {
    const res = await patch(patchSegmentRoute, segmentId, {
      departureDatetime: "2027-05-02T10:00",
      arrivalDatetime: "2027-05-01T10:00",
    });
    expect(res.status).toBe(422);
  });

  it("segment: valid desktop payloads still save, including clears", async () => {
    const flight = await patch(patchSegmentRoute, segmentId, {
      departureAirport: "YYZ",
      arrivalAirport: "NRT",
      airline: "Air Canada",
      flightNumber: "AC0009",
    });
    expect(flight.status).toBe(200);
    expect((await segmentRow()).departureAirport).toBe("YYZ");
    expect((await segmentRow()).flightNumber).toBe("AC0009");

    const times = await patch(patchSegmentRoute, segmentId, {
      startTime: "09:30",
      endTime: "11:00",
    });
    expect(times.status).toBe(200);
    const clearTime = await patch(patchSegmentRoute, segmentId, { startTime: "" });
    expect(clearTime.status).toBe(200);
    expect((await segmentRow()).startTime).toBeNull();

    const ref = await patch(patchSegmentRoute, segmentId, {
      referenceType: "confirmation",
      confirmation: "COPNYP",
    });
    expect(ref.status).toBe(200);
    const clearRef = await patch(patchSegmentRoute, segmentId, { referenceType: "" });
    expect(clearRef.status).toBe(200);
    expect((await segmentRow()).referenceType).toBeNull();

    const hl = await patch(patchSegmentRoute, segmentId, { isHighlighted: true });
    expect(hl.status).toBe(200);
    expect((await segmentRow()).isHighlighted).toBe(true);

    const dts = await patch(patchSegmentRoute, segmentId, {
      departureDatetime: "2027-05-01T13:05",
      arrivalDatetime: "2027-05-02T16:00",
    });
    expect(dts.status).toBe(200);
  });

  // ---------------------------------------------------------------
  // Sections / days / legs / itineraries / blocks
  // ---------------------------------------------------------------
  it("section: impossible start date is 422 and nothing is stored", async () => {
    const res = await patch(patchSectionRoute, sectionId, { startDate: "2027-02-30" });
    expect(res.status).toBe(422);
    expect(String(res.json.error)).toContain("That date doesn't exist.");
    const [row] = await db
      .select()
      .from(itinerarySections)
      .where(eq(itinerarySections.id, sectionId))
      .limit(1);
    expect(row.startDate).toBe("2027-05-01");
  });

  it("section: end before start (both sent) is 422", async () => {
    const res = await patch(patchSectionRoute, sectionId, {
      startDate: "2027-05-10",
      endDate: "2027-05-01",
    });
    expect(res.status).toBe(422);
  });

  it("section: mass-assigned itineraryId is 400; bad timezone/palette are 422", async () => {
    expect((await patch(patchSectionRoute, sectionId, { itineraryId: 999999 })).status).toBe(400);
    expect((await patch(patchSectionRoute, sectionId, { timezone: "Not/AZone" })).status).toBe(422);
    expect((await patch(patchSectionRoute, sectionId, { themePresetOverride: "Bogus" })).status).toBe(422);
  });

  it("section: valid payloads still save, including clears", async () => {
    expect((await patch(patchSectionRoute, sectionId, { baseCity: "Toronto" })).status).toBe(200);
    expect((await patch(patchSectionRoute, sectionId, { baseCity: "" })).status).toBe(200);
    const [row] = await db
      .select()
      .from(itinerarySections)
      .where(eq(itinerarySections.id, sectionId))
      .limit(1);
    expect(row.baseCity).toBeNull();
    expect((await patch(patchSectionRoute, sectionId, { startDate: "" })).status).toBe(200);
    expect((await patch(patchSectionRoute, sectionId, { startDate: "2027-05-01" })).status).toBe(200);
  });

  it("day: impossible date is 422; mass-assigned ids are 400", async () => {
    const res = await patch(patchDayRoute, dayId, { date: "2027-13-01" });
    expect(res.status).toBe(422);
    const [row] = await db
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.id, dayId))
      .limit(1);
    expect(row.date).toBe("2027-05-01");
    expect((await patch(patchDayRoute, dayId, { sectionId: 999999 })).status).toBe(400);
    expect((await patch(patchDayRoute, dayId, { dayNumber: 99 })).status).toBe(400);
  });

  it("day: valid title saves and clears", async () => {
    expect((await patch(patchDayRoute, dayId, { title: "Arrival Day" })).status).toBe(200);
    expect((await patch(patchDayRoute, dayId, { title: "" })).status).toBe(200);
    const [row] = await db
      .select()
      .from(itineraryDays)
      .where(eq(itineraryDays.id, dayId))
      .limit(1);
    expect(row.title).toBeNull();
  });

  it("leg: impossible datetime is 422; mass-assigned ids are 400", async () => {
    expect((await patch(patchLegRoute, legId, { departureAt: "2027-13-45T10:00" })).status).toBe(422);
    expect((await patch(patchLegRoute, legId, { segmentId: 999999 })).status).toBe(400);
    expect((await patch(patchLegRoute, legId, { legOrder: 9 })).status).toBe(400);
    expect((await patch(patchLegRoute, legId, { originTimezone: "Bogus/Zone" })).status).toBe(422);
  });

  it("leg: arrival before departure (both sent) is 422", async () => {
    const res = await patch(patchLegRoute, legId, {
      departureAt: "2027-05-02T10:00",
      arrivalAt: "2027-05-01T10:00",
    });
    expect(res.status).toBe(422);
  });

  it("leg: full editor payload still saves", async () => {
    const res = await patch(patchLegRoute, legId, {
      travelMode: "flight",
      origin: "YYZ",
      destination: "NRT",
      departureAt: "2027-05-01T13:05",
      arrivalAt: "2027-05-02T16:00",
      originTimezone: "America/Toronto",
      destinationTimezone: "Asia/Tokyo",
      operator: "Air Canada",
      identifier: "AC0009",
    });
    expect(res.status).toBe(200);
    expect((res.json.leg as Record<string, unknown>).origin).toBe("YYZ");
    const clear = await patch(patchLegRoute, legId, { operator: "" });
    expect(clear.status).toBe(200);
    const [row] = await db
      .select()
      .from(itineraryTravelLegs)
      .where(eq(itineraryTravelLegs.id, legId))
      .limit(1);
    expect(row.operator).toBeNull();
  });

  it("itinerary: mass-assigned portalId/revision are 400", async () => {
    expect((await patch(patchItineraryRoute, itineraryId, { portalId: 999999 })).status).toBe(400);
    expect((await patch(patchItineraryRoute, itineraryId, { revision: 999 })).status).toBe(400);
    expect((await patch(patchItineraryRoute, itineraryId, { deletedAt: "2027-01-01" })).status).toBe(400);
  });

  it("itinerary: bad palette/timezone/overlong title are 422", async () => {
    expect((await patch(patchItineraryRoute, itineraryId, { themePreset: "Bogus" })).status).toBe(422);
    expect((await patch(patchItineraryRoute, itineraryId, { timezone: "Not/AZone" })).status).toBe(422);
    expect((await patch(patchItineraryRoute, itineraryId, { title: "x".repeat(121) })).status).toBe(422);
  });

  it("itinerary: valid payloads still save", async () => {
    expect((await patch(patchItineraryRoute, itineraryId, { title: `Risky7 trip v2 ${TAG}` })).status).toBe(200);
    expect((await patch(patchItineraryRoute, itineraryId, { themePreset: "Tropical" })).status).toBe(200);
    expect((await patch(patchItineraryRoute, itineraryId, { timezone: "Asia/Tokyo" })).status).toBe(200);
    expect((await patch(patchItineraryRoute, itineraryId, { fontPairing: "a" })).status).toBe(200);
  });

  it("block: unknown fields are 400; bad position/palette are 422", async () => {
    expect((await patchBlock({ itineraryId: 999999 })).status).toBe(400);
    expect((await patchBlock({ position: -1 })).status).toBe(422);
    expect((await patchBlock({ position: 1.5 })).status).toBe(422);
    expect((await patchBlock({ paletteOverride: "Bogus" })).status).toBe(422);
  });

  it("block: valid payload still saves", async () => {
    const res = await patchBlock({ textContent: `Risky7 block v2 ${TAG}` });
    expect(res.status).toBe(200);
    const [row] = await db
      .select()
      .from(itineraryBlocks)
      .where(eq(itineraryBlocks.id, blockId))
      .limit(1);
    expect(row.textContent).toBe(`Risky7 block v2 ${TAG}`);
  });
});
