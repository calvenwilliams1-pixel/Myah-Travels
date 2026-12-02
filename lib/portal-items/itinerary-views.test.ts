// Itinerary wall views tests (parity fix slice C, 2026-12-01).
// Runs against the clone's real site.db like the other suites;
// fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { itineraries, portalItems, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary } from "@/lib/itineraries";
import {
  attachItineraryWallRowsIfAbsent,
  backfillMissingItineraryWallRows,
  ensureItineraryViewAttached,
  getItineraryViewState,
  ItineraryViewNotFoundError,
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

describe("auto-attach + heal (slice D)", () => {
  async function wallRows(itineraryId: number) {
    return db
      .select()
      .from(portalItems)
      .where(eq(portalItems.itineraryId, itineraryId));
  }

  it("attach-if-absent creates full + glance + today once, then no-ops", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const first = attachItineraryWallRowsIfAbsent(portal.id, itin.id);
    expect(first).toEqual({
      fullCreated: true,
      glanceCreated: true,
      todayCreated: true,
    });
    expect(await getItineraryViewState(portal.id, itin.id)).toEqual({
      full: true,
      glance: true,
      today: true,
    });
    const rows = await wallRows(itin.id);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.isVisible !== false)).toBe(true);
    expect(rows.every((r) => r.portalId === portal.id)).toBe(true);

    const second = attachItineraryWallRowsIfAbsent(portal.id, itin.id);
    expect(second).toEqual({
      fullCreated: false,
      glanceCreated: false,
      todayCreated: false,
    });
    expect(await wallRows(itin.id)).toHaveLength(3);
  });

  it("never unhides or resurrects a hidden full row", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const { itemId } = await ensureItineraryViewAttached(portal.id, itin.id, "full");
    await db
      .update(portalItems)
      .set({ isVisible: false })
      .where(eq(portalItems.id, itemId));

    const result = attachItineraryWallRowsIfAbsent(portal.id, itin.id);
    expect(result).toEqual({
      fullCreated: false,
      glanceCreated: false,
      todayCreated: false,
    });
    const rows = await wallRows(itin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVisible).toBe(false);
  });

  it("full missing but glance toggled off: creates full only, glance stays off", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    await ensureItineraryViewAttached(portal.id, itin.id, "glance");
    await setItineraryView(portal.id, itin.id, "glance", false);

    const result = attachItineraryWallRowsIfAbsent(portal.id, itin.id);
    expect(result).toEqual({
      fullCreated: true,
      glanceCreated: false,
      todayCreated: false,
    });
    expect(await getItineraryViewState(portal.id, itin.id)).toEqual({
      full: true,
      glance: false,
      today: false,
    });
    expect(await wallRows(itin.id)).toHaveLength(2);
  });

  it("backfill heals a wall-row-less trip once; repeat is a no-op; deleted skipped", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const gone = await makePortalWithItinerary();
    await db
      .update(itineraries)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(itineraries.id, gone.itin.id));

    const first = await backfillMissingItineraryWallRows([itin.id, gone.itin.id]);
    expect(first.scanned).toBe(1);
    expect(first.healed).toHaveLength(1);
    expect(first.healed[0]).toMatchObject({
      portalId: portal.id,
      itineraryId: itin.id,
      fullCreated: true,
      glanceCreated: true,
      todayCreated: true,
    });
    expect(await wallRows(itin.id)).toHaveLength(3);
    expect(await wallRows(gone.itin.id)).toHaveLength(0);

    const second = await backfillMissingItineraryWallRows([itin.id, gone.itin.id]);
    expect(second.healed).toHaveLength(0);
    expect(await wallRows(itin.id)).toHaveLength(3);
  });
});

describe("portal-ownership guard (pass1-itinerary R1+R2)", () => {
  async function rowsFor(portalId: number, itineraryId: number) {
    return db
      .select()
      .from(portalItems)
      .where(
        and(
          eq(portalItems.portalId, portalId),
          eq(portalItems.itineraryId, itineraryId)
        )
      );
  }

  it("ensure cross-portal throws 404 and writes no row on the other portal", async () => {
    const { itin } = await makePortalWithItinerary();
    const other = await makePortalWithItinerary();

    await expect(
      ensureItineraryViewAttached(other.portal.id, itin.id, "glance")
    ).rejects.toThrow(ItineraryViewNotFoundError);
    await expect(
      ensureItineraryViewAttached(other.portal.id, itin.id, "glance")
    ).rejects.toMatchObject({ status: 404 });
    expect(await rowsFor(other.portal.id, itin.id)).toHaveLength(0);
  });

  it("ensure with a bogus portal throws 404 (not an FK error) and writes nothing", async () => {
    const { itin } = await makePortalWithItinerary();

    await expect(
      ensureItineraryViewAttached(999999, itin.id, "full")
    ).rejects.toMatchObject({ status: 404, message: "Portal not found" });
    expect(await rowsFor(999999, itin.id)).toHaveLength(0);
  });

  it("ensure with a bogus itinerary throws 404", async () => {
    const { portal } = await makePortalWithItinerary();

    await expect(
      ensureItineraryViewAttached(portal.id, 999999, "full")
    ).rejects.toMatchObject({ status: 404, message: "Itinerary not found" });
  });

  it("set on cross-portal throws and writes nothing; set off cross-portal leaves the own row alone", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const other = await makePortalWithItinerary();
    const { itemId } = await ensureItineraryViewAttached(portal.id, itin.id, "glance");

    await expect(
      setItineraryView(other.portal.id, itin.id, "today", true)
    ).rejects.toMatchObject({ status: 404 });
    expect(await rowsFor(other.portal.id, itin.id)).toHaveLength(0);

    await expect(
      setItineraryView(other.portal.id, itin.id, "glance", false)
    ).rejects.toMatchObject({ status: 404 });
    const own = await db
      .select()
      .from(portalItems)
      .where(eq(portalItems.id, itemId));
    expect(own[0].isVisible).not.toBe(false);
  });

  it("set with a bogus portal throws 404 on and off", async () => {
    const { itin } = await makePortalWithItinerary();

    await expect(
      setItineraryView(999999, itin.id, "glance", true)
    ).rejects.toMatchObject({ status: 404, message: "Portal not found" });
    await expect(
      setItineraryView(999999, itin.id, "glance", false)
    ).rejects.toMatchObject({ status: 404, message: "Portal not found" });
  });

  it("attach-if-absent cross-portal or bogus portal is a no-op (never throws, never writes)", async () => {
    const { itin } = await makePortalWithItinerary();
    const other = await makePortalWithItinerary();

    expect(attachItineraryWallRowsIfAbsent(other.portal.id, itin.id)).toEqual({
      fullCreated: false,
      glanceCreated: false,
      todayCreated: false,
    });
    expect(attachItineraryWallRowsIfAbsent(999999, itin.id)).toEqual({
      fullCreated: false,
      glanceCreated: false,
      todayCreated: false,
    });
    expect(await rowsFor(other.portal.id, itin.id)).toHaveLength(0);
  });

  it("same-portal ensure + toggles still work end to end", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const full = await ensureItineraryViewAttached(portal.id, itin.id, "full");
    expect(full.created).toBe(true);
    const on = await setItineraryView(portal.id, itin.id, "today", true);
    expect(on.on).toBe(true);
    const off = await setItineraryView(portal.id, itin.id, "today", false);
    expect(off).toEqual({ itemId: on.itemId, on: false });
    expect(await getItineraryViewState(portal.id, itin.id)).toEqual({
      full: true,
      glance: false,
      today: false,
    });
  });
});
