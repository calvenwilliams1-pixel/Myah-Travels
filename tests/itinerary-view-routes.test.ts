// @vitest-environment node
// Risky fix #17 (2026-12-02, bug-hunt pass1-itinerary R1+R2):
// the desktop itinerary view/attach routes had no portal-
// ownership guard. POST /api/itineraries/:id/views with another
// portal's id attached the trip to that portal's wall (its
// clients saw the other trip's At a Glance), and a nonexistent
// portalId 500'd on the FK constraint. /m's composite already
// 404'd both; desktop now mirrors it: portal must exist (soft-
// deleted counts as gone) and the itinerary must belong to it,
// else a plain 404 with nothing written. Same-portal flows
// (full attach + glance/today toggles) are unchanged.
//
// Real DB, tagged fixtures, cleaned up children-first — same
// pattern as tests/desktop-itinerary-validation.test.ts.
//
// Risky fix #20 (2026-12-02, bug-hunt pass2 R5): desktop attach
// was non-idempotent — re-attaching an already-attached view 409'd
// (double-click/retry errored on a correct state), and a wall-
// hidden full row was a dead end (page shows Attach, click 409s,
// no route unhides the full view). Attach is now attach-or-unhide:
// visible row -> 200 no-op, hidden row -> unhidden + 200, missing
// row -> inserted; concurrent attaches both 200 on one row. A
// re-attach does not re-ensure glance/today (toggles turned off
// stay off); only a fresh full attach defaults them ON.

import { describe, it, expect, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { itineraries, portalItems, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary } from "@/lib/itineraries";
import { POST as viewsRoute } from "@/app/api/itineraries/[id]/views/route";
import { POST as attachRoute } from "@/app/api/itineraries/[id]/attach/route";

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: 2, username: "dev" }),
  };
});

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const portalIds: number[] = [];
const itineraryIds: number[] = [];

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
  const [portal] = await createPortal({ name: `View routes test ${uniq()}` });
  portalIds.push(portal.id);
  const [itin] = await createItinerary(portal.id, `View routes itin ${uniq()}`);
  itineraryIds.push(itin.id);
  return { portal, itin };
}

type Handler = (
  req: NextRequest,
  ctx: { params: { id: string } }
) => Promise<Response>;

async function post(
  handler: Handler,
  id: number,
  body: Record<string, unknown>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const req = new NextRequest(`http://localhost/api/test/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await handler(req, { params: { id: String(id) } });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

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

describe("desktop views route portal-ownership guard (R1+R2)", () => {
  it("cross-portal toggle-on is 404 and writes no row on the other portal", async () => {
    const { itin } = await makePortalWithItinerary();
    const other = await makePortalWithItinerary();

    const res = await post(viewsRoute, itin.id, {
      portalId: other.portal.id,
      viewType: "glance",
      on: true,
    });
    expect(res.status).toBe(404);
    expect(await rowsFor(other.portal.id, itin.id)).toHaveLength(0);
  });

  it("cross-portal toggle-off is 404 and the own row stays visible", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const other = await makePortalWithItinerary();

    const on = await post(viewsRoute, itin.id, {
      portalId: portal.id,
      viewType: "glance",
      on: true,
    });
    expect(on.status).toBe(200);

    const res = await post(viewsRoute, itin.id, {
      portalId: other.portal.id,
      viewType: "glance",
      on: false,
    });
    expect(res.status).toBe(404);
    const rows = await rowsFor(portal.id, itin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVisible).not.toBe(false);
  });

  it("bogus portalId is 404, not 500", async () => {
    const { itin } = await makePortalWithItinerary();

    const res = await post(viewsRoute, itin.id, {
      portalId: 999999,
      viewType: "glance",
      on: true,
    });
    expect(res.status).toBe(404);
    expect(res.json.error).toBe("Portal not found");
  });

  it("bogus itinerary is 404", async () => {
    const { portal } = await makePortalWithItinerary();

    const res = await post(viewsRoute, 999999, {
      portalId: portal.id,
      viewType: "glance",
      on: true,
    });
    expect(res.status).toBe(404);
  });

  it("same-portal toggle on/off/on round-trips on one row", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const on = await post(viewsRoute, itin.id, {
      portalId: portal.id,
      viewType: "today",
      on: true,
    });
    expect(on.status).toBe(200);
    expect(on.json.success).toBe(true);
    const itemId = on.json.itemId as number;
    expect(itemId).toBeGreaterThan(0);

    const off = await post(viewsRoute, itin.id, {
      portalId: portal.id,
      viewType: "today",
      on: false,
    });
    expect(off.status).toBe(200);
    expect(off.json.itemId).toBe(itemId);
    let rows = await rowsFor(portal.id, itin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVisible).toBe(false);

    const onAgain = await post(viewsRoute, itin.id, {
      portalId: portal.id,
      viewType: "today",
      on: true,
    });
    expect(onAgain.status).toBe(200);
    expect(onAgain.json.itemId).toBe(itemId);
    rows = await rowsFor(portal.id, itin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVisible).not.toBe(false);
  });

  it("string portalId is accepted (normalized)", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(viewsRoute, itin.id, {
      portalId: String(portal.id),
      viewType: "glance",
      on: true,
    });
    expect(res.status).toBe(200);
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(1);
  });

  it("bogus viewType is still 400", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(viewsRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
      on: true,
    });
    expect(res.status).toBe(400);
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(0);
  });

  it("concurrent toggle-on creates exactly one row (R5)", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const [a, b] = await Promise.all([
      post(viewsRoute, itin.id, {
        portalId: portal.id,
        viewType: "glance",
        on: true,
      }),
      post(viewsRoute, itin.id, {
        portalId: portal.id,
        viewType: "glance",
        on: true,
      }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.json.itemId).toBe(b.json.itemId);
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(1);
  });
});

describe("desktop attach route portal-ownership guard (R1+R2)", () => {
  it("cross-portal full attach is 404 and writes no rows on the other portal", async () => {
    const { itin } = await makePortalWithItinerary();
    const other = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: other.portal.id,
      viewType: "full",
    });
    expect(res.status).toBe(404);
    expect(await rowsFor(other.portal.id, itin.id)).toHaveLength(0);
  });

  it("bogus portalId is 404, not 500", async () => {
    const { itin } = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: 999999,
      viewType: "full",
    });
    expect(res.status).toBe(404);
    expect(res.json.error).toBe("Portal not found");
  });

  it("bogus itinerary is 404", async () => {
    const { portal } = await makePortalWithItinerary();

    const res = await post(attachRoute, 999999, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(res.status).toBe(404);
  });

  it("soft-deleted portal is 404", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    await db
      .update(portals)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(portals.id, portal.id));

    const res = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(res.status).toBe(404);
    expect(res.json.error).toBe("Portal not found");
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(0);
  });

  it("same-portal full attach creates full + glance + today; re-attach is idempotent 200 (pass2 R5)", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    const rows = await rowsFor(portal.id, itin.id);
    expect(rows.map((r) => r.sourceType).sort()).toEqual([
      "itinerary",
      "itinerary_glance",
      "itinerary_today",
    ]);

    // Double-click / retry: same success, same row, no duplicate.
    const dup = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(dup.status).toBe(200);
    expect(dup.json.success).toBe(true);
    expect(dup.json.portalItemId).toBe(res.json.portalItemId);
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(3);
  });

  it("same-portal single-view attach creates just that row", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "glance",
    });
    expect(res.status).toBe(200);
    const rows = await rowsFor(portal.id, itin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceType).toBe("itinerary_glance");
  });

  it("bogus viewType is still 400", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "bogus",
    });
    expect(res.status).toBe(400);
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(0);
  });

  it("concurrent full attaches: both 200, same id, three rows (pass2 R5)", async () => {
    const { portal, itin } = await makePortalWithItinerary();
    const [a, b] = await Promise.all([
      post(attachRoute, itin.id, { portalId: portal.id, viewType: "full" }),
      post(attachRoute, itin.id, { portalId: portal.id, viewType: "full" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 200]);
    expect(a.json.portalItemId).toBe(b.json.portalItemId);
    expect(await rowsFor(portal.id, itin.id)).toHaveLength(3);
  });

  it("attach unhides a hidden full row — no more wall-hide dead end (pass2 R5)", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(res.status).toBe(200);
    const fullId = res.json.portalItemId as number;

    // Wall hide: the full row exists but is hidden. The desktop
    // page shows "Attach to wall" in this state.
    await db
      .update(portalItems)
      .set({ isVisible: false })
      .where(eq(portalItems.id, fullId));

    const again = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(again.status).toBe(200);
    expect(again.json.portalItemId).toBe(fullId);
    const rows = await rowsFor(portal.id, itin.id);
    expect(rows).toHaveLength(3);
    const full = rows.find((r) => r.sourceType === "itinerary");
    expect(full?.isVisible).not.toBe(false);
  });

  it("re-attach does not resurrect toggled-off derived views (pass2 R5)", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    await post(attachRoute, itin.id, { portalId: portal.id, viewType: "full" });
    // Glance deliberately off, full wall-hidden.
    const off = await post(viewsRoute, itin.id, {
      portalId: portal.id,
      viewType: "glance",
      on: false,
    });
    expect(off.status).toBe(200);
    await db
      .update(portalItems)
      .set({ isVisible: false })
      .where(
        and(
          eq(portalItems.portalId, portal.id),
          eq(portalItems.itineraryId, itin.id),
          eq(portalItems.sourceType, "itinerary")
        )
      );

    const again = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "full",
    });
    expect(again.status).toBe(200);
    const rows = await rowsFor(portal.id, itin.id);
    expect(rows.find((r) => r.sourceType === "itinerary")?.isVisible).not.toBe(false);
    expect(rows.find((r) => r.sourceType === "itinerary_glance")?.isVisible).toBe(false);
    expect(rows.find((r) => r.sourceType === "itinerary_today")?.isVisible).not.toBe(false);
  });

  it("single-view attach unhides a hidden row (pass2 R5)", async () => {
    const { portal, itin } = await makePortalWithItinerary();

    const res = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "glance",
    });
    expect(res.status).toBe(200);
    const glanceId = res.json.portalItemId as number;

    await db
      .update(portalItems)
      .set({ isVisible: false })
      .where(eq(portalItems.id, glanceId));

    const again = await post(attachRoute, itin.id, {
      portalId: portal.id,
      viewType: "glance",
    });
    expect(again.status).toBe(200);
    expect(again.json.portalItemId).toBe(glanceId);
    const rows = await rowsFor(portal.id, itin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVisible).not.toBe(false);
  });
});
