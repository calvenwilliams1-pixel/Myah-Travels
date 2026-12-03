// @vitest-environment node
// Orphan upload sweep (Risky fix #64, pass4-uploads R2): the
// sweep reports upload files no row references and — only with
// execute — removes them. Dry-run is the default and must
// delete nothing. Runs against the clone's real site.db with
// uploads pointed at a temp dir, like portal-purge.test.ts.

import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "orphan-sweep-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let inArray: typeof import("drizzle-orm").inArray;
let sweepOrphanUploads: typeof import("./orphan-sweep").sweepOrphanUploads;

const TAG = `sweep64-${Date.now()}`;
const libraryIds: number[] = [];
const mediaIds: number[] = [];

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
  ({ inArray } = await import("drizzle-orm"));
  ({ sweepOrphanUploads } = await import("./orphan-sweep"));
});

afterAll(async () => {
  if (libraryIds.length)
    await db.delete(schema.contentLibrary).where(inArray(schema.contentLibrary.id, libraryIds));
  if (mediaIds.length)
    await db.delete(schema.media).where(inArray(schema.media.id, mediaIds));
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("sweepOrphanUploads (Risky fix #64)", () => {
  it("dry-run reports orphans and deletes nothing", async () => {
    const orphan = `library/${TAG}-dry-orphan.pdf`;
    const kept = `library/${TAG}-dry-kept.pdf`;
    writeFile(orphan);
    writeFile(kept);
    const [row] = await db
      .insert(schema.contentLibrary)
      .values({ title: `${TAG} kept`, type: "pdf", filePath: kept })
      .returning();
    libraryIds.push(row.id);

    const report = await sweepOrphanUploads();
    expect(report.execute).toBe(false);
    expect(report.deletedFiles).toBe(0);
    expect(report.orphanGroups.map((g) => g.base)).toContain(orphan);
    expect(report.orphanGroups.map((g) => g.base)).not.toContain(kept);
    expect(exists(orphan)).toBe(true);
    expect(exists(kept)).toBe(true);
  });

  it("groups webp variants under one base", async () => {
    const base = `general/${TAG}-grouped.webp`;
    writeFile(base);
    writeFile(`general/${TAG}-grouped-1100.webp`);
    writeFile(`general/${TAG}-grouped-320.webp`);

    const report = await sweepOrphanUploads();
    const group = report.orphanGroups.find((g) => g.base === base);
    expect(group).toBeDefined();
    expect(group!.files).toHaveLength(3);
  });

  it("a file with a media row is not an orphan", async () => {
    const rel = `itinerary-photos/${TAG}libraryasset.webp`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.media)
      .values({ filePath: rel, fileName: "asset.jpg", fileType: "image/webp", fileSize: 10, folder: "itinerary-photos" })
      .returning();
    mediaIds.push(row.id);

    const report = await sweepOrphanUploads();
    expect(report.orphanGroups.map((g) => g.base)).not.toContain(rel);
  });

  it("execute deletes orphans only", async () => {
    const orphan = `library/${TAG}-exec-orphan.pdf`;
    const kept = `library/${TAG}-exec-kept.pdf`;
    writeFile(orphan);
    writeFile(kept);
    const [row] = await db
      .insert(schema.contentLibrary)
      .values({ title: `${TAG} exec kept`, type: "pdf", filePath: kept })
      .returning();
    libraryIds.push(row.id);

    const report = await sweepOrphanUploads({ execute: true });
    expect(report.execute).toBe(true);
    expect(report.deletedFiles).toBeGreaterThanOrEqual(1);
    expect(exists(orphan)).toBe(false);
    expect(exists(kept)).toBe(true);

    // Second run: the orphan is gone from the report too.
    const again = await sweepOrphanUploads();
    expect(again.orphanGroups.map((g) => g.base)).not.toContain(orphan);
  });
});
