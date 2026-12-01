import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hidden-serving-"));
process.env.UPLOADS_DIR = tmpRoot;

// Tier 1 (admin) is driven by getCurrentUser; tier 2 (portal
// member) by the portal-session cookie. Both mutable per test.
let adminUser: { id: number; username: string } | null = null;
let portalCookie = { name: "portal_session", value: "" };
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [portalCookie] }),
}));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getCurrentUser: async () => adminUser };
});

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let createPortal: typeof import("@/lib/portal").createPortal;
let addPortalMember: typeof import("@/lib/portal").addPortalMember;
let hashToken: typeof import("@/lib/portal").hashToken;
let portalSessionCookieName: typeof import("@/lib/portal").portalSessionCookieName;
let itinerariesLib: typeof import("@/lib/itineraries");
let processItineraryPhoto: typeof import("@/lib/itinerary-photos").processItineraryPhoto;
let mediaLib: typeof import("@/lib/media");
let uploadsGET: typeof import("@/app/api/uploads/[...path]/route").GET;
let eq: typeof import("drizzle-orm").eq;

const cleanup = {
  segmentIds: [] as number[],
  dayIds: [] as number[],
  sectionIds: [] as number[],
  itineraryIds: [] as number[],
  sessionIds: [] as string[],
  memberIds: [] as number[],
  portalIds: [] as number[],
  mediaIds: [] as number[],
  postIds: [] as number[],
};

const TAG = `hidden-serving-${Date.now()}`;

async function makeJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 40, g: 90, b: 160 } },
  })
    .jpeg()
    .toBuffer();
}

function fetchUpload(rel: string) {
  return uploadsGET(new NextRequest(`http://localhost/api/uploads/${rel}`), {
    params: { path: rel.split("/") },
  });
}

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  ({ createPortal, addPortalMember, hashToken, portalSessionCookieName } =
    await import("@/lib/portal"));
  itinerariesLib = await import("@/lib/itineraries");
  ({ processItineraryPhoto } = await import("@/lib/itinerary-photos"));
  mediaLib = await import("@/lib/media");
  ({ GET: uploadsGET } = await import("@/app/api/uploads/[...path]/route"));
  ({ eq } = await import("drizzle-orm"));
});

afterAll(async () => {
  for (const id of cleanup.segmentIds) {
    await db.delete(schema.itinerarySegments).where(eq(schema.itinerarySegments.id, id));
  }
  for (const id of cleanup.postIds) {
    await db.delete(schema.posts).where(eq(schema.posts.id, id));
  }
  for (const id of cleanup.dayIds) {
    await db.delete(schema.itineraryDays).where(eq(schema.itineraryDays.id, id));
  }
  for (const id of cleanup.sectionIds) {
    await db.delete(schema.itinerarySections).where(eq(schema.itinerarySections.id, id));
  }
  for (const id of cleanup.itineraryIds) {
    await db.delete(schema.itineraries).where(eq(schema.itineraries.id, id));
  }
  for (const id of cleanup.sessionIds) {
    await db.delete(schema.portalSessions).where(eq(schema.portalSessions.id, id));
  }
  for (const id of cleanup.memberIds) {
    await db.delete(schema.portalMembers).where(eq(schema.portalMembers.id, id));
  }
  for (const id of cleanup.portalIds) {
    await db.delete(schema.portals).where(eq(schema.portals.id, id));
  }
  for (const id of cleanup.mediaIds) {
    await db.delete(schema.media).where(eq(schema.media.id, id));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

/**
 * THE serving regression (media build, 2026-11-30): hiding a
 * photo soft-deletes its media row only. Every uploads tier must
 * keep serving the file exactly as before the hide.
 */
describe("hidden photos keep serving in all three tiers", () => {
  it("tier 2 (portal member via segment) + tier 1 (admin) + tier 3 (public post)", async () => {
    // Trip + portal member session.
    const [portal] = await createPortal({ name: `${TAG} portal` });
    cleanup.portalIds.push(portal.id);
    const [itinerary] = await itinerariesLib.createItinerary(portal.id, `${TAG} trip`);
    cleanup.itineraryIds.push(itinerary.id);
    const [section] = await itinerariesLib.createSection(itinerary.id, {
      title: "Main",
      startDate: "2027-03-04",
      endDate: "2027-03-10",
    });
    cleanup.sectionIds.push(section.id);
    const [day] = await itinerariesLib.createDay(section.id, {
      date: "2027-03-05",
      dayNumber: 1,
    });
    cleanup.dayIds.push(day.id);

    const memberRows = await addPortalMember(
      portal.id,
      `${TAG}@example.com`,
      "Serving Tester"
    );
    const member = memberRows[0];
    cleanup.memberIds.push(member.id);
    const rawToken = `test-token-${Date.now()}-${Math.random()}`;
    const sessionId = hashToken(rawToken);
    await db.insert(schema.portalSessions).values({
      id: sessionId,
      portalId: portal.id,
      memberId: member.id,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    cleanup.sessionIds.push(sessionId);
    portalCookie = { name: portalSessionCookieName(portal.id), value: rawToken };

    // Upload + attach to a segment + reference from a published post.
    const out = await processItineraryPhoto(await makeJpeg(), "serving.jpg", {
      kind: "segment:activity",
      label: "Serving fixture",
    });
    const row = await mediaLib.findMediaByPath(out.path);
    cleanup.mediaIds.push(row!.id);
    const [segment] = await itinerariesLib.createSegment(day.id, {
      type: "activity",
      title: "Serving fixture",
      imagePath: out.path,
    });
    cleanup.segmentIds.push(segment.id);

    const [post] = await db
      .insert(schema.posts)
      .values({
        title: `${TAG} post`,
        slug: `${TAG}-post`,
        status: "published",
        content: JSON.stringify([
          { type: "image", data: { url: `/api/uploads/${out.path}` } },
        ]),
      })
      .returning();
    cleanup.postIds.push(post.id);

    const thumbRel = out.path.replace(".webp", "-320.webp");

    // Baseline: all tiers serve before the hide.
    adminUser = null;
    expect((await fetchUpload(out.path)).status).toBe(200); // member (cookie set)

    // Hide the photo (media row soft-deleted; file untouched).
    await mediaLib.hideItineraryPhoto(row!.id);
    expect(fs.existsSync(path.join(tmpRoot, out.path))).toBe(true);

    // Tier 2 — portal member via the segment reference.
    adminUser = null;
    expect((await fetchUpload(out.path)).status).toBe(200);
    expect((await fetchUpload(thumbRel)).status).toBe(200);

    // Tier 3 — anonymous via the published post (no member cookie).
    portalCookie = { name: "portal_session", value: "" };
    expect((await fetchUpload(out.path)).status).toBe(200);
    expect((await fetchUpload(thumbRel)).status).toBe(200);

    // Tier 1 — admin session serves even unreferenced variants.
    adminUser = { id: 2, username: "dev" };
    expect((await fetchUpload(out.path)).status).toBe(200);
    adminUser = null;

    // And the picker no longer lists it.
    const list = await mediaLib.listItineraryPhotos({ limit: 48 });
    expect(list.items.some((i) => i.id === row!.id)).toBe(false);
  });
});
