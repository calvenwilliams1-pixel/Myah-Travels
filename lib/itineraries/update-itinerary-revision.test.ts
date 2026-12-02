// @vitest-environment node
// Row-level itinerary revision bumps (bug-hunt pass2 R3, Risky worklist
// #7): the 0036 child-table triggers bump itineraries.revision on
// section/day/segment/stay/leg/block writes, but updateItinerary wrote
// the itineraries row itself (title, themePreset, fontPairing,
// timezone, themePack, themeArt) with no bump — so "updated since they
// last looked" never fired for look/title/timezone changes and a phone
// editor open across a desktop theme change never 409'd. updateItinerary
// now bumps revision +1 on a real change only; no-op saves (same values,
// empty patch) must not bump.
//
// Runs against the clone's real site.db with unique fixtures, cleaned
// up afterwards — same pattern as lib/tracking/index.test.ts and
// lib/auth/totp-enrollment.test.ts.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";

vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

// Mutable cookie jar standing in for next/headers cookies().
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () =>
      [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

import { db } from "@/lib/db";
import {
  idempotencyKeys,
  itineraries,
  portalItemViews,
  portalMembers,
  portals,
  sessions,
  users,
} from "@/drizzle/schema";
import { createPortal, addPortalMember } from "@/lib/portal";
import {
  createItinerary,
  createSection,
  getItineraryById,
  updateItinerary,
} from "@/lib/itineraries";
import { getMemberViewSummary, recordView } from "@/lib/tracking";
import { createSession, hashPassword } from "@/lib/auth";
import { PATCH as desktopPatch } from "@/app/api/itineraries/[id]/route";
import { PATCH as phoneThemePatch } from "@/app/api/m/itineraries/[id]/theme/route";

const runId = Date.now();
const createdPortalIds: number[] = [];
const createdItineraryIds: number[] = [];
const phoneIdemKeys: string[] = [];
let fixtureUserId: number;

beforeAll(async () => {
  const [user] = await db
    .insert(users)
    .values({
      username: `risky8-${runId}`,
      passwordHash: await hashPassword("risky8-fixture-password"),
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  fixtureUserId = user.id;
});

afterAll(async () => {
  if (phoneIdemKeys.length > 0) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, phoneIdemKeys));
  }
  await db.delete(sessions).where(eq(sessions.userId, fixtureUserId));
  await db.delete(users).where(eq(users.id, fixtureUserId));
  for (const id of createdPortalIds) {
    await db.delete(portalItemViews).where(eq(portalItemViews.portalId, id));
    await db.delete(portalMembers).where(eq(portalMembers.portalId, id));
  }
  for (const id of createdItineraryIds) {
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of createdPortalIds) {
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makeItinerary(title = `Risky8 trip ${runId}`) {
  const [portal] = await createPortal({ name: `Risky8 portal ${runId}` });
  createdPortalIds.push(portal.id);
  const [itin] = await createItinerary(portal.id, title);
  createdItineraryIds.push(itin.id);
  return { portal, itin };
}

async function revisionOf(id: number): Promise<number> {
  const row = await getItineraryById(id);
  if (!row) throw new Error(`itinerary ${id} gone`);
  return row.revision;
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// /api/m mutations require Origin (checked against SITE_URL) and an
// Idempotency-Key (Risky fix #27 brought the theme route in line).
process.env.SITE_URL = "https://mycaltravels.example.test";
function phoneJsonRequest(url: string, body: unknown): NextRequest {
  const key = crypto.randomUUID();
  phoneIdemKeys.push(key);
  return new NextRequest(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://mycaltravels.example.test",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });
}

describe("updateItinerary bumps revision on real row changes (R3)", () => {
  it("themePreset change bumps +1", async () => {
    const { itin } = await makeItinerary();
    const before = await revisionOf(itin.id);
    const [row] = await updateItinerary(itin.id, { themePreset: "Desert" });
    expect(row.revision).toBe(before + 1);
    expect(await revisionOf(itin.id)).toBe(before + 1);
  });

  it("title change bumps +1", async () => {
    const { itin } = await makeItinerary();
    const before = await revisionOf(itin.id);
    await updateItinerary(itin.id, { title: `Renamed ${runId}` });
    expect(await revisionOf(itin.id)).toBe(before + 1);
  });

  it("timezone change bumps +1", async () => {
    const { itin } = await makeItinerary();
    const before = await revisionOf(itin.id);
    await updateItinerary(itin.id, { timezone: "Asia/Tokyo" });
    expect(await revisionOf(itin.id)).toBe(before + 1);
  });

  it("fontPairing, themePack and themeArt changes bump", async () => {
    const { itin } = await makeItinerary();
    let expected = await revisionOf(itin.id);
    await updateItinerary(itin.id, { fontPairing: "b" });
    expect(await revisionOf(itin.id)).toBe(++expected);
    await updateItinerary(itin.id, { themePack: "japan" });
    expect(await revisionOf(itin.id)).toBe(++expected);
    await updateItinerary(itin.id, { themeArt: '{"v":1}' });
    expect(await revisionOf(itin.id)).toBe(++expected);
  });

  it("clearing a set field bumps; clearing again does not", async () => {
    const { itin } = await makeItinerary();
    await updateItinerary(itin.id, { themePreset: "Coastal" });
    const before = await revisionOf(itin.id);
    await updateItinerary(itin.id, { themePreset: null });
    expect(await revisionOf(itin.id)).toBe(before + 1);
    await updateItinerary(itin.id, { themePreset: null });
    expect(await revisionOf(itin.id)).toBe(before + 1);
  });

  it("no-op patch (same values) does not bump", async () => {
    const { itin } = await makeItinerary();
    await updateItinerary(itin.id, { themePreset: "Alpine" });
    const before = await revisionOf(itin.id);
    const [row] = await updateItinerary(itin.id, {
      themePreset: "Alpine",
      timezone: "America/Toronto",
      title: itin.title,
    });
    expect(row.revision).toBe(before);
    expect(await revisionOf(itin.id)).toBe(before);
  });

  it("empty patch does not bump", async () => {
    const { itin } = await makeItinerary();
    const before = await revisionOf(itin.id);
    await updateItinerary(itin.id, {});
    expect(await revisionOf(itin.id)).toBe(before);
  });

  it("child-table trigger bumps still work alongside row bumps", async () => {
    const { itin } = await makeItinerary();
    const before = await revisionOf(itin.id);
    await createSection(itin.id, { title: "Part one" });
    expect(await revisionOf(itin.id)).toBe(before + 1);
    await updateItinerary(itin.id, { themePreset: "Tropical" });
    expect(await revisionOf(itin.id)).toBe(before + 2);
  });

  it("a theme change now flags 'updated since they last looked'", async () => {
    const { portal, itin } = await makeItinerary();
    const members = await addPortalMember(
      portal.id,
      `risky8-${runId}@example.com`,
      "Risky Eight"
    );
    const member = members[0];
    await recordView({
      portalId: portal.id,
      memberId: member.id,
      itemKind: "itinerary",
      itemId: itin.id,
    });
    let summary = (await getMemberViewSummary(portal.id)).get(member.id);
    expect(summary?.itineraryUpdatedSinceView).toBe(false);

    await updateItinerary(itin.id, { themePreset: "Editorial" });
    summary = (await getMemberViewSummary(portal.id)).get(member.id);
    expect(summary?.itineraryUpdatedSinceView).toBe(true);
  });
});

describe("both surfaces bump through their routes (R3)", () => {
  it("desktop PATCH bumps and returns the bumped itineraryRevision", async () => {
    const { itin } = await makeItinerary();
    jar.clear();
    await createSession(fixtureUserId);
    const before = await revisionOf(itin.id);

    const res = await desktopPatch(
      jsonRequest(`http://localhost/api/itineraries/${itin.id}`, {
        themePreset: "Desert",
      }),
      { params: { id: String(itin.id) } }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.itineraryRevision).toBe(before + 1);
    expect(await revisionOf(itin.id)).toBe(before + 1);

    // Same value again: no spurious bump, revision reported unchanged.
    const res2 = await desktopPatch(
      jsonRequest(`http://localhost/api/itineraries/${itin.id}`, {
        themePreset: "Desert",
      }),
      { params: { id: String(itin.id) } }
    );
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.itineraryRevision).toBe(before + 1);
    expect(await revisionOf(itin.id)).toBe(before + 1);
  });

  it("phone theme PATCH bumps; repeat of the same value does not", async () => {
    const { itin } = await makeItinerary();
    jar.clear();
    await createSession(fixtureUserId);
    const before = await revisionOf(itin.id);

    const res = await phoneThemePatch(
      phoneJsonRequest(`http://localhost/api/m/itineraries/${itin.id}/theme`, {
        themePreset: "Alpine",
      }),
      { params: { id: String(itin.id) } }
    );
    expect(res.status).toBe(200);
    expect(await revisionOf(itin.id)).toBe(before + 1);

    const res2 = await phoneThemePatch(
      phoneJsonRequest(`http://localhost/api/m/itineraries/${itin.id}/theme`, {
        themePreset: "Alpine",
      }),
      { params: { id: String(itin.id) } }
    );
    expect(res2.status).toBe(200);
    expect(await revisionOf(itin.id)).toBe(before + 1);
  });

  it("a phone theme change makes a stale desktop save 409", async () => {
    const { itin } = await makeItinerary();
    jar.clear();
    await createSession(fixtureUserId);
    const stale = await revisionOf(itin.id);

    const phoneRes = await phoneThemePatch(
      phoneJsonRequest(`http://localhost/api/m/itineraries/${itin.id}/theme`, {
        timezone: "Asia/Tokyo",
      }),
      { params: { id: String(itin.id) } }
    );
    expect(phoneRes.status).toBe(200);

    const res = await desktopPatch(
      jsonRequest(`http://localhost/api/itineraries/${itin.id}`, {
        title: `Stale rename ${runId}`,
        expectedRevision: stale,
      }),
      { params: { id: String(itin.id) } }
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("stale_edit");
    expect(body.currentRevision).toBe(stale + 1);
  });
});
