// @vitest-environment node
// Wiring audit B2 (2026-11-30): signed-in portal clients got 403 on
// public blog photos — the uploads route's public-content tier only
// ran when no portal session cookie was present. The public check now
// runs for every non-admin; portal-private files stay gated behind
// membership of the owning portal. Real DB + real files, tagged
// fixtures, cleaned up children-first (no FK cascades).
//
// Bugfix slice A (2026-12-02): custom portal hero photos (pass-1 B1)
// and itinerary image-block photos (pass-4 B1) 403'd for the portal's
// own clients — the route had no hero tier and no itinerary-blocks
// tier. Both tiers now authorize a member of the owning portal,
// matching the segment/stay tier's ownership rule.
//
// Risky fix #5 (2026-12-02, pass1-r1 R4): the wall + library portal
// tiers authorized with LIKE '%<rel>' — "some attached path ends with
// the requested string" — so unattached files whose names were a
// suffix of (or _/%-wildcard-matched) an attached path served to that
// portal's members. Both tiers now match the exact stored forms
// (bare + /api/uploads/-prefixed), like the slice-A block tier.
//
// Consensus A (2026-12-03, pass1-r1 R1/R2 + pass1-pwa R1/R3): Hide
// and Pause are private. Hidden wall/library files 403 for members
// (all referencing rows checked — a visible row still grants),
// paused portals' sessions no longer validate (files + beacons
// stop), hidden itineraries' photos stop serving, and document
// navigations to denied files get a friendly page. Pinned below.
//
// Risky fix #6 (2026-12-02, pass1-r1 R3): the itinerary tiers
// (segment/stay card photos + image-block photos) joined itineraries
// on portal_id only, so a soft-deleted trip's photos kept serving to
// portal members by direct URL even though the wall renders the item
// as missing. All three tiers now require itineraries.deletedAt IS
// NULL; restoring the itinerary serves again. The deliberate
// media.deleted_at non-check is untouched (pinned below and in
// lib/media/hidden-serving.test.ts), as is the portal-scoped hero
// tier and Hide semantics.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  contentLibrary,
  itineraries,
  itineraryBlocks,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraryStays,
  media,
  portalItems,
  portalMembers,
  portalSessions,
  portals,
  posts,
} from "@/drizzle/schema";
import { createPortal, hashToken } from "@/lib/portal";
import { GET } from "@/app/api/uploads/[...path]/route";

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
const TAG = uniq();

const UPLOADS_DIR = path.join(process.cwd(), "data", "uploads");
const PUBLIC_REL = `itinerary-photos/auditfix-public-${TAG}.webp`;
const PRIVATE_REL = `itinerary-photos/auditfix-private-${TAG}.webp`;
const OWN_REL = `itinerary-photos/auditfix-own-${TAG}.webp`;
const UNREF_REL = `itinerary-photos/auditfix-unref-${TAG}.webp`;
// Slice A fixtures: portal hero photos + itinerary image-block photos.
const HERO_A_REL = `itinerary-photos/auditfix-hero-a-${TAG}.webp`;
const HERO_A_VARIANT_REL = `itinerary-photos/auditfix-hero-a-${TAG}-1100.webp`;
const HERO_B_REL = `portal-hero/auditfix-hero-b-${TAG}.webp`;
const BLOCK_A_REL = `itinerary/auditfix-block-a-${TAG}.webp`;
const BLOCK_B_REL = `itinerary/auditfix-block-b-${TAG}.webp`;
// Risky #6 (R3) fixtures: segment + stay card photos on itinerary A.
const SEG_A_REL = `itinerary-photos/auditfix-seg-a-${TAG}.webp`;
const STAY_A_REL = `itinerary-photos/auditfix-stay-a-${TAG}.webp`;
// Risky #5 (R4) fixtures: attached files + unattached name collisions.
// Attached deep file lives in a subfolder; the unattached suffix file
// sits at the uploads root with the same basename. The _ and % files
// exist on disk but are attached nowhere.
const R4_DIR = `portal-wall/r4-${TAG}`;
const R4_DEEP_REL = `${R4_DIR}/sub/deep-${TAG}.txt`;
const R4_SUFFIX_REL = `deep-${TAG}.txt`;
const R4_AB_REL = `${R4_DIR}/ab.txt`;
const R4_UNDERSCORE_REL = `${R4_DIR}/a_.txt`;
const R4_PERCENT_REL = `${R4_DIR}/%deep-${TAG}.txt`;
const R4_PREFIXED_REL = `${R4_DIR}/prefixed.txt`;
const R4_HIDDEN_REL = `${R4_DIR}/hidden.txt`;
const R4_LIB_DIR = `library/r4-${TAG}`;
const R4_LIB_REL = `${R4_LIB_DIR}/sub/libdeep-${TAG}.txt`;
const R4_LIB_SUFFIX_REL = `libdeep-${TAG}.txt`;
const R4_LIB_PREFIXED_REL = `${R4_LIB_DIR}/libprefixed.txt`;
// Consensus A fixture: one file referenced by a hidden wall row AND
// a visible wall row on the same portal (shared file_path case).
const A_SHARED_REL = `${R4_DIR}/shared-${TAG}.txt`;
const ALL_RELS = [
  PUBLIC_REL,
  PRIVATE_REL,
  OWN_REL,
  UNREF_REL,
  HERO_A_REL,
  HERO_A_VARIANT_REL,
  HERO_B_REL,
  BLOCK_A_REL,
  BLOCK_B_REL,
  SEG_A_REL,
  STAY_A_REL,
  R4_DEEP_REL,
  R4_SUFFIX_REL,
  R4_AB_REL,
  R4_UNDERSCORE_REL,
  R4_PERCENT_REL,
  R4_PREFIXED_REL,
  R4_HIDDEN_REL,
  R4_LIB_REL,
  R4_LIB_SUFFIX_REL,
  R4_LIB_PREFIXED_REL,
  A_SHARED_REL,
];

let portalAId = 0; // the member's portal
let portalBId = 0; // someone else's portal
let memberId = 0;
let memberBId = 0;
let postId = 0;
let itineraryAId = 0;
let itineraryBId = 0;
let sectionAId = 0;
let sectionBId = 0;
let dayAId = 0;
let dayBId = 0;
let blockAId = 0;
let blockBId = 0;
let segmentAId = 0;
let stayAId = 0;
let mediaSegId = 0;
let libraryBareId = 0;
let libraryPrefixedId = 0;
let sharedVisibleItemId = 0;
let sharedHiddenItemId = 0;
let itinWallItemIds: number[] = [];
let memberCookie: { name: string; value: string };
let memberBCookie: { name: string; value: string };

async function getFile(
  rel: string,
  cookies: { name: string; value: string }[]
): Promise<number> {
  cookieJar.length = 0;
  cookieJar.push(...cookies);
  const req = new NextRequest(`http://localhost/api/uploads/${rel}`);
  const res = await GET(req, { params: { path: rel.split("/") } });
  await res.arrayBuffer();
  return res.status;
}

async function getFileCacheControl(
  rel: string,
  cookies: { name: string; value: string }[]
): Promise<{ status: number; cacheControl: string | null }> {
  cookieJar.length = 0;
  cookieJar.push(...cookies);
  const req = new NextRequest(`http://localhost/api/uploads/${rel}`);
  const res = await GET(req, { params: { path: rel.split("/") } });
  await res.arrayBuffer();
  return { status: res.status, cacheControl: res.headers.get("Cache-Control") };
}

async function getFileResponse(
  rel: string,
  cookies: { name: string; value: string }[],
  headers: Record<string, string> = {}
): Promise<Response> {
  cookieJar.length = 0;
  cookieJar.push(...cookies);
  const req = new NextRequest(`http://localhost/api/uploads/${rel}`, { headers });
  return GET(req, { params: { path: rel.split("/") } });
}

beforeAll(async () => {
  // Files on disk (bytes don't matter; the route serves by extension).
  for (const dir of ["itinerary-photos", "portal-hero", "itinerary"]) {
    fs.mkdirSync(path.join(UPLOADS_DIR, dir), { recursive: true });
  }
  for (const rel of ALL_RELS) {
    const abs = path.join(UPLOADS_DIR, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, Buffer.from("auditfix-fixture"));
  }

  // Hero A stored bare-relative (the phone/desktop pick form); hero B
  // stored /api/uploads/-prefixed (the pasted form) — both must serve.
  const [portalA] = await createPortal({
    name: `Auditfix A ${TAG}`,
    heroImage: HERO_A_REL,
  });
  const [portalB] = await createPortal({
    name: `Auditfix B ${TAG}`,
    heroImage: `/api/uploads/${HERO_B_REL}`,
  });
  portalAId = portalA.id;
  portalBId = portalB.id;

  const email = `auditfix-member-${TAG}@example.com`;
  await db.insert(portalMembers).values({
    portalId: portalAId,
    email,
    name: "Auditfix Member",
    status: "active",
  });
  const [member] = await db
    .select({ id: portalMembers.id })
    .from(portalMembers)
    .where(eq(portalMembers.email, email))
    .limit(1);
  memberId = member.id;

  const raw = randomBytes(32).toString("base64url");
  await db.insert(portalSessions).values({
    id: hashToken(raw),
    portalId: portalAId,
    memberId,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  memberCookie = { name: `portal_session_${portalAId}`, value: raw };

  // Member of portal B (the "other portal" caller for slice A tiers).
  const emailB = `auditfix-member-b-${TAG}@example.com`;
  await db.insert(portalMembers).values({
    portalId: portalBId,
    email: emailB,
    name: "Auditfix Member B",
    status: "active",
  });
  const [memberB] = await db
    .select({ id: portalMembers.id })
    .from(portalMembers)
    .where(eq(portalMembers.email, emailB))
    .limit(1);
  memberBId = memberB.id;

  const rawB = randomBytes(32).toString("base64url");
  await db.insert(portalSessions).values({
    id: hashToken(rawB),
    portalId: portalBId,
    memberId: memberBId,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  memberBCookie = { name: `portal_session_${portalBId}`, value: rawB };

  // Published post referencing the public file (block JSON needle).
  const slug = `auditfix-post-${TAG}`;
  await db.insert(posts).values({
    title: `Auditfix post ${TAG}`,
    slug,
    content: JSON.stringify({
      blocks: [
        {
          id: "g",
          type: "gallery",
          data: { images: [{ url: `/api/uploads/${PUBLIC_REL}`, caption: "" }] },
        },
      ],
    }),
    status: "published",
  });
  const [post] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.slug, slug))
    .limit(1);
  postId = post.id;

  // Private file attached to portal B only; own file attached to A.
  await db.insert(portalItems).values({
    portalId: portalBId,
    sourceType: "portal_specific",
    title: `Auditfix private ${TAG}`,
    type: "image",
    category: "document",
    filePath: PRIVATE_REL,
    isVisible: true,
  });
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "portal_specific",
    title: `Auditfix own ${TAG}`,
    type: "image",
    category: "document",
    filePath: OWN_REL,
    isVisible: true,
  });

  // Risky #5 (R4): wall attachments for portal A in both stored forms
  // (bare + /api/uploads/-prefixed), one hidden; library attachments
  // in both stored forms. The suffix/_/% collision files are on disk
  // only — attached nowhere.
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "portal_specific",
    title: `R4 deep ${TAG}`,
    type: "pdf",
    filePath: R4_DEEP_REL,
    isVisible: true,
  });
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "portal_specific",
    title: `R4 ab ${TAG}`,
    type: "pdf",
    filePath: R4_AB_REL,
    isVisible: true,
  });
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "portal_specific",
    title: `R4 prefixed ${TAG}`,
    type: "pdf",
    filePath: `/api/uploads/${R4_PREFIXED_REL}`,
    isVisible: true,
  });
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "portal_specific",
    title: `R4 hidden ${TAG}`,
    type: "pdf",
    filePath: R4_HIDDEN_REL,
    isVisible: false,
  });
  // Consensus A: the same file attached twice on portal A — once
  // hidden, once visible. The visible row must keep granting.
  const [sharedVisible] = await db
    .insert(portalItems)
    .values({
      portalId: portalAId,
      sourceType: "portal_specific",
      title: `A shared visible ${TAG}`,
      type: "pdf",
      filePath: A_SHARED_REL,
      isVisible: true,
    })
    .returning({ id: portalItems.id });
  sharedVisibleItemId = sharedVisible.id;
  const [sharedHidden] = await db
    .insert(portalItems)
    .values({
      portalId: portalAId,
      sourceType: "portal_specific",
      title: `A shared hidden ${TAG}`,
      type: "pdf",
      filePath: A_SHARED_REL,
      isVisible: false,
    })
    .returning({ id: portalItems.id });
  sharedHiddenItemId = sharedHidden.id;
  const [libBare] = await db
    .insert(contentLibrary)
    .values({ title: `R4 lib bare ${TAG}`, type: "pdf", filePath: R4_LIB_REL })
    .returning({ id: contentLibrary.id });
  libraryBareId = libBare.id;
  const [libPrefixed] = await db
    .insert(contentLibrary)
    .values({
      title: `R4 lib prefixed ${TAG}`,
      type: "pdf",
      filePath: `/api/uploads/${R4_LIB_PREFIXED_REL}`,
    })
    .returning({ id: contentLibrary.id });
  libraryPrefixedId = libPrefixed.id;
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "library",
    contentLibraryId: libraryBareId,
    title: `R4 lib item bare ${TAG}`,
    type: "pdf",
    isVisible: true,
  });
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "library",
    contentLibraryId: libraryPrefixedId,
    title: `R4 lib item prefixed ${TAG}`,
    type: "pdf",
    isVisible: true,
  });

  // Slice A: one itinerary per portal, each with an image block.
  // Block A stores the prefixed form (desktop editor); block B the
  // bare form — both must serve to their own portal's members only.
  const [itinA] = await db
    .insert(itineraries)
    .values({ portalId: portalAId, title: `Auditfix trip A ${TAG}` })
    .returning({ id: itineraries.id });
  itineraryAId = itinA.id;
  const [itinB] = await db
    .insert(itineraries)
    .values({ portalId: portalBId, title: `Auditfix trip B ${TAG}` })
    .returning({ id: itineraries.id });
  itineraryBId = itinB.id;

  // Consensus A: wall rows for itinerary A (all three views,
  // visible) so the Hide tests can flip them. Itinerary B stays
  // wall-less on purpose — its photos keep the pre-A behaviour.
  for (const sourceType of ["itinerary", "itinerary_glance", "itinerary_today"]) {
    const [wallRow] = await db
      .insert(portalItems)
      .values({
        portalId: portalAId,
        sourceType,
        itineraryId: itineraryAId,
        title: `A wall ${sourceType} ${TAG}`,
        isVisible: true,
      })
      .returning({ id: portalItems.id });
    itinWallItemIds.push(wallRow.id);
  }

  const [secA] = await db
    .insert(itinerarySections)
    .values({ itineraryId: itineraryAId, title: `Auditfix section A ${TAG}` })
    .returning({ id: itinerarySections.id });
  sectionAId = secA.id;
  const [secB] = await db
    .insert(itinerarySections)
    .values({ itineraryId: itineraryBId, title: `Auditfix section B ${TAG}` })
    .returning({ id: itinerarySections.id });
  sectionBId = secB.id;

  const [dayA] = await db
    .insert(itineraryDays)
    .values({ sectionId: sectionAId, date: "2027-05-01", dayNumber: 1 })
    .returning({ id: itineraryDays.id });
  dayAId = dayA.id;
  const [dayB] = await db
    .insert(itineraryDays)
    .values({ sectionId: sectionBId, date: "2027-05-01", dayNumber: 1 })
    .returning({ id: itineraryDays.id });
  dayBId = dayB.id;

  const [blockA] = await db
    .insert(itineraryBlocks)
    .values({
      itineraryId: itineraryAId,
      dayId: dayAId,
      blockType: "image",
      slot: "after-morning",
      imageUrl: `/api/uploads/${BLOCK_A_REL}`,
    })
    .returning({ id: itineraryBlocks.id });
  blockAId = blockA.id;
  const [blockB] = await db
    .insert(itineraryBlocks)
    .values({
      itineraryId: itineraryBId,
      dayId: dayBId,
      blockType: "image",
      slot: "after-morning",
      imageUrl: BLOCK_B_REL,
    })
    .returning({ id: itineraryBlocks.id });
  blockBId = blockB.id;

  // Risky #6 (R3): segment + stay card photos on itinerary A, plus a
  // soft-deleted media row for the segment photo (the route must keep
  // serving it while the itinerary is live — deliberate non-check).
  const [segmentA] = await db
    .insert(itinerarySegments)
    .values({
      dayId: dayAId,
      type: "activity",
      title: `Auditfix segment A ${TAG}`,
      imagePath: SEG_A_REL,
    })
    .returning({ id: itinerarySegments.id });
  segmentAId = segmentA.id;
  const [stayA] = await db
    .insert(itineraryStays)
    .values({
      sectionId: sectionAId,
      hotelName: `Auditfix hotel A ${TAG}`,
      checkInDate: "2027-05-01",
      checkOutDate: "2027-05-03",
      imagePath: STAY_A_REL,
    })
    .returning({ id: itineraryStays.id });
  stayAId = stayA.id;
  const [mediaSeg] = await db
    .insert(media)
    .values({
      filePath: SEG_A_REL,
      deletedAt: new Date().toISOString(),
    })
    .returning({ id: media.id });
  mediaSegId = mediaSeg.id;
});

afterAll(async () => {
  await db.delete(media).where(eq(media.id, mediaSegId));
  await db.delete(itinerarySegments).where(eq(itinerarySegments.id, segmentAId));
  await db.delete(itineraryStays).where(eq(itineraryStays.id, stayAId));
  await db.delete(itineraryBlocks).where(eq(itineraryBlocks.id, blockAId));
  await db.delete(itineraryBlocks).where(eq(itineraryBlocks.id, blockBId));
  await db.delete(itineraryDays).where(eq(itineraryDays.id, dayAId));
  await db.delete(itineraryDays).where(eq(itineraryDays.id, dayBId));
  await db.delete(itinerarySections).where(eq(itinerarySections.id, sectionAId));
  await db.delete(itinerarySections).where(eq(itinerarySections.id, sectionBId));
  await db.delete(itineraries).where(eq(itineraries.id, itineraryAId));
  await db.delete(itineraries).where(eq(itineraries.id, itineraryBId));
  await db.delete(portalSessions).where(eq(portalSessions.memberId, memberId));
  await db.delete(portalSessions).where(eq(portalSessions.memberId, memberBId));
  await db.delete(portalItems).where(eq(portalItems.portalId, portalAId));
  await db.delete(portalItems).where(eq(portalItems.portalId, portalBId));
  await db.delete(contentLibrary).where(eq(contentLibrary.id, libraryBareId));
  await db.delete(contentLibrary).where(eq(contentLibrary.id, libraryPrefixedId));
  await db.delete(portalMembers).where(eq(portalMembers.id, memberId));
  await db.delete(portalMembers).where(eq(portalMembers.id, memberBId));
  await db.delete(posts).where(eq(posts.id, postId));
  await db.delete(portals).where(eq(portals.id, portalAId));
  await db.delete(portals).where(eq(portals.id, portalBId));
  for (const rel of ALL_RELS) {
    fs.rmSync(path.join(UPLOADS_DIR, rel), { force: true });
  }
  fs.rmSync(path.join(UPLOADS_DIR, R4_DIR), { recursive: true, force: true });
  fs.rmSync(path.join(UPLOADS_DIR, R4_LIB_DIR), { recursive: true, force: true });
});

describe("uploads route public tier with portal session (audit B2)", () => {
  it("anonymous GET of a published-post photo is 200 (unchanged)", async () => {
    expect(await getFile(PUBLIC_REL, [])).toBe(200);
  });

  it("portal member GET of a published-post photo is 200 (B2 fix)", async () => {
    expect(await getFile(PUBLIC_REL, [memberCookie])).toBe(200);
  });

  it("portal member GET of another portal's private file is 403 (tier intact)", async () => {
    expect(await getFile(PRIVATE_REL, [memberCookie])).toBe(403);
  });

  it("portal member GET of their own portal's file is 200", async () => {
    expect(await getFile(OWN_REL, [memberCookie])).toBe(200);
  });

  it("anonymous GET of a portal-private file is 401", async () => {
    expect(await getFile(PRIVATE_REL, [])).toBe(401);
  });

  it("anonymous GET of an unreferenced file is 401 (unchanged)", async () => {
    expect(await getFile(UNREF_REL, [])).toBe(401);
  });

  it("portal member GET of an unreferenced file is 403 (unchanged)", async () => {
    expect(await getFile(UNREF_REL, [memberCookie])).toBe(403);
  });
});

describe("uploads route hero + itinerary-block tiers (slice A)", () => {
  it("own-portal member GET of the portal hero photo is 200 (pass-1 B1)", async () => {
    expect(await getFile(HERO_A_REL, [memberCookie])).toBe(200);
  });

  it("own-portal member GET of a hero variant is 200", async () => {
    expect(await getFile(HERO_A_VARIANT_REL, [memberCookie])).toBe(200);
  });

  it("other-portal member GET of the hero photo is 403", async () => {
    expect(await getFile(HERO_A_REL, [memberBCookie])).toBe(403);
  });

  it("anonymous GET of the hero photo is 401", async () => {
    expect(await getFile(HERO_A_REL, [])).toBe(401);
  });

  it("prefixed stored hero form serves its own member (200) and denies others (403)", async () => {
    expect(await getFile(HERO_B_REL, [memberBCookie])).toBe(200);
    expect(await getFile(HERO_B_REL, [memberCookie])).toBe(403);
  });

  it("own-portal member GET of an itinerary image-block photo is 200 (pass-4 B1)", async () => {
    expect(await getFile(BLOCK_A_REL, [memberCookie])).toBe(200);
  });

  it("other-portal member GET of a block photo is 403", async () => {
    expect(await getFile(BLOCK_A_REL, [memberBCookie])).toBe(403);
  });

  it("anonymous GET of a block photo is 401", async () => {
    expect(await getFile(BLOCK_A_REL, [])).toBe(401);
  });

  it("bare stored block form serves its own member (200) and denies others (403)", async () => {
    expect(await getFile(BLOCK_B_REL, [memberBCookie])).toBe(200);
    expect(await getFile(BLOCK_B_REL, [memberCookie])).toBe(403);
  });
});

describe("uploads route Cache-Control (slice E: SW is the offline gate)", () => {
  it("portal-gated photo is no-store for its own member", async () => {
    const { status, cacheControl } = await getFileCacheControl(OWN_REL, [memberCookie]);
    expect(status).toBe(200);
    expect(cacheControl).toBe("private, no-store");
  });

  it("public photo keeps the long immutable cache for anonymous visitors", async () => {
    const { status, cacheControl } = await getFileCacheControl(PUBLIC_REL, []);
    expect(status).toBe(200);
    expect(cacheControl).toBe("private, max-age=31536000, immutable");
  });

  it("public photo stays cacheable when a portal member fetches it", async () => {
    const { status, cacheControl } = await getFileCacheControl(PUBLIC_REL, [memberCookie]);
    expect(status).toBe(200);
    expect(cacheControl).toBe("private, max-age=31536000, immutable");
  });
});

describe("uploads route exact-file identity (risky #5, pass1-r1 R4)", () => {
  it("exact attached file, bare stored form, serves its member (200)", async () => {
    expect(await getFile(R4_DEEP_REL, [memberCookie])).toBe(200);
  });

  it("exact attached file, /api/uploads/-prefixed stored form, serves its member (200)", async () => {
    expect(await getFile(R4_PREFIXED_REL, [memberCookie])).toBe(200);
  });

  it("exact library attachment serves its member in both stored forms (200)", async () => {
    expect(await getFile(R4_LIB_REL, [memberCookie])).toBe(200);
    expect(await getFile(R4_LIB_PREFIXED_REL, [memberCookie])).toBe(200);
  });

  it("suffix collision denied: unattached basename of an attached deep file is 403 (wall tier)", async () => {
    expect(await getFile(R4_SUFFIX_REL, [memberCookie])).toBe(403);
  });

  it("suffix collision denied: unattached basename of an attached library file is 403 (library tier)", async () => {
    expect(await getFile(R4_LIB_SUFFIX_REL, [memberCookie])).toBe(403);
  });

  it("underscore wildcard denied: a_.txt does not match attached ab.txt (403)", async () => {
    expect(await getFile(R4_AB_REL, [memberCookie])).toBe(200);
    expect(await getFile(R4_UNDERSCORE_REL, [memberCookie])).toBe(403);
  });

  it("percent wildcard denied: %deep name does not match attached sub/deep file (403)", async () => {
    expect(await getFile(R4_PERCENT_REL, [memberCookie])).toBe(403);
  });

  it("hidden attached file is denied to its member (403 — consensus A, Hide = private)", async () => {
    expect(await getFile(R4_HIDDEN_REL, [memberCookie])).toBe(403);
  });

  it("other-portal member denied on exact wall + library files (403)", async () => {
    expect(await getFile(R4_DEEP_REL, [memberBCookie])).toBe(403);
    expect(await getFile(R4_LIB_REL, [memberBCookie])).toBe(403);
  });

  it("anonymous denied on exact wall + library files (401)", async () => {
    expect(await getFile(R4_DEEP_REL, [])).toBe(401);
    expect(await getFile(R4_LIB_REL, [])).toBe(401);
  });
});

describe("uploads route soft-deleted itinerary (risky #6, pass1-r1 R3)", () => {
  async function setItineraryDeleted(deleted: boolean) {
    await db
      .update(itineraries)
      .set({ deletedAt: deleted ? new Date().toISOString() : null })
      .where(eq(itineraries.id, itineraryAId));
  }

  it("live itinerary segment + stay card photos serve their member (200)", async () => {
    expect(await getFile(SEG_A_REL, [memberCookie])).toBe(200);
    expect(await getFile(STAY_A_REL, [memberCookie])).toBe(200);
  });

  it("soft-deleted media row does not stop a live itinerary photo (deliberate non-check)", async () => {
    // mediaSegId carries deletedAt from beforeAll; the segment tier
    // never consults media.deleted_at by design.
    expect(await getFile(SEG_A_REL, [memberCookie])).toBe(200);
  });

  it("soft-deleted itinerary segment + stay + block photos are 403 for their member", async () => {
    await setItineraryDeleted(true);
    try {
      expect(await getFile(SEG_A_REL, [memberCookie])).toBe(403);
      expect(await getFile(STAY_A_REL, [memberCookie])).toBe(403);
      expect(await getFile(BLOCK_A_REL, [memberCookie])).toBe(403);
    } finally {
      await setItineraryDeleted(false);
    }
  });

  it("portal hero still serves while an itinerary is soft-deleted (portal-scoped, untouched)", async () => {
    await setItineraryDeleted(true);
    try {
      expect(await getFile(HERO_A_REL, [memberCookie])).toBe(200);
    } finally {
      await setItineraryDeleted(false);
    }
  });

  it("restored itinerary serves its photos again (200)", async () => {
    await setItineraryDeleted(true);
    await setItineraryDeleted(false);
    expect(await getFile(SEG_A_REL, [memberCookie])).toBe(200);
    expect(await getFile(STAY_A_REL, [memberCookie])).toBe(200);
    expect(await getFile(BLOCK_A_REL, [memberCookie])).toBe(200);
  });

  it("other-portal member and anonymous stay denied on itinerary photos (403/401)", async () => {
    expect(await getFile(SEG_A_REL, [memberBCookie])).toBe(403);
    expect(await getFile(STAY_A_REL, [memberBCookie])).toBe(403);
    expect(await getFile(SEG_A_REL, [])).toBe(401);
    expect(await getFile(STAY_A_REL, [])).toBe(401);
  });
});

describe("uploads route Hide/Pause = private (consensus A)", () => {
  async function setItemVisible(itemId: number, visible: boolean) {
    await db
      .update(portalItems)
      .set({ isVisible: visible })
      .where(eq(portalItems.id, itemId));
  }

  async function setPortalActive(active: boolean) {
    await db
      .update(portals)
      .set({ isActive: active })
      .where(eq(portals.id, portalAId));
  }

  it("shared file: visible row grants even though a hidden row references it too", async () => {
    expect(await getFile(A_SHARED_REL, [memberCookie])).toBe(200);
    await setItemVisible(sharedVisibleItemId, false);
    try {
      expect(await getFile(A_SHARED_REL, [memberCookie])).toBe(403);
    } finally {
      await setItemVisible(sharedVisibleItemId, true);
    }
    expect(await getFile(A_SHARED_REL, [memberCookie])).toBe(200);
  });

  it("hidden library attachment is denied to its member (403)", async () => {
    const [item] = await db
      .select({ id: portalItems.id })
      .from(portalItems)
      .where(eq(portalItems.contentLibraryId, libraryBareId))
      .limit(1);
    await setItemVisible(item.id, false);
    try {
      expect(await getFile(R4_LIB_REL, [memberCookie])).toBe(403);
    } finally {
      await setItemVisible(item.id, true);
    }
    expect(await getFile(R4_LIB_REL, [memberCookie])).toBe(200);
  });

  it("paused portal member is blocked on own files and hero (401 — session no longer validates)", async () => {
    await setPortalActive(false);
    try {
      expect(await getFile(OWN_REL, [memberCookie])).toBe(401);
      expect(await getFile(HERO_A_REL, [memberCookie])).toBe(401);
      expect(await getFile(SEG_A_REL, [memberCookie])).toBe(401);
    } finally {
      await setPortalActive(true);
    }
    expect(await getFile(OWN_REL, [memberCookie])).toBe(200);
  });

  it("wall-hidden itinerary photos are denied; one visible view keeps them serving", async () => {
    for (const id of itinWallItemIds) await setItemVisible(id, false);
    try {
      expect(await getFile(SEG_A_REL, [memberCookie])).toBe(403);
      expect(await getFile(STAY_A_REL, [memberCookie])).toBe(403);
      expect(await getFile(BLOCK_A_REL, [memberCookie])).toBe(403);

      // One view back on the wall: the itinerary is reachable again.
      await setItemVisible(itinWallItemIds[0], true);
      expect(await getFile(SEG_A_REL, [memberCookie])).toBe(200);
      expect(await getFile(STAY_A_REL, [memberCookie])).toBe(200);
      expect(await getFile(BLOCK_A_REL, [memberCookie])).toBe(200);
    } finally {
      for (const id of itinWallItemIds) await setItemVisible(id, true);
    }
  });

  it("document navigation to a hidden file gets the friendly page; subresource fetch stays plain", async () => {
    const nav = await getFileResponse(R4_HIDDEN_REL, [memberCookie], {
      "sec-fetch-dest": "document",
    });
    expect(nav.status).toBe(403);
    expect(nav.headers.get("Content-Type")).toContain("text/html");
    expect(await nav.text()).toContain("isn't available right now");

    const img = await getFileResponse(R4_HIDDEN_REL, [memberCookie], {
      "sec-fetch-dest": "image",
    });
    expect(img.status).toBe(403);
    expect(await img.text()).toBe("Forbidden");
  });
});
