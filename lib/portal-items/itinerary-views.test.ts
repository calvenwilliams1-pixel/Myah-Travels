// Itinerary wall views tests (parity fix slice C, 2026-12-01).
// Runs against the clone's real site.db like the other suites;
// fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { itineraries, portalItems, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary } from "@/lib/itineraries";
import {
  ensureItineraryViewAttached,
  getItineraryViewState,
  setItineraryView,
} from "./itinerary-views";

const portalIds: number[] = [];
const itineraryIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

afterAll(async () => {
  for (const id of portalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
  }
  if (itineraryIds.length > 0) {
    await db.delete(itineraries).where(inArray(itineraries.id, itineraryIds));
  }
  if (portalIds.length > 0) {
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
});

async function makePortalWithItinerary() {
  const [portal] = await createPortal({ name: `Views test ${uniq()}` });
  portalIds.push(portal.id);
  const [itin] = await createItinerary(portal.id, `Views itin ${uniq()}`);
  itineraryIds.push(itin.id);
  return { portal, itin };
}

describe("itinerary views", () => {
  it("starts all-off, ensure attaches, state follows visibility", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    expect(await getItineraryViewState(portal.id, itin.id)).toEqual({
      full: false,
      glance: false,
      today: false,
    });

    const full = await ensureItineraryViewAttached(portal.id, itin.id, "full");
    expect(full.created).toBe(true);
    const again = await ensureItineraryViewAttached(portal.id, itin.id, "full");
    expect(again.created).toBe(false);
    expect(again.itemId).toBe(full.itemId);

    await ensureItineraryViewAttached(portal.id, itin.id, "glance");
    await ensureItineraryViewAttached(portal.id, itin.id, "today");
    expect(await getItineraryViewState(portal.id, itin.id)).toEqual({
      full: true,
      glance: true,
      today: true,
    });
  });

  it("set off hides without deleting; set on unhides the same row", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const { itemId } = await ensureItineraryViewAttached(portal.id, itin.id, "today");

    const off = await setItineraryView(portal.id, itin.id, "today", false);
    expect(off).toEqual({ itemId, on: false });
    expect((await getItineraryViewState(portal.id, itin.id)).today).toBe(false);
    const rows = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.id, itemId));
    expect(rows).toHaveLength(1);
    expect(rows[0].isVisible).toBe(false);

    const on = await setItineraryView(portal.id, itin.id, "today", true);
    expect(on.itemId).toBe(itemId);
    expect((await getItineraryViewState(portal.id, itin.id)).today).toBe(true);
  });

  it("set off with no row is a no-op; set on creates at the end", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const off = await setItineraryView(portal.id, itin.id, "glance", false);
    expect(off).toEqual({ itemId: null, on: false });

    await ensureItineraryViewAttached(portal.id, itin.id, "full");
    const on = await setItineraryView(portal.id, itin.id, "glance", true);
    const row = (
      await db.select().from(portalItems).where(eq(portalItems.id, on.itemId!))
    )[0];
    expect(row.sourceType).toBe("itinerary_glance");
    expect(row.position).toBe(1);
  });
});
