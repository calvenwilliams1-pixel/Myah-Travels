// @vitest-environment node
// Theme PATCH guards (bug-hunt pass1-itinerary R8, Risky worklist #26):
// PATCH /api/m/itineraries/:id/theme silently succeeded on missing
// itineraries (200 {success:true}, update touched 0 rows) and was the
// only /api/m mutation without the Origin + Idempotency-Key contract
// every other /api/m mutation carries. The route now 404s on missing
// or soft-deleted itineraries and runs through checkOrigin +
// requireIdempotencyKey + withIdempotencyAsync like its siblings.
//
// Runs against the clone's real site.db with unique fixtures, cleaned
// up afterwards — same pattern as lib/mobile-api/media.test.ts.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { and, eq, inArray } from "drizzle-orm";

vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

// Route tests: fake the session (requireAuth is lucia's job, tested
// elsewhere); Origin checks read SITE_URL at call time.
let mockUserId = 2;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireAuth: async () => ({ id: mockUserId, username: "dev" }),
  };
});
process.env.SITE_URL = "https://mycaltravels.example.test";

import { db } from "@/lib/db";
import { activityLog, idempotencyKeys, itineraries, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary, getItineraryById, softDeleteItinerary } from "@/lib/itineraries";

const runId = Date.now();
const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];
const usedKeys: string[] = [];

let PATCH: typeof import("@/app/api/m/itineraries/[id]/theme/route").PATCH;

beforeAll(async () => {
  ({ PATCH } = await import("@/app/api/m/itineraries/[id]/theme/route"));
});

afterAll(async () => {
  if (usedKeys.length > 0) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, usedKeys));
  }
  for (const id of createdItineraryIds) {
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makeItinerary() {
  const [portal] = await createPortal({ name: `Risky27 portal ${runId}` });
  createdPortalIds.push(portal.id);
  const [itin] = await createItinerary(portal.id, `Risky27 trip ${runId}`);
  createdItineraryIds.push(itin.id);
  return itin;
}

function req(
  id: number,
  body: unknown,
  headers: Record<string, string> = {},
  omit: string[] = []
) {
  const key = crypto.randomUUID();
  usedKeys.push(key);
  const all: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: "https://mycaltravels.example.test",
    "Idempotency-Key": key,
    ...headers,
  };
  for (const h of omit) delete all[h];
  return new NextRequest(`http://localhost/api/m/itineraries/${id}/theme`, {
    method: "PATCH",
    headers: all,
    body: JSON.stringify(body),
  });
}

describe("PATCH /api/m/itineraries/:id/theme (R8)", () => {
  it("missing itinerary → 404, nothing written", async () => {
    const res = await PATCH(req(999999, { fontPairing: "a" }), {
      params: { id: "999999" },
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("itinerary_not_found");
  });

  it("soft-deleted itinerary → 404", async () => {
    const itin = await makeItinerary();
    await softDeleteItinerary(itin.id);
    const res = await PATCH(req(itin.id, { fontPairing: "a" }), {
      params: { id: String(itin.id) },
    });
    expect(res.status).toBe(404);
    // Row untouched: font still null, revision still the create value.
    const [row] = await db.select().from(itineraries).where(eq(itineraries.id, itin.id));
    expect(row.fontPairing).toBeNull();
  });

  it("missing Idempotency-Key → 400 like every other /api/m mutation", async () => {
    const itin = await makeItinerary();
    const res = await PATCH(req(itin.id, { fontPairing: "a" }, {}, ["Idempotency-Key"]), {
      params: { id: String(itin.id) },
    });
    expect(res.status).toBe(400);
    const row = await getItineraryById(itin.id);
    expect(row?.fontPairing).toBeNull();
  });

  it("missing/wrong Origin → 403", async () => {
    const itin = await makeItinerary();
    const noOrigin = await PATCH(req(itin.id, { fontPairing: "a" }, {}, ["Origin"]), {
      params: { id: String(itin.id) },
    });
    expect(noOrigin.status).toBe(403);
    const wrong = await PATCH(req(itin.id, { fontPairing: "a" }, { Origin: "https://evil.example" }), {
      params: { id: String(itin.id) },
    });
    expect(wrong.status).toBe(403);
    const row = await getItineraryById(itin.id);
    expect(row?.fontPairing).toBeNull();
  });

  it("valid PATCH still works: partial fields preserved, revision +1 on real change", async () => {
    const itin = await makeItinerary();
    const before = await getItineraryById(itin.id);
    const res = await PATCH(req(itin.id, { fontPairing: "b" }), {
      params: { id: String(itin.id) },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    const after = await getItineraryById(itin.id);
    expect(after?.fontPairing).toBe("b");
    // Untouched fields preserved (partial PATCH).
    expect(after?.themePreset).toBe(before?.themePreset);
    expect(after?.themePack).toBe(before?.themePack);
    expect(after?.timezone).toBe(before?.timezone);
    expect(after?.title).toBe(before?.title);
    expect(after?.revision).toBe((before?.revision ?? 0) + 1);
  });

  it("no-op PATCH (same value) → 200, revision unchanged", async () => {
    const itin = await makeItinerary();
    await PATCH(req(itin.id, { themePreset: "Desert" }), {
      params: { id: String(itin.id) },
    });
    const mid = await getItineraryById(itin.id);
    const res = await PATCH(req(itin.id, { themePreset: "Desert" }), {
      params: { id: String(itin.id) },
    });
    expect(res.status).toBe(200);
    const after = await getItineraryById(itin.id);
    expect(after?.revision).toBe(mid?.revision);
  });

  it("bad timezone still 400s and writes nothing", async () => {
    const itin = await makeItinerary();
    const before = await getItineraryById(itin.id);
    const res = await PATCH(req(itin.id, { timezone: "Not/AZone" }), {
      params: { id: String(itin.id) },
    });
    expect(res.status).toBe(400);
    const after = await getItineraryById(itin.id);
    expect(after?.timezone).toBe(before?.timezone);
    expect(after?.revision).toBe(before?.revision);
  });

  it("replay: same key + body returns the stored response, executes once", async () => {
    const itin = await makeItinerary();
    const before = await getItineraryById(itin.id);
    const key = crypto.randomUUID();
    usedKeys.push(key);

    const first = await PATCH(req(itin.id, { themePreset: "Alpine" }, { "Idempotency-Key": key }), {
      params: { id: String(itin.id) },
    });
    expect(first.status).toBe(200);
    expect(first.headers.get("Idempotency-Replayed")).toBeNull();

    const replay = await PATCH(req(itin.id, { themePreset: "Alpine" }, { "Idempotency-Key": key }), {
      params: { id: String(itin.id) },
    });
    expect(replay.status).toBe(200);
    expect(replay.headers.get("Idempotency-Replayed")).toBe("true");
    expect(await replay.json()).toEqual({ success: true });

    // Executed once: revision bumped exactly +1, not +2.
    const after = await getItineraryById(itin.id);
    expect(after?.revision).toBe((before?.revision ?? 0) + 1);
  });

  it("same key with a different body → 409 idempotency_conflict", async () => {
    const itin = await makeItinerary();
    const key = crypto.randomUUID();
    usedKeys.push(key);
    const first = await PATCH(req(itin.id, { themePreset: "Alpine" }, { "Idempotency-Key": key }), {
      params: { id: String(itin.id) },
    });
    expect(first.status).toBe(200);
    const conflict = await PATCH(req(itin.id, { themePreset: "Desert" }, { "Idempotency-Key": key }), {
      params: { id: String(itin.id) },
    });
    expect(conflict.status).toBe(409);
    const row = await getItineraryById(itin.id);
    expect(row?.themePreset).toBe("Alpine");
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): the theme composite forwards
// the actor into updateItinerary.
// ---------------------------------------------------------------------

describe("theme activity logging (Risky fix #47)", () => {
  it("updateItineraryThemeComposite with an actor logs the change", async () => {
    const { updateItineraryThemeComposite } = await import(
      "./itinerary-theme"
    );
    const [portal] = await createPortal({
      name: `Theme log test ${runId}-${Math.random()}`,
    });
    createdPortalIds.push(portal.id);
    const [itinerary] = await createItinerary(portal.id, "Theme log trip");
    createdItineraryIds.push(itinerary.id);

    await updateItineraryThemeComposite(
      itinerary.id,
      { themePreset: "Coastal" },
      { userId: 2, via: "m" }
    );

    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary"),
          eq(activityLog.entityId, itinerary.id)
        )
      );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({
      via: "m",
      changes: ["themePreset"],
    });
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "itinerary"),
          eq(activityLog.entityId, itinerary.id)
        )
      );
  });
});
