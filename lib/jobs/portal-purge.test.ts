// @vitest-environment node
// Portal purge unlinks portal_documents files (Risky fix #63,
// pass4-jobs R7): runPortalPurge hard-deleted portal_documents
// rows but never collected their filePaths, so purged portals'
// uploaded documents stayed in data/uploads forever. The one
// unlink path it had (portal-specific items) decided "still
// referenced?" with a `%rel` LIKE — `_`/`%` in a filename acted
// as wildcards and any path merely ending with the rel matched,
// so truly orphaned files were kept.
//
// Runs against the clone's real site.db like the other suites,
// with uploads pointed at a temp dir; fixtures are hard-deleted
// after. runPortalPurge purges every eligible portal in the DB;
// the clone has none outside these fixtures (verified by
// previewPurge before this suite was written).

import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "portal-purge-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let eq: typeof import("drizzle-orm").eq;
let inArray: typeof import("drizzle-orm").inArray;
let runPortalPurge: typeof import("./portal-purge").runPortalPurge;

const portalIds: number[] = [];
const libraryIds: number[] = [];
const postIds: number[] = [];
const tombstoneIds: number[] = [];
const itineraryIds: number[] = [];
const sectionIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function writeFile(rel: string) {
  const full = path.join(tmpRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "%PDF-1.4 r63 test\n");
}
function exists(rel: string) {
  return fs.existsSync(path.join(tmpRoot, rel));
}

async function makePurgeablePortal() {
  const [row] = await db
    .insert(schema.portals)
    .values({ name: `R63 ${uniq()}`, slug: `r63-${uniq()}`, keepUntil: "2020-01-01" })
    .returning();
  portalIds.push(row.id);
  return row.id;
}
async function makeSurvivingPortal() {
  const [row] = await db
    .insert(schema.portals)
    .values({ name: `R63 keep ${uniq()}`, slug: `r63-keep-${uniq()}` })
    .returning();
  portalIds.push(row.id);
  return row.id;
}
async function addDoc(portalId: number, filePath: string) {
  const [row] = await db
    .insert(schema.portalDocuments)
    .values({ portalId, title: "doc", filePath })
    .returning();
  return row.id;
}
async function addItem(portalId: number, filePath: string) {
  await db.insert(schema.portalItems).values({
    portalId,
    sourceType: "portal_specific",
    title: "item",
    filePath,
  });
}
async function addLibrary(filePath: string) {
  const [row] = await db
    .insert(schema.contentLibrary)
    .values({ title: `r63 lib ${uniq()}`, type: "pdf", filePath })
    .returning();
  libraryIds.push(row.id);
  return row.id;
}

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  ({ eq, inArray } = await import("drizzle-orm"));
  ({ runPortalPurge } = await import("./portal-purge"));
});

afterAll(async () => {
  if (tombstoneIds.length)
    await db.delete(schema.mobileUndoTombstones).where(inArray(schema.mobileUndoTombstones.id, tombstoneIds));
  if (postIds.length) await db.delete(schema.posts).where(inArray(schema.posts.id, postIds));
  if (libraryIds.length)
    await db.delete(schema.contentLibrary).where(inArray(schema.contentLibrary.id, libraryIds));
  if (itineraryIds.length) {
    await db.delete(schema.itineraryBlocks).where(inArray(schema.itineraryBlocks.itineraryId, itineraryIds));
    if (sectionIds.length)
      await db.delete(schema.itinerarySections).where(inArray(schema.itinerarySections.id, sectionIds));
    await db.delete(schema.itineraries).where(inArray(schema.itineraries.id, itineraryIds));
  }
  if (portalIds.length) {
    await db.delete(schema.portalDocuments).where(inArray(schema.portalDocuments.portalId, portalIds));
    await db.delete(schema.portalItems).where(inArray(schema.portalItems.portalId, portalIds));
    await db.delete(schema.portals).where(inArray(schema.portals.id, portalIds));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("runPortalPurge file unlinking", () => {
  it("unlinks a purged portal's unreferenced document file", async () => {
    const portalId = await makePurgeablePortal();
    const rel = `portal-documents/r63-${uniq()}-orphan.pdf`;
    writeFile(rel);
    await addDoc(portalId, rel);

    const result = await runPortalPurge();
    expect(result.purged).toBeGreaterThanOrEqual(1);
    expect(exists(rel)).toBe(false);
  });

  it("keeps a document file another surviving portal still references", async () => {
    const doomed = await makePurgeablePortal();
    const survivor = await makeSurvivingPortal();
    const rel = `portal-documents/r63-${uniq()}-shared.pdf`;
    writeFile(rel);
    await addDoc(doomed, rel);
    await addDoc(survivor, rel);

    await runPortalPurge();
    expect(exists(rel)).toBe(true);
    const [left] = await db.select().from(schema.portals).where(eq(schema.portals.id, survivor));
    expect(left).toBeTruthy();
  });

  it("unlinks a purged portal's unreferenced portal-specific item file", async () => {
    const portalId = await makePurgeablePortal();
    const rel = `portal/r63-${uniq()}-item.pdf`;
    writeFile(rel);
    await addItem(portalId, rel);

    await runPortalPurge();
    expect(exists(rel)).toBe(false);
  });

  it("does not let a `_` in the filename wildcard-match a library path", async () => {
    const portalId = await makePurgeablePortal();
    const tag = uniq();
    const rel = `portal/r63-${tag}-under_score.pdf`;
    writeFile(rel);
    await addItem(portalId, rel);
    // Old LIKE '%portal/r63-…-under_score.pdf' matched this row
    // (underscore = any single char) and kept the file.
    await addLibrary(`portal/r63-${tag}-underXscore.pdf`);

    await runPortalPurge();
    expect(exists(rel)).toBe(false);
  });

  it("does not let a `%` in the filename wildcard-match a library path", async () => {
    const portalId = await makePurgeablePortal();
    const tag = uniq();
    const rel = `portal/r63-${tag}-100%.pdf`;
    writeFile(rel);
    await addItem(portalId, rel);
    await addLibrary(`portal/r63-${tag}-100X.pdf`);

    await runPortalPurge();
    expect(exists(rel)).toBe(false);
  });

  it("does not let a longer library path suffix-match the file", async () => {
    const portalId = await makePurgeablePortal();
    const tag = uniq();
    const rel = `portal/r63-${tag}-suffix.pdf`;
    writeFile(rel);
    await addItem(portalId, rel);
    // Old LIKE '%<rel>' matched any path merely ending with rel.
    await addLibrary(`other/portal/r63-${tag}-suffix.pdf`);

    await runPortalPurge();
    expect(exists(rel)).toBe(false);
  });

  it("keeps an item file a library item references exactly", async () => {
    const portalId = await makePurgeablePortal();
    const rel = `portal/r63-${uniq()}-exact.pdf`;
    writeFile(rel);
    await addItem(portalId, rel);
    await addLibrary(rel);

    await runPortalPurge();
    expect(exists(rel)).toBe(true);
  });

  it("keeps a document file embedded in post content JSON", async () => {
    const portalId = await makePurgeablePortal();
    const rel = `portal-documents/r63-${uniq()}-inpost.pdf`;
    writeFile(rel);
    await addDoc(portalId, rel);
    const [post] = await db
      .insert(schema.posts)
      .values({
        title: `r63 post ${uniq()}`,
        slug: `r63-post-${uniq()}`,
        content: JSON.stringify({ blocks: [{ type: "image", data: { src: `/api/uploads/${rel}` } }] }),
      })
      .returning();
    postIds.push(post.id);

    await runPortalPurge();
    expect(exists(rel)).toBe(true);
  });

  it("keeps a document file held by an undo tombstone", async () => {
    const portalId = await makePurgeablePortal();
    const rel = `portal-documents/r63-${uniq()}-tomb.pdf`;
    writeFile(rel);
    const docId = await addDoc(portalId, rel);
    const [tomb] = await db
      .insert(schema.mobileUndoTombstones)
      .values({
        kind: "document",
        portalId,
        label: "doc",
        payloadJson: JSON.stringify({ documentId: docId, filePath: rel }),
        expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      })
      .returning();
    tombstoneIds.push(tomb.id);

    await runPortalPurge();
    expect(exists(rel)).toBe(true);
  });

  it("keeps a webp document referenced by an itinerary block in variant form", async () => {
    const portalId = await makePurgeablePortal();
    const tag = uniq();
    const rel = `portal-documents/r63-${tag}-photo.webp`;
    writeFile(rel);
    writeFile(`portal-documents/r63-${tag}-photo-1100.webp`);
    await addDoc(portalId, rel);
    const survivor = await makeSurvivingPortal();
    const [itin] = await db
      .insert(schema.itineraries)
      .values({ title: `r63 itin ${uniq()}`, portalId: survivor })
      .returning();
    itineraryIds.push(itin.id);
    const [section] = await db
      .insert(schema.itinerarySections)
      .values({ itineraryId: itin.id, title: "s" })
      .returning();
    sectionIds.push(section.id);
    await db.insert(schema.itineraryBlocks).values({
      itineraryId: itin.id,
      sectionId: section.id,
      blockType: "image",
      slot: "body",
      imageUrl: `/api/uploads/portal-documents/r63-${tag}-photo-1100.webp`,
    });

    await runPortalPurge();
    expect(exists(rel)).toBe(true);
    expect(exists(`portal-documents/r63-${tag}-photo-1100.webp`)).toBe(true);
  });

  it("tolerates a document file already missing from disk", async () => {
    const portalId = await makePurgeablePortal();
    const rel = `portal-documents/r63-${uniq()}-gone.pdf`;
    await addDoc(portalId, rel);

    const result = await runPortalPurge();
    expect(result.purged).toBeGreaterThanOrEqual(1);
    const [left] = await db.select().from(schema.portals).where(eq(schema.portals.id, portalId));
    expect(left).toBeUndefined();
  });
});
