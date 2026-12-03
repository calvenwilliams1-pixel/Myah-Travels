import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-unlink-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let mediaLib: typeof import("@/lib/media");
let eq: typeof import("drizzle-orm").eq;
let inArray: typeof import("drizzle-orm").inArray;

const TAG = `unlink64-${Date.now()}`;
const cleanup = {
  segmentIds: [] as number[],
  dayIds: [] as number[],
  sectionIds: [] as number[],
  itineraryIds: [] as number[],
  portalIds: [] as number[],
  libraryIds: [] as number[],
  postIds: [] as number[],
  tombstoneIds: [] as number[],
  mediaIds: [] as number[],
};

function writeFile(rel: string) {
  const full = path.join(tmpRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "fixture-bytes");
}
function exists(rel: string) {
  return fs.existsSync(path.join(tmpRoot, rel));
}

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  mediaLib = await import("@/lib/media");
  ({ eq, inArray } = await import("drizzle-orm"));
});

afterAll(async () => {
  if (cleanup.segmentIds.length)
    await db.delete(schema.itinerarySegments).where(inArray(schema.itinerarySegments.id, cleanup.segmentIds));
  if (cleanup.dayIds.length)
    await db.delete(schema.itineraryDays).where(inArray(schema.itineraryDays.id, cleanup.dayIds));
  if (cleanup.sectionIds.length)
    await db.delete(schema.itinerarySections).where(inArray(schema.itinerarySections.id, cleanup.sectionIds));
  if (cleanup.itineraryIds.length)
    await db.delete(schema.itineraries).where(inArray(schema.itineraries.id, cleanup.itineraryIds));
  if (cleanup.portalIds.length)
    await db.delete(schema.portals).where(inArray(schema.portals.id, cleanup.portalIds));
  if (cleanup.libraryIds.length)
    await db.delete(schema.contentLibrary).where(inArray(schema.contentLibrary.id, cleanup.libraryIds));
  if (cleanup.postIds.length)
    await db.delete(schema.posts).where(inArray(schema.posts.id, cleanup.postIds));
  if (cleanup.tombstoneIds.length)
    await db.delete(schema.mobileUndoTombstones).where(inArray(schema.mobileUndoTombstones.id, cleanup.tombstoneIds));
  if (cleanup.mediaIds.length)
    await db.delete(schema.media).where(inArray(schema.media.id, cleanup.mediaIds));
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("unlinkUploadFileIfUnreferenced (Risky fix #64)", () => {
  it("removes an unreferenced PDF", async () => {
    const rel = `library/${TAG}-orphan.pdf`;
    writeFile(rel);
    expect(await mediaLib.isUploadPathReferenced(rel)).toBe(false);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(true);
    expect(exists(rel)).toBe(false);
  });

  it("removes base + all variants of an unreferenced webp", async () => {
    const base = `general/${TAG}-photo.webp`;
    const variants = [base, `general/${TAG}-photo-2400.webp`, `general/${TAG}-photo-1100.webp`, `general/${TAG}-photo-320.webp`];
    for (const v of variants) writeFile(v);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(base)).toBe(true);
    for (const v of variants) expect(exists(v)).toBe(false);
  });

  it("accepts the /api/uploads/-prefixed form", async () => {
    const rel = `library/${TAG}-prefixed.pdf`;
    writeFile(rel);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(`/api/uploads/${rel}`)).toBe(true);
    expect(exists(rel)).toBe(false);
  });

  it("keeps a file referenced by a library row", async () => {
    const rel = `library/${TAG}-kept-library.pdf`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.contentLibrary)
      .values({ title: `${TAG} kept`, type: "pdf", filePath: rel })
      .returning();
    cleanup.libraryIds.push(row.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(false);
    expect(exists(rel)).toBe(true);
  });

  it("keeps a file with a media row (library asset)", async () => {
    const rel = `general/${TAG}-kept-media.webp`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.media)
      .values({ filePath: rel, fileName: "kept.jpg", fileType: "image/webp", fileSize: 10, folder: "general" })
      .returning();
    cleanup.mediaIds.push(row.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(false);
    expect(exists(rel)).toBe(true);
  });

  it("keeps a file embedded in post content (stem match)", async () => {
    const rel = `general/${TAG}-in-post.webp`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.posts)
      .values({
        title: `${TAG} post`,
        slug: `${TAG}-post`,
        content: `<p><img src="/api/uploads/${rel}"></p>`,
      })
      .returning();
    cleanup.postIds.push(row.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(false);
    expect(exists(rel)).toBe(true);
  });

  it("keeps a file referenced by a soft-deleted post (restorable)", async () => {
    const rel = `general/${TAG}-in-deleted-post.webp`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.posts)
      .values({
        title: `${TAG} deleted post`,
        slug: `${TAG}-deleted-post`,
        content: `<p>/api/uploads/${rel}</p>`,
        deletedAt: new Date().toISOString(),
      })
      .returning();
    cleanup.postIds.push(row.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(false);
    expect(exists(rel)).toBe(true);
  });

  it("keeps a file whose stem contains _ referenced in post content (ESCAPE)", async () => {
    const rel = `general/${TAG}-under_score.webp`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.posts)
      .values({
        title: `${TAG} underscore post`,
        slug: `${TAG}-underscore-post`,
        content: `<p>/api/uploads/${rel}</p>`,
      })
      .returning();
    cleanup.postIds.push(row.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(false);
    expect(exists(rel)).toBe(true);
  });

  it("keeps a photo referenced by a segment in -1100 variant form", async () => {
    const base = `itinerary-photos/${TAG}segment01.webp`;
    writeFile(base);
    const [portal] = await db
      .insert(schema.portals)
      .values({ name: `${TAG} portal`, slug: `${TAG}-portal` })
      .returning();
    cleanup.portalIds.push(portal.id);
    const [itinerary] = await db
      .insert(schema.itineraries)
      .values({ title: `${TAG} trip`, portalId: portal.id })
      .returning();
    cleanup.itineraryIds.push(itinerary.id);
    const [section] = await db
      .insert(schema.itinerarySections)
      .values({ itineraryId: itinerary.id, title: "S", startDate: "2027-01-01", endDate: "2027-01-02" })
      .returning();
    cleanup.sectionIds.push(section.id);
    const [day] = await db
      .insert(schema.itineraryDays)
      .values({ sectionId: section.id, date: "2027-01-01", dayNumber: 1 })
      .returning();
    cleanup.dayIds.push(day.id);
    const [segment] = await db
      .insert(schema.itinerarySegments)
      .values({
        dayId: day.id,
        type: "activity",
        title: `${TAG} segment`,
        imagePath: `itinerary-photos/${TAG}segment01-1100.webp`,
      })
      .returning();
    cleanup.segmentIds.push(segment.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(base)).toBe(false);
    expect(exists(base)).toBe(true);
  });

  it("keeps a file referenced by an undo tombstone payload", async () => {
    const rel = `portal-documents/${TAG}-tombstone.pdf`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.mobileUndoTombstones)
      .values({
        kind: "document",
        label: `${TAG} doc`,
        payloadJson: JSON.stringify({ filePath: rel }),
        expiresAt: "2999-01-01T00:00:00.000Z",
      })
      .returning();
    cleanup.tombstoneIds.push(row.id);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(rel)).toBe(false);
    expect(exists(rel)).toBe(true);
  });

  it("missing file / empty path: false, no throw", async () => {
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(`library/${TAG}-missing.pdf`)).toBe(false);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(null)).toBe(false);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced("")).toBe(false);
    expect(await mediaLib.unlinkUploadFileIfUnreferenced(undefined)).toBe(false);
  });
});
