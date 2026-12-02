// @vitest-environment node
// Risky fix #1 (2026-12-02, bug-hunt pass2 R1): itinerary conflict
// protection was one-directional — /api/m segment saves 409 on a stale
// revision, but no desktop itinerary route checked anything, so a stale
// desktop save silently overwrote phone edits (last-writer-wins).
//
// Desktop PATCH routes now mirror /api/m: when the body carries an
// expectedRevision that no longer matches itineraries.revision, the save
// is rejected 409 stale_edit with plain words and nothing is written.
// Success responses carry the new itineraryRevision so the desktop editor
// can advance its baseline (child-table triggers bump revision on every
// write). A body without expectedRevision keeps the old behaviour — the
// same optionality /api/m has. Real DB, tagged fixtures, cleaned up
// children-first (no FK cascades).

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  fieldValues,
  itineraries,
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
import { createLeg } from "@/lib/itineraries/travelLegs";
import { MobileApiError, parsePatchSegment, updateSegmentComposite } from "@/lib/mobile-api";
import { PATCH as patchSegmentRoute } from "@/app/api/segments/[id]/route";
import { PATCH as patchStayRoute } from "@/app/api/stays/[id]/route";
import { PATCH as patchSectionRoute } from "@/app/api/sections/[id]/route";
import { PATCH as patchDayRoute } from "@/app/api/days/[id]/route";
import { PATCH as patchLegRoute } from "@/app/api/legs/[id]/route";
import { PATCH as patchItineraryRoute } from "@/app/api/itineraries/[id]/route";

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

async function currentRevision(): Promise<number> {
  const [row] = await db
    .select({ revision: itineraries.revision })
    .from(itineraries)
    .where(eq(itineraries.id, itineraryId))
    .limit(1);
  return row.revision;
}

async function segmentTitle(): Promise<string> {
  const [row] = await db
    .select({ title: itinerarySegments.title })
    .from(itinerarySegments)
    .where(eq(itinerarySegments.id, segmentId))
    .limit(1);
  return row.title;
}

/** Simulate a phone edit: a direct child-table write (trigger bumps revision). */
async function phoneEditSegmentTitle(title: string): Promise<void> {
  await db
    .update(itinerarySegments)
    .set({ title })
    .where(eq(itinerarySegments.id, segmentId));
}

beforeAll(async () => {
  const [portal] = await createPortal({ name: `Risky1 conflict ${TAG}` });
  portalId = portal.id;
  const [itinerary] = await createItinerary(portalId, `Risky1 trip ${TAG}`);
  itineraryId = itinerary.id;
  const [section] = await createSection(itineraryId, {
    title: `Risky1 section ${TAG}`,
  });
  sectionId = section.id;
  const [day] = await createDay(sectionId, { date: "2027-03-01", dayNumber: 1 });
  dayId = day.id;
  const [segment] = await createSegment(dayId, {
    type: "activity",
    title: `Risky1 segment ${TAG}`,
  });
  segmentId = segment.id;
  const [stay] = await createStay(sectionId, {
    hotelName: `Risky1 hotel ${TAG}`,
    checkInDate: "2027-03-01",
    checkOutDate: "2027-03-03",
  });
  stayId = stay.id;
  const [leg] = await createLeg(segmentId, {
    legOrder: 0,
    travelMode: "flight",
    operator: `Risky1 Air ${TAG}`,
  });
  legId = leg.id;
});

afterAll(async () => {
  // Suggestion memory rows written by the routes' record*Save calls.
  await db.delete(fieldValues).where(like(fieldValues.value, `%${TAG}%`));
  // Children first (FKs are real, no cascades relied on).
  await db.delete(itineraryTravelLegs).where(eq(itineraryTravelLegs.id, legId));
  await db.delete(itinerarySegments).where(eq(itinerarySegments.id, segmentId));
  await db.delete(itineraryStays).where(eq(itineraryStays.id, stayId));
  await db.delete(itineraryDays).where(eq(itineraryDays.id, dayId));
  await db.delete(itinerarySections).where(eq(itinerarySections.id, sectionId));
  await db.delete(itineraries).where(eq(itineraries.id, itineraryId));
  await db.delete(portals).where(eq(portals.id, portalId));
});

describe("desktop itinerary conflict protection (Risky fix #1)", () => {
  it("segment: stale desktop save is rejected and the phone edit survives", async () => {
    const baseline = await currentRevision();
    // Phone edits the segment (revision bumps via trigger).
    await phoneEditSegmentTitle(`Phone edit ${TAG}`);
    expect(await currentRevision()).toBe(baseline + 1);

    // Stale desktop tab saves against the pre-phone revision.
    const res = await patch(patchSegmentRoute, segmentId, {
      title: `Desktop overwrite ${TAG}`,
      expectedRevision: baseline,
    });
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("stale_edit");
    expect(typeof res.json.error).toBe("string");
    // Nothing was written.
    expect(await segmentTitle()).toBe(`Phone edit ${TAG}`);
    expect(await currentRevision()).toBe(baseline + 1);
  });

  it("segment: current-revision save works and returns the bumped revision", async () => {
    const baseline = await currentRevision();
    const res = await patch(patchSegmentRoute, segmentId, {
      title: `Desktop edit ${TAG}`,
      expectedRevision: baseline,
    });
    expect(res.status).toBe(200);
    expect(await segmentTitle()).toBe(`Desktop edit ${TAG}`);
    // Trigger bumped revision; the response carries it for the next save.
    expect(res.json.itineraryRevision).toBe(baseline + 1);
    expect(await currentRevision()).toBe(baseline + 1);
  });

  it("segment: chained save using the returned revision works", async () => {
    const baseline = await currentRevision();
    const first = await patch(patchSegmentRoute, segmentId, {
      title: `Chain one ${TAG}`,
      expectedRevision: baseline,
    });
    expect(first.status).toBe(200);
    const second = await patch(patchSegmentRoute, segmentId, {
      title: `Chain two ${TAG}`,
      expectedRevision: first.json.itineraryRevision,
    });
    expect(second.status).toBe(200);
    expect(await segmentTitle()).toBe(`Chain two ${TAG}`);
  });

  it("segment: save without expectedRevision keeps the old behaviour", async () => {
    const res = await patch(patchSegmentRoute, segmentId, {
      title: `No revision ${TAG}`,
    });
    expect(res.status).toBe(200);
    expect(await segmentTitle()).toBe(`No revision ${TAG}`);
  });

  it("segment: expectedRevision never reaches the stored row", async () => {
    const baseline = await currentRevision();
    const res = await patch(patchSegmentRoute, segmentId, {
      title: `Clean row ${TAG}`,
      expectedRevision: baseline,
    });
    expect(res.status).toBe(200);
    const [row] = await db
      .select()
      .from(itinerarySegments)
      .where(eq(itinerarySegments.id, segmentId))
      .limit(1);
    expect(row.title).toBe(`Clean row ${TAG}`);
    expect(row).not.toHaveProperty("expectedRevision");
  });

  it("stay: stale save rejected, current save works", async () => {
    const baseline = await currentRevision();
    await db
      .update(itineraryStays)
      .set({ hotelName: `Phone hotel ${TAG}` })
      .where(eq(itineraryStays.id, stayId));

    const stale = await patch(patchStayRoute, stayId, {
      hotelName: `Desktop hotel ${TAG}`,
      expectedRevision: baseline,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("stale_edit");
    const [afterStale] = await db
      .select({ hotelName: itineraryStays.hotelName })
      .from(itineraryStays)
      .where(eq(itineraryStays.id, stayId))
      .limit(1);
    expect(afterStale.hotelName).toBe(`Phone hotel ${TAG}`);

    const current = await currentRevision();
    const ok = await patch(patchStayRoute, stayId, {
      hotelName: `Desktop hotel ${TAG}`,
      expectedRevision: current,
    });
    expect(ok.status).toBe(200);
    const [afterOk] = await db
      .select({ hotelName: itineraryStays.hotelName })
      .from(itineraryStays)
      .where(eq(itineraryStays.id, stayId))
      .limit(1);
    expect(afterOk.hotelName).toBe(`Desktop hotel ${TAG}`);
  });

  it("section: stale save rejected, current save works", async () => {
    const baseline = await currentRevision();
    await db
      .update(itinerarySections)
      .set({ title: `Phone section ${TAG}` })
      .where(eq(itinerarySections.id, sectionId));

    const stale = await patch(patchSectionRoute, sectionId, {
      title: `Desktop section ${TAG}`,
      expectedRevision: baseline,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("stale_edit");

    const current = await currentRevision();
    const ok = await patch(patchSectionRoute, sectionId, {
      title: `Desktop section ${TAG}`,
      expectedRevision: current,
    });
    expect(ok.status).toBe(200);
    const [row] = await db
      .select({ title: itinerarySections.title })
      .from(itinerarySections)
      .where(eq(itinerarySections.id, sectionId))
      .limit(1);
    expect(row.title).toBe(`Desktop section ${TAG}`);
  });

  it("day: stale save rejected, current save works", async () => {
    const baseline = await currentRevision();
    await db
      .update(itineraryDays)
      .set({ title: `Phone day ${TAG}` })
      .where(eq(itineraryDays.id, dayId));

    const stale = await patch(patchDayRoute, dayId, {
      title: `Desktop day ${TAG}`,
      expectedRevision: baseline,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("stale_edit");

    const current = await currentRevision();
    const ok = await patch(patchDayRoute, dayId, {
      title: `Desktop day ${TAG}`,
      expectedRevision: current,
    });
    expect(ok.status).toBe(200);
    const [row] = await db
      .select({ title: itineraryDays.title })
      .from(itineraryDays)
      .where(eq(itineraryDays.id, dayId))
      .limit(1);
    expect(row.title).toBe(`Desktop day ${TAG}`);
  });

  it("leg: stale save rejected, current save works", async () => {
    const baseline = await currentRevision();
    await db
      .update(itineraryTravelLegs)
      .set({ operator: `Phone Air ${TAG}` })
      .where(eq(itineraryTravelLegs.id, legId));

    const stale = await patch(patchLegRoute, legId, {
      operator: `Desktop Air ${TAG}`,
      expectedRevision: baseline,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("stale_edit");

    const current = await currentRevision();
    const ok = await patch(patchLegRoute, legId, {
      operator: `Desktop Air ${TAG}`,
      expectedRevision: current,
    });
    expect(ok.status).toBe(200);
    const [row] = await db
      .select({ operator: itineraryTravelLegs.operator })
      .from(itineraryTravelLegs)
      .where(eq(itineraryTravelLegs.id, legId))
      .limit(1);
    expect(row.operator).toBe(`Desktop Air ${TAG}`);
  });

  it("itinerary: stale save rejected, current save works", async () => {
    const baseline = await currentRevision();
    // A phone child edit bumps the revision; the itinerary-row save based
    // on the old revision must not silently land.
    await phoneEditSegmentTitle(`Phone again ${TAG}`);

    const stale = await patch(patchItineraryRoute, itineraryId, {
      title: `Desktop trip ${TAG}`,
      expectedRevision: baseline,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("stale_edit");
    const [afterStale] = await db
      .select({ title: itineraries.title })
      .from(itineraries)
      .where(eq(itineraries.id, itineraryId))
      .limit(1);
    expect(afterStale.title).toBe(`Risky1 trip ${TAG}`);

    const current = await currentRevision();
    const ok = await patch(patchItineraryRoute, itineraryId, {
      title: `Desktop trip ${TAG}`,
      expectedRevision: current,
    });
    expect(ok.status).toBe(200);
    const [afterOk] = await db
      .select({ title: itineraries.title })
      .from(itineraries)
      .where(eq(itineraries.id, itineraryId))
      .limit(1);
    expect(afterOk.title).toBe(`Desktop trip ${TAG}`);
  });

  it("/m segment path is unchanged: stale 409s, current works", async () => {
    const baseline = await currentRevision();
    await phoneEditSegmentTitle(`Phone final ${TAG}`);

    let thrown: unknown = null;
    try {
      db.transaction((tx) =>
        updateSegmentComposite(
          tx,
          itineraryId,
          segmentId,
          parsePatchSegment({ title: "Stale phone", expectedRevision: baseline })
        )
      );
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(MobileApiError);
    expect((thrown as MobileApiError).status).toBe(409);
    expect((thrown as MobileApiError).code).toBe("stale_edit");
    expect(await segmentTitle()).toBe(`Phone final ${TAG}`);

    const current = await currentRevision();
    const res = db.transaction((tx) =>
      updateSegmentComposite(
        tx,
        itineraryId,
        segmentId,
        parsePatchSegment({ title: `Fresh phone ${TAG}`, expectedRevision: current })
      )
    );
    expect(res.status).toBe(200);
    expect(await segmentTitle()).toBe(`Fresh phone ${TAG}`);
  });
});
