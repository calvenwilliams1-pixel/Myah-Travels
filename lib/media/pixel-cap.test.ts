import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-pixelcap-"));
process.env.UPLOADS_DIR = tmpRoot;

let mediaLib: typeof import("@/lib/media");
let shared: typeof import("@/lib/itinerary-photos-shared");

beforeAll(async () => {
  mediaLib = await import("@/lib/media");
  shared = await import("@/lib/itinerary-photos-shared");
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// Minimal File stand-in (jsdom File.arrayBuffer is cross-realm; see
// invariant.test.ts). saveFile only reads name/size/arrayBuffer().
function fileOf(buf: Buffer, name: string): File {
  return {
    name,
    size: buf.length,
    type: "image/png",
    arrayBuffer: async () =>
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  } as unknown as File;
}

async function solidPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 30, g: 90, b: 60 } },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Risky fix #53 (pass4-uploads R3): saveFile must enforce the same
 * 60 Mpx input ceiling as the itinerary-photo pipeline. A small
 * solid-colour PNG can declare hundreds of megapixels and force a
 * ~1 GB decode; the byte-size cap does not stop it.
 */
describe("saveFile input pixel cap", () => {
  it("shares the 60 Mpx ceiling constant with the photo pipeline", () => {
    expect(shared.MAX_INPUT_PIXELS).toBe(60_000_000);
  });

  it("rejects an over-cap image (8000x8000 = 64 Mpx) and writes nothing", async () => {
    const huge = await solidPng(8000, 8000);
    const result = await mediaLib.saveFile(fileOf(huge, "huge.png"), "pixelcap");
    expect(result.success).toBe(false);
    expect(result.filePath).toBeUndefined();
    const dir = path.join(tmpRoot, "pixelcap");
    const leftovers = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    expect(leftovers).toEqual([]);
  });

  it("still processes a normal image", async () => {
    const small = await solidPng(100, 100);
    const result = await mediaLib.saveFile(fileOf(small, "small.png"), "pixelcap");
    expect(result.success).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, result.filePath!))).toBe(true);
  });
});
