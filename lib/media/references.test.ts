import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-refs-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let mediaLib: typeof import("@/lib/media");
let itinerariesLib: typeof import("@/lib/itineraries");
let createPortal: typeof import("@/lib/portal").createPortal;
let eq: typeof import("drizzle-orm").eq;

const TAG = `mediarefs-${Date.now()}`;
const PHOTO_PATH = "itinerary-photos/refsfixture00001.webp";
const PHOTO_VARIANT = "itinerary-photos/refsfixture00001-1100.webp";

const cleanup = {
  segmentIds: [] as number[],
  stayIds: [] as number[],
  dayIds: [] as number[],
  sectionIds: [] as number[],
  itineraryIds: [] as number[],
  portalIds: [] as number[],
  portalItemIds: [] as number[],
  portalDocumentIds: [] as number[],
  libraryIds: [] as number[],
  clientIds: [] as number[],
  attachmentIds: [] as number[],
  postIds: [] as number[],
  guideIds: [] as number[],
  reviewIds: [] as number[],
  certIds: [] as number[],
  settingKeys: [] as string[],
  mediaIds: [] as number[],
};

let mediaId = 0;

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  mediaLib = await import("@/lib/media");
  itinerariesLib = await import("@/lib/itineraries");
  ({ createPortal } = await import("@/lib/portal"));
  ({ eq } = await import("drizzle-orm"));

  // The media row itself (segment/stay photo guard needs it).
  const [mediaRow] = await db
    .insert(schema.media)
    .values({
      filePath: PHOTO_PATH,
      fileName: "refs-fixture.jpg",
      fileType: "image/webp",
      fileSize: 100,
      folder: "itinerary-photos",
      category: "other",
    })
    .returning();
  mediaId = mediaRow.id;
  cleanup.mediaIds.push(mediaRow.id);

  // Trip chain for segment/stay/portal fixtures.
  const [portal] = await createPortal({ name: `${TAG} portal` });
  cleanup.portalIds.push(portal.id);
  await db
    .update(schema.portals)
    .set({ heroImage: PHOTO_PATH })
    .where(eq(schema.portals.id, portal.id));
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

  const [segment] = await itinerariesLib.createSegment(day.id, {
    type: "activity",
    title: `${TAG} segment`,
    imagePath: PHOTO_PATH,
  });
  cleanup.segmentIds.push(segment.id);
  // Direct insert: createSegment's photo guard requires a media
  // row for the exact path, and no row exists for the -1100 form.
  // The fixture exists to prove findMediaReferences still matches
  // variant-form references (PHOTO_PATH_RE allows storing them).
  const [variantSegment] = await db
    .insert(schema.itinerarySegments)
    .values({ dayId: day.id, type: "activity", title: `${TAG} variant segment`, imagePath: PHOTO_VARIANT })
    .returning();
  cleanup.segmentIds.push(variantSegment.id);

  const [stay] = await itinerariesLib.createStay(section.id, {
    hotelName: `${TAG} hotel`,
    checkInDate: "2027-03-06",
    checkOutDate: "2027-03-08",
    imagePath: PHOTO_PATH,
  });
  cleanup.stayIds.push(stay.id);

  // Posts: featured (relative), content JSON (full URL), content
  // JSON (variant form), and a soft-deleted one that must NOT count.
  const [postFeatured] = await db
    .insert(schema.posts)
    .values({
      title: `${TAG} featured post`,
      slug: `${TAG}-featured`,
      content: "[]",
      featuredImage: PHOTO_PATH,
    })
    .returning();
  cleanup.postIds.push(postFeatured.id);
  const [postJson] = await db
    .insert(schema.posts)
    .values({
      title: `${TAG} json post`,
      slug: `${TAG}-json`,
      content: JSON.stringify([
        { type: "image", data: { url: `/api/uploads/${PHOTO_PATH}` } },
      ]),
    })
    .returning();
  cleanup.postIds.push(postJson.id);
  const [postVariant] = await db
    .insert(schema.posts)
    .values({
      title: `${TAG} variant post`,
      slug: `${TAG}-variant`,
      content: JSON.stringify([
        { type: "image", data: { url: `/api/uploads/${PHOTO_VARIANT}` } },
      ]),
    })
    .returning();
  cleanup.postIds.push(postVariant.id);
  const [postDeleted] = await db
    .insert(schema.posts)
    .values({
      title: `${TAG} deleted post`,
      slug: `${TAG}-deleted`,
      content: "[]",
      featuredImage: PHOTO_PATH,
      deletedAt: new Date().toISOString(),
    })
    .returning();
  cleanup.postIds.push(postDeleted.id);

  const [guide] = await db
    .insert(schema.guides)
    .values({
      title: `${TAG} guide`,
      slug: `${TAG}-guide`,
      content: "[]",
      headerImage: PHOTO_PATH,
    })
    .returning();
  cleanup.guideIds.push(guide.id);

  const [review] = await db
    .insert(schema.reviews)
    .values({
      title: `${TAG} review`,
      slug: `${TAG}-review`,
      content: "[]",
      reviewType: "hotel",
      featuredImage: PHOTO_PATH,
    })
    .returning();
  cleanup.reviewIds.push(review.id);

  const settingKey = `${TAG}_setting`;
  await db.insert(schema.settings).values({
    key: settingKey,
    value: JSON.stringify({ photo: PHOTO_PATH }),
  });
  cleanup.settingKeys.push(settingKey);

  const [cert] = await db
    .insert(schema.certifications)
    .values({ title: `${TAG} cert`, imagePath: PHOTO_PATH })
    .returning();
  cleanup.certIds.push(cert.id);

  const [item] = await db
    .insert(schema.portalItems)
    .values({ portalId: portal.id, title: `${TAG} wall item`, filePath: PHOTO_PATH })
    .returning();
  cleanup.portalItemIds.push(item.id);

  const [libItem] = await db
    .insert(schema.contentLibrary)
    .values({ title: `${TAG} saved item`, type: "image", filePath: PHOTO_PATH })
    .returning();
  cleanup.libraryIds.push(libItem.id);

  const [doc] = await db
    .insert(schema.portalDocuments)
    .values({ portalId: portal.id, title: `${TAG} document`, filePath: PHOTO_PATH })
    .returning();
  cleanup.portalDocumentIds.push(doc.id);

  const [client] = await db
    .insert(schema.clients)
    .values({ fullName: `${TAG} client` })
    .returning();
  cleanup.clientIds.push(client.id);
  const [attachment] = await db
    .insert(schema.clientAttachments)
    .values({ clientId: client.id, filePath: PHOTO_PATH, fileName: "refs-fixture.jpg" })
    .returning();
  cleanup.attachmentIds.push(attachment.id);
});

afterAll(async () => {
  for (const id of cleanup.segmentIds) {
    await db.delete(schema.itinerarySegments).where(eq(schema.itinerarySegments.id, id));
  }
  for (const id of cleanup.stayIds) {
    await db.delete(schema.itineraryStays).where(eq(schema.itineraryStays.id, id));
  }
  for (const id of cleanup.portalItemIds) {
    await db.delete(schema.portalItems).where(eq(schema.portalItems.id, id));
  }
  for (const id of cleanup.portalDocumentIds) {
    await db.delete(schema.portalDocuments).where(eq(schema.portalDocuments.id, id));
  }
  for (const id of cleanup.attachmentIds) {
    await db.delete(schema.clientAttachments).where(eq(schema.clientAttachments.id, id));
  }
  for (const id of cleanup.libraryIds) {
    await db.delete(schema.contentLibrary).where(eq(schema.contentLibrary.id, id));
  }
  for (const id of cleanup.certIds) {
    await db.delete(schema.certifications).where(eq(schema.certifications.id, id));
  }
  for (const id of cleanup.postIds) {
    await db.delete(schema.posts).where(eq(schema.posts.id, id));
  }
  for (const id of cleanup.guideIds) {
    await db.delete(schema.guides).where(eq(schema.guides.id, id));
  }
  for (const id of cleanup.reviewIds) {
    await db.delete(schema.reviews).where(eq(schema.reviews.id, id));
  }
  for (const key of cleanup.settingKeys) {
    await db.delete(schema.settings).where(eq(schema.settings.key, key));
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
  for (const id of cleanup.clientIds) {
    await db.delete(schema.clients).where(eq(schema.clients.id, id));
  }
  for (const id of cleanup.portalIds) {
    await db.delete(schema.portals).where(eq(schema.portals.id, id));
  }
  for (const id of cleanup.mediaIds) {
    await db.delete(schema.media).where(eq(schema.media.id, id));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("normalizeMediaPath", () => {
  it("strips the /api/uploads prefix and variant suffixes", () => {
    expect(mediaLib.normalizeMediaPath(PHOTO_PATH)).toBe(PHOTO_PATH);
    expect(mediaLib.normalizeMediaPath(`/api/uploads/${PHOTO_PATH}`)).toBe(PHOTO_PATH);
    expect(mediaLib.normalizeMediaPath(PHOTO_VARIANT)).toBe(PHOTO_PATH);
    expect(
      mediaLib.normalizeMediaPath("/api/uploads/itinerary-photos/refsfixture00001-2400.webp")
    ).toBe(PHOTO_PATH);
    expect(mediaLib.normalizeMediaPath("brand/logo-abc123.webp")).toBe(
      "brand/logo-abc123.webp"
    );
  });
});

describe("findMediaReferences", () => {
  it("finds one reference in every table of the graph", async () => {
    const refs = await mediaLib.findMediaReferences(PHOTO_PATH);
    const kinds = refs.map((r) => r.kind);
    for (const kind of [
      "post",
      "guide",
      "review",
      "setting",
      "certification",
      "segment",
      "stay",
      "portal-cover",
      "portal-item",
      "library-item",
      "portal-document",
      "client-attachment",
    ]) {
      expect(kinds, `missing ${kind}`).toContain(kind);
    }
  });

  it("matches post JSON full URLs and variant forms via the stem", async () => {
    const refs = await mediaLib.findMediaReferences(PHOTO_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels).toContain(`Post (featured): ${TAG} featured post`);
    expect(postLabels).toContain(`Post: ${TAG} json post`);
    expect(postLabels).toContain(`Post: ${TAG} variant post`);
  });

  it("matches segment rows storing the -1100 variant path", async () => {
    const refs = await mediaLib.findMediaReferences(PHOTO_PATH);
    const segmentLabels = refs.filter((r) => r.kind === "segment").map((r) => r.label);
    expect(segmentLabels).toContain(`Trip segment: ${TAG} segment`);
    expect(segmentLabels).toContain(`Trip segment: ${TAG} variant segment`);
  });

  it("does not count soft-deleted posts", async () => {
    const refs = await mediaLib.findMediaReferences(PHOTO_PATH);
    const postLabels = refs.filter((r) => r.kind === "post").map((r) => r.label);
    expect(postLabels.some((l) => l.includes("deleted post"))).toBe(false);
  });

  it("accepts any stored form as input", async () => {
    const byUrl = await mediaLib.findMediaReferences(`/api/uploads/${PHOTO_PATH}`);
    const byVariant = await mediaLib.findMediaReferences(PHOTO_VARIANT);
    const byBase = await mediaLib.findMediaReferences(PHOTO_PATH);
    expect(byUrl.length).toBe(byBase.length);
    expect(byVariant.length).toBe(byBase.length);
  });

  it("returns nothing for an unreferenced path", async () => {
    const refs = await mediaLib.findMediaReferences(
      "itinerary-photos/norefsfixture0001.webp"
    );
    expect(refs).toEqual([]);
  });

  it("isMediaInUse wraps the full graph for the desktop Delete gate", async () => {
    const { used, locations } = await mediaLib.isMediaInUse(mediaId);
    expect(used).toBe(true);
    expect(locations.some((l) => l.startsWith("Trip segment:"))).toBe(true);
    expect(locations.some((l) => l.startsWith("Stay:"))).toBe(true);
    expect(locations.some((l) => l.startsWith("Portal cover:"))).toBe(true);
  });
});
