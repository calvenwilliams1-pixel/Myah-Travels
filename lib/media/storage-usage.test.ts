import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storage-usage-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let mediaLib: typeof import("@/lib/media");
let eq: typeof import("drizzle-orm").eq;

const mediaIds: number[] = [];

function writeFile(rel: string, bytes: number) {
  const full = path.join(tmpRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, Buffer.alloc(bytes, 7));
}

async function addRow(filePath: string, opts: { deleted?: boolean; folder?: string } = {}) {
  const [row] = await mediaLib.addMediaRecord({
    filePath,
    fileName: path.basename(filePath),
    fileType: filePath.endsWith(".webp") ? "image/webp" : "application/pdf",
    fileSize: 1,
    folder: opts.folder ?? "itinerary-photos",
  });
  mediaIds.push(row.id);
  if (opts.deleted) {
    await db
      .update(schema.media)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(schema.media.id, row.id));
  }
  return row;
}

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

describe("getStorageUsage (bug-hunt pass4-seams R8)", () => {
  it("counts every variant file of a photo, not just the base", async () => {
    const before = await mediaLib.getStorageUsage();
    const base = "itinerary-photos/storageusagevariant01.webp";
    writeFile(base, 1000);
    writeFile(base.replace(".webp", "-2400.webp"), 2000);
    writeFile(base.replace(".webp", "-1100.webp"), 500);
    writeFile(base.replace(".webp", "-320.webp"), 100);
    await addRow(base);

    const after = await mediaLib.getStorageUsage();
    expect(after.totalSize - before.totalSize).toBe(3600);
    expect(after.totalFiles - before.totalFiles).toBe(4);
    // E2 signal: every media row counts, one row added here.
    expect(after.mediaRows - before.mediaRows).toBe(1);
  });

  it("counts files of soft-deleted rows (they still occupy disk)", async () => {
    const before = await mediaLib.getStorageUsage();
    const base = "itinerary-photos/storageusagedeleted01.webp";
    writeFile(base, 800);
    writeFile(base.replace(".webp", "-1100.webp"), 300);
    writeFile(base.replace(".webp", "-320.webp"), 50);
    await addRow(base, { deleted: true });

    const after = await mediaLib.getStorageUsage();
    expect(after.totalSize - before.totalSize).toBe(1150);
    expect(after.totalFiles - before.totalFiles).toBe(3);
    // Hidden rows still count toward the library-size signal.
    expect(after.mediaRows - before.mediaRows).toBe(1);
  });

  it("does not count rows whose files are missing", async () => {
    const before = await mediaLib.getStorageUsage();
    await addRow("itinerary-photos/storageusagemissing01.webp");
    await addRow("general/storageusagemissing02.pdf", { folder: "general" });

    const after = await mediaLib.getStorageUsage();
    expect(after.totalSize - before.totalSize).toBe(0);
    expect(after.totalFiles - before.totalFiles).toBe(0);
  });

  it("counts a present variant even when the base file is missing", async () => {
    const before = await mediaLib.getStorageUsage();
    const base = "itinerary-photos/storageusagepartial01.webp";
    writeFile(base.replace(".webp", "-320.webp"), 42);
    await addRow(base);

    const after = await mediaLib.getStorageUsage();
    expect(after.totalSize - before.totalSize).toBe(42);
    expect(after.totalFiles - before.totalFiles).toBe(1);
  });

  it("counts a plain document once (no phantom variants)", async () => {
    const before = await mediaLib.getStorageUsage();
    writeFile("general/storageusagedoc01.pdf", 777);
    await addRow("general/storageusagedoc01.pdf", { folder: "general" });

    const after = await mediaLib.getStorageUsage();
    expect(after.totalSize - before.totalSize).toBe(777);
    expect(after.totalFiles - before.totalFiles).toBe(1);
  });

  it("normalizes a variant-form stored path and counts each file once", async () => {
    const before = await mediaLib.getStorageUsage();
    const base = "itinerary-photos/storageusageform110001.webp";
    writeFile(base, 600);
    writeFile(base.replace(".webp", "-2400.webp"), 900);
    writeFile(base.replace(".webp", "-1100.webp"), 250);
    writeFile(base.replace(".webp", "-320.webp"), 60);
    // Row stores the -1100 form (PHOTO_PATH_RE allows it).
    await addRow(base.replace(".webp", "-1100.webp"));

    const after = await mediaLib.getStorageUsage();
    expect(after.totalSize - before.totalSize).toBe(1810);
    expect(after.totalFiles - before.totalFiles).toBe(4);
  });
});
