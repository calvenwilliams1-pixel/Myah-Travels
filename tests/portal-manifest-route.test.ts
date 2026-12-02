// @vitest-environment node
// Risky fix (2026-12-02, bug-hunt pass1-pwa R7): the per-portal manifest
// declared scope/start_url with a trailing slash (/portal/<slug>/), but
// the canonical wall URL has none — Next 308-redirects the slash form
// away and every in-app link uses /portal/<slug>. Manifest scope
// matching is a string-prefix test, so the wall itself sat outside the
// installed app's scope: magic-link landings and "Back to wall" could
// exit the standalone window. The builder now emits the canonical
// no-slash form for id/scope/start_url (scope still prefix-covers the
// itinerary subpaths). These tests pin the route behaviour end to end:
// 404 without a session (fix #33's probe behaviour, kept), 200 with a
// member session, and scope arithmetic on the served JSON.
//
// Real DB + real route handler, tagged fixtures, cleaned up
// children-first — same pattern as tests/offline-ready-route.test.ts.

import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { randomBytes } from "crypto";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalMembers, portalSessions, portals } from "@/drizzle/schema";
import { addPortalMember, createPortal, hashToken } from "@/lib/portal";
import { GET } from "@/app/portal/[portalSlug]/manifest.webmanifest/route";

const { cookieJar } = vi.hoisted(() => ({
  cookieJar: [] as { name: string; value: string }[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieJar,
    get: (name: string) => cookieJar.find((c) => c.name === name),
  }),
}));

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const portalIds: number[] = [];
const memberIds: number[] = [];

afterAll(async () => {
  if (memberIds.length > 0) {
    await db.delete(portalSessions).where(inArray(portalSessions.memberId, memberIds));
  }
  if (portalIds.length > 0) {
    await db.delete(portalSessions).where(inArray(portalSessions.portalId, portalIds));
    await db.delete(portalMembers).where(inArray(portalMembers.portalId, portalIds));
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
});

beforeEach(() => {
  cookieJar.length = 0;
});

async function mintSession(portalId: number, memberId: number) {
  const raw = randomBytes(32).toString("base64url");
  await db.insert(portalSessions).values({
    id: hashToken(raw),
    portalId,
    memberId,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  return { name: `portal_session_${portalId}`, value: raw };
}

async function makePortalWithMember() {
  const tag = uniq();
  const [portal] = await createPortal({ name: `R7 manifest ${tag}` });
  portalIds.push(portal.id);
  const [member] = await addPortalMember(
    portal.id,
    `r7-manifest-${tag}@example.com`,
    "Manifest Tester"
  );
  memberIds.push(member.id);
  const cookie = await mintSession(portal.id, member.id);
  return { portal, member, cookie };
}

function getManifest(slug: string) {
  return GET(new Request(`http://localhost/portal/${slug}/manifest.webmanifest`), {
    params: { portalSlug: slug },
  });
}

describe("per-portal manifest route (pass1-pwa R7)", () => {
  it("returns 404 without a session", async () => {
    const { portal } = await makePortalWithMember();
    const res = await getManifest(portal.slug);
    expect(res.status).toBe(404);
  });

  it("returns 404 for a bogus slug even with a session cookie present", async () => {
    const { cookie } = await makePortalWithMember();
    cookieJar.push(cookie);
    const res = await getManifest(`no-such-portal-${uniq()}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 when the session belongs to a different portal", async () => {
    const a = await makePortalWithMember();
    const b = await makePortalWithMember();
    cookieJar.push(a.cookie);
    const res = await getManifest(b.portal.slug);
    expect(res.status).toBe(404);
  });

  it("serves a manifest whose scope covers the wall and itinerary URLs", async () => {
    const { portal, cookie } = await makePortalWithMember();
    cookieJar.push(cookie);
    const res = await getManifest(portal.slug);
    expect(res.status).toBe(200);
    const manifest = await res.json();
    const wall = `/portal/${portal.slug}`;
    expect(manifest.scope).toBe(wall);
    expect(wall.startsWith(manifest.scope)).toBe(true);
    expect(`${wall}/itinerary/1`.startsWith(manifest.scope)).toBe(true);
    expect(manifest.start_url.split("?")[0].startsWith(manifest.scope)).toBe(true);
    expect(manifest.start_url).toBe(`${wall}?source=pwa`);
    expect(manifest.id).toBe(wall);
  });

  it("gives each portal a distinct manifest id", async () => {
    const a = await makePortalWithMember();
    const b = await makePortalWithMember();
    cookieJar.push(a.cookie);
    const manifestA = await (await getManifest(a.portal.slug)).json();
    cookieJar.length = 0;
    cookieJar.push(b.cookie);
    const manifestB = await (await getManifest(b.portal.slug)).json();
    expect(manifestA.id).not.toBe(manifestB.id);
    expect(manifestA.scope).not.toBe(manifestB.scope);
  });
});
