// Itinerary wall views tests (parity fix slice C, 2026-12-01).
// Runs against the clone's real site.db like the other suites;
// fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll, afterEach, beforeEach } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, sqlite } from "@/lib/db";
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
  viewStateFromRows,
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

// ---------------------------------------------------------------------------
// Risky fix #19 (2026-12-02, bug-hunt pass1-itinerary R5): duplicate
// portal_items rows for one (portal, itinerary, view) defeated the
// glance/today toggle-off — only the first row found was hidden, so
// a duplicate stayed visible and the wall kept rendering the view,
// and viewStateFromRows (last-row-wins) could disagree with the
// wall. Toggles now flip every duplicate together, state is
// any-visible (the wall's own rule), ensures/attaches are
// transactional, and migration 0049's unique index backstops it.
// ---------------------------------------------------------------------------

type PortalItemRow = typeof portalItems.$inferSelect;

const fakeRow = (sourceType: string, isVisible: boolean): PortalItemRow =>
  ({ sourceType, isVisible }) as unknown as PortalItemRow;

describe("viewStateFromRows with duplicates (pass1-itinerary R5)", () => {
  it("is on when any duplicate row is visible, whatever the order", () => {
    const rows = [
      fakeRow("itinerary_glance", false),
      fakeRow("itinerary_glance", true),
    ];
    expect(viewStateFromRows(rows).glance).toBe(true);
    expect(viewStateFromRows([...rows].reverse()).glance).toBe(true);
  });

  it("is off only when every duplicate is hidden (or absent)", () => {
    expect(
      viewStateFromRows([
        fakeRow("itinerary_today", false),
        fakeRow("itinerary_today", false),
      ]).today
    ).toBe(false);
    expect(viewStateFromRows([])).toEqual({
      full: false,
      glance: false,
      today: false,
    });
  });

  it("single-row behaviour unchanged", () => {
    expect(
      viewStateFromRows([
        fakeRow("itinerary", true),
        fakeRow("itinerary_glance", false),
      ])
    ).toEqual({ full: true, glance: false, today: false });
  });
});

describe("duplicate wall rows (pass1-itinerary R5)", () => {
  const INDEX_NAME = "unq_portal_items_itinerary_view";
  const CREATE_INDEX = `CREATE UNIQUE INDEX IF NOT EXISTS ${INDEX_NAME} ON portal_items (portal_id, itinerary_id, source_type) WHERE itinerary_id IS NOT NULL`;

  // Duplicates can only be manufactured with the 0049 index dropped;
  // each test deletes its rows in a finally so the index recreates
  // cleanly in afterEach.
  beforeEach(() => {
    sqlite.exec(`DROP INDEX IF EXISTS ${INDEX_NAME}`);
  });
  afterEach(() => {
    sqlite.exec(CREATE_INDEX);
  });

  async function insertDuplicate(
    portalId: number,
    itineraryId: number,
    sourceType: string
  ) {
    const [row] = await db
      .insert(portalItems)
      .values({ portalId, sourceType, itineraryId, position: 99 })
      .returning();
    return row;
  }

  async function rowsOfType(
    portalId: number,
    itineraryId: number,
    sourceType: string
  ) {
    return db
      .select()
      .from(portalItems)
      .where(
        and(
          eq(portalItems.portalId, portalId),
          eq(portalItems.itineraryId, itineraryId),
          eq(portalItems.sourceType, sourceType)
        )
      );
  }

  it("toggle off hides every duplicate glance row; state reads off", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    try {
      const first = await ensureItineraryViewAttached(portal.id, itin.id, "glance");
      const dupe = await insertDuplicate(portal.id, itin.id, "itinerary_glance");

      const off = await setItineraryView(portal.id, itin.id, "glance", false);
      expect(off).toEqual({ itemId: Math.min(first.itemId, dupe.id), on: false });
      const rows = await rowsOfType(portal.id, itin.id, "itinerary_glance");
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.isVisible === false)).toBe(true);
      expect((await getItineraryViewState(portal.id, itin.id)).glance).toBe(false);
    } finally {
      await db.delete(portalItems).where(eq(portalItems.portalId, portal.id));
    }
  });

  it("toggle on unhides every duplicate, creates nothing, returns lowest id", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    try {
      const first = await ensureItineraryViewAttached(portal.id, itin.id, "today");
      const dupe = await insertDuplicate(portal.id, itin.id, "itinerary_today");
      await setItineraryView(portal.id, itin.id, "today", false);

      const on = await setItineraryView(portal.id, itin.id, "today", true);
      expect(on.itemId).toBe(Math.min(first.itemId, dupe.id));
      const rows = await rowsOfType(portal.id, itin.id, "itinerary_today");
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.isVisible !== false)).toBe(true);
      expect((await getItineraryViewState(portal.id, itin.id)).today).toBe(true);

      const again = await ensureItineraryViewAttached(portal.id, itin.id, "today");
      expect(again.created).toBe(false);
      expect(again.itemId).toBe(Math.min(first.itemId, dupe.id));
      expect(await rowsOfType(portal.id, itin.id, "itinerary_today")).toHaveLength(2);
    } finally {
      await db.delete(portalItems).where(eq(portalItems.portalId, portal.id));
    }
  });

  it("concurrent ensures create exactly one row", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    try {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          ensureItineraryViewAttached(portal.id, itin.id, "glance")
        )
      );
      expect(new Set(results.map((r) => r.itemId)).size).toBe(1);
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(await rowsOfType(portal.id, itin.id, "itinerary_glance")).toHaveLength(1);
    } finally {
      await db.delete(portalItems).where(eq(portalItems.portalId, portal.id));
    }
  });
});

describe("unique index (migration 0049)", () => {
  it("rejects a direct duplicate itinerary-view insert; library rows unaffected", async () => {
    sqlite.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS unq_portal_items_itinerary_view ON portal_items (portal_id, itinerary_id, source_type) WHERE itinerary_id IS NOT NULL"
    );
    const { portal, itin } = await makePortalWithItinerary();
    await ensureItineraryViewAttached(portal.id, itin.id, "glance");
    expect(() =>
      sqlite
        .prepare(
          "INSERT INTO portal_items (portal_id, source_type, itinerary_id, position) VALUES (?, 'itinerary_glance', ?, 5)"
        )
        .run(portal.id, itin.id)
    ).toThrow(/UNIQUE constraint/i);
    // Rows without an itinerary (library/portal_specific) are
    // outside the partial index: several can coexist.
    await db.insert(portalItems).values({ portalId: portal.id, sourceType: "library", position: 6 });
    await db.insert(portalItems).values({ portalId: portal.id, sourceType: "library", position: 7 });
    expect(
      await db.select().from(portalItems).where(eq(portalItems.portalId, portal.id))
    ).toHaveLength(3);
  });
});
