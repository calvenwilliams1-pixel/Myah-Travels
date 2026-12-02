// @vitest-environment node
// Risky fix #33 (2026-12-02, bug-hunt pass1-pwa R4): the offline-ready
// beacon named no portal, so the route stamped whichever portal
// session cookie iterated first — a two-trip client's "trip B is
// saved offline" report could mark trip A ready (and B's itinerary
// revision sync was dropped because the itinerary doesn't belong to
// A). The beacon now carries the portalId of the portal whose cache
// verified, and the route stamps only a session for THAT portal
// (validatePortalSession still gates banned/removed/expired, so fix
// #32's removed state composes). A pre-fix cached client that sends
// no portalId stamps only when its valid sessions span exactly one
// portal (unambiguous); ambiguous legacy beacons stamp nothing
// rather than guessing. Always 204 — tracking never surfaces.
//
// Real DB + real route handler, tagged fixtures, cleaned up
// children-first (no FK cascades relied on) — same pattern as
// tests/uploads-route.test.ts.

import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomBytes } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  itineraries,
  portalItemViews,
  portalMembers,
  portalSessions,
  portals,
} from "@/drizzle/schema";
import {
  addPortalMember,
  banMember,
  createPortal,
  createPromoPortal,
  getPromoPortal,
  hashToken,
  removePortalMember,
} from "@/lib/portal";
import { POST } from "@/app/api/portal/offline-ready/route";

const { cookieJar, authState } = vi.hoisted(() => ({
  cookieJar: [] as { name: string; value: string }[],
  authState: { user: null as null | { id: number; username: string } },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieJar,
    get: (name: string) => cookieJar.find((c) => c.name === name),
  }),
}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getCurrentUser: async () => authState.user,
  };
});

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const portalIds: number[] = [];
const memberIds: number[] = [];

afterAll(async () => {
  if (memberIds.length > 0) {
    await db.delete(portalItemViews).where(inArray(portalItemViews.memberId, memberIds));
    await db.delete(portalSessions).where(inArray(portalSessions.memberId, memberIds));
  }
  if (portalIds.length > 0) {
    await db.delete(portalItemViews).where(inArray(portalItemViews.portalId, portalIds));
    await db.delete(portalSessions).where(inArray(portalSessions.portalId, portalIds));
    await db.delete(itineraries).where(inArray(itineraries.portalId, portalIds));
    await db.delete(portalMembers).where(inArray(portalMembers.portalId, portalIds));
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
});

beforeEach(() => {
  cookieJar.length = 0;
  authState.user = null;
});

async function mintSession(portalId: number, memberId: number, expiresAt?: string) {
  const raw = randomBytes(32).toString("base64url");
  await db.insert(portalSessions).values({
    id: hashToken(raw),
    portalId,
    memberId,
    expiresAt: expiresAt ?? new Date(Date.now() + 86_400_000).toISOString(),
  });
  return { name: `portal_session_${portalId}`, value: raw };
}

/** One client (same email) signed into two trip portals at once. */
async function makeTwoTripClient() {
  const tag = uniq();
  const email = `r4-two-trip-${tag}@example.com`;
  const [portalA] = await createPortal({ name: `R4 portal A ${tag}` });
  const [portalB] = await createPortal({ name: `R4 portal B ${tag}` });
  portalIds.push(portalA.id, portalB.id);
  const [memberA] = await addPortalMember(portalA.id, email, "Two Trip");
  const [memberB] = await addPortalMember(portalB.id, email, "Two Trip");
  memberIds.push(memberA.id, memberB.id);
  const cookieA = await mintSession(portalA.id, memberA.id);
  const cookieB = await mintSession(portalB.id, memberB.id);
  return { portalA, portalB, memberA, memberB, cookieA, cookieB };
}

async function post(body: unknown): Promise<number> {
  const req = new NextRequest("http://localhost/api/portal/offline-ready", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await POST(req);
  return res.status;
}

async function readyAt(memberId: number): Promise<string | null> {
  const rows = await db
    .select({ offlineReadyAt: portalMembers.offlineReadyAt })
    .from(portalMembers)
    .where(eq(portalMembers.id, memberId))
    .limit(1);
  return rows[0]?.offlineReadyAt ?? null;
}

async function clearReady(...ids: number[]) {
  for (const id of ids) {
    await db
      .update(portalMembers)
      .set({ offlineReadyAt: null })
      .where(eq(portalMembers.id, id));
  }
}

describe("offline-ready beacon portal binding (pwa R4)", () => {
  it("stamps the portal the beacon names, not the first cookie", async () => {
    const { portalA, portalB, memberA, memberB, cookieA, cookieB } =
      await makeTwoTripClient();

    // Trip A's cookie iterates first; the beacon is for trip B.
    cookieJar.push(cookieA, cookieB);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();
    expect(await readyAt(memberA.id)).toBeNull();

    // Reverse order, beacon for A: still only A.
    await clearReady(memberA.id, memberB.id);
    cookieJar.length = 0;
    cookieJar.push(cookieB, cookieA);
    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();
    expect(await readyAt(memberB.id)).toBeNull();
  });

  it("beacon naming a portal the caller has no session for stamps nothing", async () => {
    const { portalB, memberA, memberB, cookieA } = await makeTwoTripClient();

    cookieJar.push(cookieA);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberA.id)).toBeNull();
    expect(await readyAt(memberB.id)).toBeNull();
  });

  it("beacon naming a nonexistent portal stamps nothing", async () => {
    const { memberA, memberB, cookieA, cookieB } = await makeTwoTripClient();

    cookieJar.push(cookieA, cookieB);
    expect(await post({ portalId: 999999 })).toBe(204);
    expect(await readyAt(memberA.id)).toBeNull();
    expect(await readyAt(memberB.id)).toBeNull();
  });

  it("syncs the named portal's itinerary revision, leaving the other trip alone", async () => {
    const { portalA, portalB, memberA, memberB, cookieA, cookieB } =
      await makeTwoTripClient();
    const [itinB] = await db
      .insert(itineraries)
      .values({ portalId: portalB.id, title: "R4 trip B itinerary" })
      .returning({ id: itineraries.id, revision: itineraries.revision });

    cookieJar.push(cookieA, cookieB);
    expect(
      await post({ portalId: portalB.id, itineraryId: itinB.id, revision: itinB.revision })
    ).toBe(204);

    expect(await readyAt(memberB.id)).not.toBeNull();
    expect(await readyAt(memberA.id)).toBeNull();
    const viewsB = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, memberB.id));
    expect(viewsB).toHaveLength(1);
    expect(viewsB[0].portalId).toBe(portalB.id);
    expect(viewsB[0].lastSeenVersion).toBe(itinB.revision);
    const viewsA = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, memberA.id));
    expect(viewsA).toHaveLength(0);
    expect(portalA.id).not.toBe(portalB.id);
  });

  it("banned member's beacon stamps nothing (Pause = ban)", async () => {
    const { portalB, memberB, cookieB } = await makeTwoTripClient();
    await banMember(memberB.id, "r4 test");

    cookieJar.push(cookieB);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberB.id)).toBeNull();
  });

  it("removed member's beacon stamps nothing (fix #32 removed state)", async () => {
    const { portalB, memberB, cookieB } = await makeTwoTripClient();
    // Session row is kept on removal (fix #32) — the cookie still
    // resolves, but validatePortalSession must keep rejecting it.
    await removePortalMember(memberB.id);

    cookieJar.push(cookieB);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberB.id)).toBeNull();
  });

  it("expired session stamps nothing", async () => {
    const tag = uniq();
    const [portal] = await createPortal({ name: `R4 expired ${tag}` });
    portalIds.push(portal.id);
    const [member] = await addPortalMember(portal.id, `r4-exp-${tag}@example.com`);
    memberIds.push(member.id);
    const cookie = await mintSession(
      portal.id,
      member.id,
      new Date(Date.now() - 86_400_000).toISOString()
    );

    cookieJar.push(cookie);
    expect(await post({ portalId: portal.id })).toBe(204);
    expect(await readyAt(member.id)).toBeNull();
  });

  it("no session stamps nothing", async () => {
    const { portalA, memberA } = await makeTwoTripClient();

    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await readyAt(memberA.id)).toBeNull();
  });

  it("admin session never stamps", async () => {
    const { portalA, memberA, cookieA } = await makeTwoTripClient();
    authState.user = { id: 2, username: "dev" };

    cookieJar.push(cookieA);
    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await readyAt(memberA.id)).toBeNull();
  });

  it("legacy beacon without portalId stamps the only signed-in portal", async () => {
    const { memberA, cookieA } = await makeTwoTripClient();

    cookieJar.push(cookieA);
    expect(await post({})).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();
  });

  it("legacy beacon without portalId stamps nothing when two portals are ambiguous", async () => {
    const { memberA, memberB, cookieA, cookieB } = await makeTwoTripClient();

    cookieJar.push(cookieA, cookieB);
    expect(await post({})).toBe(204);
    expect(await readyAt(memberA.id)).toBeNull();
    expect(await readyAt(memberB.id)).toBeNull();
  });

  it("promo portal never stamps", async () => {
    await createPromoPortal();
    const promo = await getPromoPortal();
    expect(promo).not.toBeNull();
    const [member] = await addPortalMember(
      promo!.id,
      `r4-promo-${uniq()}@example.com`
    );
    memberIds.push(member.id);
    const cookie = await mintSession(promo!.id, member.id);

    cookieJar.push(cookie);
    expect(await post({ portalId: promo!.id })).toBe(204);
    expect(await readyAt(member.id)).toBeNull();
    // Clean up only the test member + session — the promo portal
    // itself may be the real one in this database.
    await db.delete(portalSessions).where(eq(portalSessions.memberId, member.id));
    await db.delete(portalMembers).where(eq(portalMembers.id, member.id));
  });
});

// Risky fix #34 (worklist #33, bug-hunt pass1-pwa R11): "Remove from
// this device" must stick, and the server must stop showing the
// member as offline-ready once they remove the trip. The removal
// report rides the same beacon endpoint as
// { portalId, offlineReady: false } under the same session binding.
describe("offline-ready removal report (pwa R11)", () => {
  it("clears only the named portal's stamp", async () => {
    const { portalA, portalB, memberA, memberB, cookieA, cookieB } =
      await makeTwoTripClient();

    cookieJar.push(cookieA, cookieB);
    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();
    expect(await readyAt(memberB.id)).not.toBeNull();

    // Trip B removed from the device: B clears, A untouched.
    expect(await post({ portalId: portalB.id, offlineReady: false })).toBe(204);
    expect(await readyAt(memberB.id)).toBeNull();
    expect(await readyAt(memberA.id)).not.toBeNull();
  });

  it("a later ready beacon stamps again (explicit re-enable)", async () => {
    const { portalB, memberB, cookieB } = await makeTwoTripClient();

    cookieJar.push(cookieB);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await post({ portalId: portalB.id, offlineReady: false })).toBe(204);
    expect(await readyAt(memberB.id)).toBeNull();
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();
  });

  it("removal report naming a portal with no session clears nothing", async () => {
    const { portalA, portalB, memberA, memberB, cookieA, cookieB } =
      await makeTwoTripClient();

    cookieJar.push(cookieA, cookieB);
    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await post({ portalId: portalB.id })).toBe(204);

    cookieJar.length = 0;
    cookieJar.push(cookieA);
    expect(await post({ portalId: portalB.id, offlineReady: false })).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();
    expect(await readyAt(memberB.id)).not.toBeNull();
  });

  it("only the literal false clears — other values still stamp", async () => {
    const { portalB, memberB, cookieB } = await makeTwoTripClient();

    cookieJar.push(cookieB);
    expect(await post({ portalId: portalB.id, offlineReady: "false" })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();

    await clearReady(memberB.id);
    expect(await post({ portalId: portalB.id, offlineReady: true })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();

    await clearReady(memberB.id);
    expect(await post({ portalId: portalB.id, offlineReady: 0 })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();
  });

  it("admin session never clears", async () => {
    const { portalA, memberA, cookieA } = await makeTwoTripClient();

    cookieJar.push(cookieA);
    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();

    authState.user = { id: 2, username: "dev" };
    expect(await post({ portalId: portalA.id, offlineReady: false })).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();
  });

  it("banned member's removal report clears nothing (session gate)", async () => {
    const { portalB, memberB, cookieB } = await makeTwoTripClient();

    cookieJar.push(cookieB);
    expect(await post({ portalId: portalB.id })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();

    await banMember(memberB.id, "r11 test");
    expect(await post({ portalId: portalB.id, offlineReady: false })).toBe(204);
    expect(await readyAt(memberB.id)).not.toBeNull();
  });

  it("legacy removal report without portalId clears nothing when ambiguous", async () => {
    const { portalA, portalB, memberA, memberB, cookieA, cookieB } =
      await makeTwoTripClient();

    cookieJar.push(cookieA, cookieB);
    expect(await post({ portalId: portalA.id })).toBe(204);
    expect(await post({ portalId: portalB.id })).toBe(204);

    expect(await post({ offlineReady: false })).toBe(204);
    expect(await readyAt(memberA.id)).not.toBeNull();
    expect(await readyAt(memberB.id)).not.toBeNull();
  });
});
