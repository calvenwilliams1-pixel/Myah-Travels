import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-invariant-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let mediaLib: typeof import("@/lib/media");
let eq: typeof import("drizzle-orm").eq;

const mediaIds: number[] = [];

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  mediaLib = await import("@/lib/media");
  ({ eq } = await import("drizzle-orm"));
});

afterAll(async () => {
  for (const id of mediaIds) {
    await db.delete(schema.media).where(eq(schema.media.id, id));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function seedMediaRow(filePath: string, folder: string): Promise<number> {
  const abs = path.join(tmpRoot, filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.from("fake-webp"));
  const [row] = await db
    .insert(schema.media)
    .values({
      filePath,
      fileName: path.basename(filePath),
      fileType: "image/webp",
      fileSize: 100,
      folder,
      category: "other",
    })
    .returning();
  mediaIds.push(row.id);
  return row.id;
}

/**
 * INVARIANT (media build P1, 2026-11-30): hidden ≠ deletable file.
 * The only code allowed to unlink upload files is the short list
 * below — every entry either (a) deletes files that have no media
 * row (portal documents / wall uploads, reference-checked), (b)
 * rolls back its own partial write, or (c) is hardDeleteMedia,
 * which now refuses itinerary photos. A new unlink site fails
 * this test on purpose: it needs a conscious review against live
 * references before it ships.
 *
 * E2-a DECISION (consensus, 2026-12-03): segment/stay photos that
 * get replaced or removed STAY in the Photos library — no
 * auto-unlink, no row deletion. They are reusable library assets
 * Myah picks from on later trips (guardPhotoPath requires the
 * row), and auto-deleting on replace would silently destroy
 * assets she may reuse. The orphan sweep only ever removes files
 * with no row and no reference. Disk growth is watched via the
 * Storage cards (getStorageUsage: bytes + file count + media row
 * count, desktop + /m).
 *
 * REVISIT TRIGGER: if uploads pass ~5 GB, media rows pass ~2,000,
 * or Myah reports the library feels cluttered, revisit — the
 * agreed future shape is a bulk, previewed "Free up space" under
 * settings/ops (candidates E2-b/E2-d), NOT per-photo delete
 * buttons and NOT unlink-on-replace.
 */
const UNLINK_ALLOWLIST = new Set([
  "lib/media/index.ts", // hardDeleteMedia (refuses itinerary-photos)
  "lib/itinerary-photos.ts", // partial-write rollback of its own files
  "lib/jobs/portal-purge.ts", // portal purge, reference-checked
  "lib/mobile-api/wall-upload.ts", // expired tombstones, reference-checked
  "lib/mobile-api/documents.ts", // expired tombstones
  "lib/jobs/orphan-sweep.ts", // orphan sweep, reference-checked, dry-run default (fix #64)
]);

function* walkTsFiles(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walkTsFiles(full);
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) yield full;
  }
}

describe("hidden ≠ deletable file invariant", () => {
  it("no new unlink sites outside the allowlist", () => {
    const repoRoot = process.cwd();
    const offenders: string[] = [];
    for (const root of ["lib", "app"]) {
      for (const file of walkTsFiles(path.join(repoRoot, root))) {
        const rel = path.relative(repoRoot, file);
        if (rel.endsWith(".test.ts")) continue;
        const source = fs.readFileSync(file, "utf8");
        if (/unlinkSync|unlink\(|rmSync|\.rm\(/.test(source)) {
          if (!UNLINK_ALLOWLIST.has(rel)) offenders.push(rel);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("scripts/cleanup-daily.sh is gone", () => {
    expect(fs.existsSync(path.join(process.cwd(), "scripts/cleanup-daily.sh"))).toBe(
      false
    );
  });

  it("hardDeleteMedia refuses itinerary photos (row + file survive)", async () => {
    const filePath = "itinerary-photos/invariantfixture1.webp";
    const id = await seedMediaRow(filePath, "itinerary-photos");
    await expect(mediaLib.hardDeleteMedia(id)).rejects.toThrow(
      "Refusing to hard-delete an itinerary photo"
    );
    expect(fs.existsSync(path.join(tmpRoot, filePath))).toBe(true);
    const row = await mediaLib.getMediaById(id);
    expect(row).not.toBeNull();
  });

  it("hardDeleteMedia still deletes non-photo rows (guard is scoped)", async () => {
    const filePath = "general/invariant-general.webp";
    const id = await seedMediaRow(filePath, "general");
    await mediaLib.hardDeleteMedia(id);
    expect(fs.existsSync(path.join(tmpRoot, filePath))).toBe(false);
    expect(await mediaLib.getMediaById(id)).toBeNull();
    // Already deleted — drop from cleanup list.
    mediaIds.splice(mediaIds.indexOf(id), 1);
  });

  it("hiding an itinerary photo never touches the file", async () => {
    const filePath = "itinerary-photos/invariantfixture2.webp";
    const id = await seedMediaRow(filePath, "itinerary-photos");
    await mediaLib.hideItineraryPhoto(id);
    expect(fs.existsSync(path.join(tmpRoot, filePath))).toBe(true);
    const row = await mediaLib.getMediaById(id);
    expect(row!.deletedAt).not.toBeNull();
  });
});

describe("saveFile EXIF handling", () => {
  it("bakes EXIF orientation in and strips metadata", async () => {
    // 120x60 landscape pixels tagged orientation 6 (rotate 90° CW
    // to display) — a portrait phone photo.
    const base = await sharp({
      create: { width: 120, height: 60, channels: 3, background: { r: 200, g: 80, b: 40 } },
    })
      .jpeg()
      .toBuffer();
    const sideways = await sharp(base).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const inMeta = await sharp(sideways).metadata();
    expect(inMeta.orientation).toBe(6);

    // Minimal File stand-in: jsdom's File.arrayBuffer() returns a
    // cross-realm ArrayBuffer that file-type rejects in this env.
    // saveFile only reads name/size/arrayBuffer().
    const file = {
      name: "sideways.jpg",
      size: sideways.length,
      type: "image/jpeg",
      arrayBuffer: async () =>
        sideways.buffer.slice(
          sideways.byteOffset,
          sideways.byteOffset + sideways.byteLength
        ),
    } as unknown as File;
    const result = await mediaLib.saveFile(file, "general");
    expect(result.success).toBe(true);

    const outMeta = await sharp(path.join(tmpRoot, result.filePath!)).metadata();
    // Upright: dimensions swapped by the baked rotation.
    expect(outMeta.width).toBe(60);
    expect(outMeta.height).toBe(120);
    // Metadata gone: no EXIF block (GPS included) survives.
    expect(outMeta.exif).toBeUndefined();
    expect(outMeta.orientation).toBeUndefined();
  });
});
