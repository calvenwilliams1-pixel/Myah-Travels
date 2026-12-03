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
function backdate(rel: string, ageMs: number) {
  const when = new Date(Date.now() - ageMs);
  fs.utimesSync(path.join(tmpRoot, rel), when, when);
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

    const report = await sweepOrphanUploads({ minAgeMs: 0 });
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

    const report = await sweepOrphanUploads({ minAgeMs: 0 });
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

    const report = await sweepOrphanUploads({ minAgeMs: 0 });
    expect(report.orphanGroups.map((g) => g.base)).not.toContain(rel);
  });

  it("a hidden media row still counts as a reference (consensus E2)", async () => {
    const rel = `itinerary-photos/${TAG}hiddenasset.webp`;
    writeFile(rel);
    const [row] = await db
      .insert(schema.media)
      .values({
        filePath: rel,
        fileName: "hidden.jpg",
        fileType: "image/webp",
        fileSize: 10,
        folder: "itinerary-photos",
        deletedAt: new Date().toISOString(),
      })
      .returning();
    mediaIds.push(row.id);

    const report = await sweepOrphanUploads({ minAgeMs: 0 });
    expect(report.orphanGroups.map((g) => g.base)).not.toContain(rel);
    expect(exists(rel)).toBe(true);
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

    const report = await sweepOrphanUploads({ execute: true, minAgeMs: 0 });
    expect(report.execute).toBe(true);
    expect(report.deletedFiles).toBeGreaterThanOrEqual(1);
    expect(exists(orphan)).toBe(false);
    expect(exists(kept)).toBe(true);

    // Second run: the orphan is gone from the report too.
    const again = await sweepOrphanUploads({ minAgeMs: 0 });
    expect(again.orphanGroups.map((g) => g.base)).not.toContain(orphan);
  });

  it("minimum-age guard: a fresh orphan is skipped, not deleted (consensus C2)", async () => {
    const young = `library/${TAG}-young-orphan.pdf`;
    writeFile(young);

    // Default guard (24h): reported as young, never an orphan.
    const report = await sweepOrphanUploads({ execute: true });
    expect(report.minAgeMs).toBeGreaterThan(0);
    expect(report.youngGroups.map((g) => g.base)).toContain(young);
    expect(report.orphanGroups.map((g) => g.base)).not.toContain(young);
    expect(exists(young)).toBe(true);

    // Clean up so later runs in this file see a tidy tree.
    fs.unlinkSync(path.join(tmpRoot, young));
  });

  it("minimum-age guard: a backdated orphan is swept under the default guard (consensus C2)", async () => {
    const old = `library/${TAG}-old-orphan.pdf`;
    writeFile(old);
    backdate(old, 48 * 60 * 60 * 1000); // 48h — past the 24h guard

    const report = await sweepOrphanUploads({ execute: true });
    expect(report.orphanGroups.map((g) => g.base)).toContain(old);
    expect(report.youngGroups.map((g) => g.base)).not.toContain(old);
    expect(exists(old)).toBe(false);
  });

  it("minimum-age guard: a future-mtime file is age 0, not negative (sub-ms race)", async () => {
    // stat mtimeMs has sub-ms precision Date.now() truncates, so a
    // just-written file can read as from-the-future. With the guard
    // disabled (minAgeMs 0) it must still count as an orphan; with
    // the default guard it counts as young. Regression test for a
    // flake seen in the 2026-12-03 full-suite run.
    const rel = `library/${TAG}-future-orphan.pdf`;
    writeFile(rel);
    backdate(rel, -500); // mtime 500ms in the future

    const noGuard = await sweepOrphanUploads({ minAgeMs: 0 });
    expect(noGuard.orphanGroups.map((g) => g.base)).toContain(rel);
    expect(noGuard.youngGroups.map((g) => g.base)).not.toContain(rel);

    const guarded = await sweepOrphanUploads();
    expect(guarded.youngGroups.map((g) => g.base)).toContain(rel);
    expect(guarded.orphanGroups.map((g) => g.base)).not.toContain(rel);

    fs.unlinkSync(path.join(tmpRoot, rel));
  });
});
