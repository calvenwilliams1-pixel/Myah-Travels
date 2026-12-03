import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-savefile-errors-"));
process.env.UPLOADS_DIR = tmpRoot;

let mediaLib: typeof import("@/lib/media");

beforeAll(async () => {
  mediaLib = await import("@/lib/media");
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// Minimal File stand-in (jsdom File.arrayBuffer is cross-realm; see
// invariant.test.ts). saveFile only reads name/size/arrayBuffer().
function fileOf(buf: Buffer, name: string, sizeOverride?: number): File {
  return {
    name,
    size: sizeOverride ?? buf.length,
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

const MINIMAL_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);

/**
 * Risky fix #54 (pass4-uploads R4): saveFile must never return raw
 * exception text to the client. Pre-fix, a truncated PNG surfaced
 * sharp/libvips internals ("pngload_buffer: end of stream") and a
 * long filename surfaced ENAMETOOLONG with the absolute server
 * path — both displayed to Myah by ImageSourcePicker. Failures now
 * map to friendly plain-words messages (mirroring the
 * itinerary-photo pipeline), the raw error stays in the server
 * log, and stored filenames are capped at the 255-byte component
 * limit with the extension preserved.
 */
describe("saveFile friendly errors + filename cap", () => {
  it("maps a corrupt image to the plain-words unreadable message, no internals or paths", async () => {
    const good = await solidPng(100, 100);
    const truncated = good.subarray(0, 40);
    const result = await mediaLib.saveFile(fileOf(truncated, "truncated.png"), "errors");
    expect(result.success).toBe(false);
    expect(result.error).toBe(mediaLib.SAVE_FILE_IMAGE_UNREADABLE);
    expect(result.error).toBe("That photo could not be read. Please try a different one.");
    expect(result.error).not.toContain("pngload");
    expect(result.error).not.toContain("Error:");
    expect(result.error).not.toContain(tmpRoot);
    expect(result.error).not.toContain("/");
  });

  it("maps an over-cap image to the plain-words too-large message", async () => {
    const huge = await solidPng(8000, 8000);
    const result = await mediaLib.saveFile(fileOf(huge, "huge.png"), "errors");
    expect(result.success).toBe(false);
    expect(result.error).toBe(mediaLib.SAVE_FILE_IMAGE_TOO_LARGE);
    expect(result.error).toBe("That photo is too large. Please try a smaller one.");
    expect(result.error).not.toContain("pixel limit");
  });

  it("stores a 246-char filename successfully with the name capped at 255 bytes, extension kept", async () => {
    const small = await solidPng(100, 100);
    const longName = `${"a".repeat(242)}.png`;
    expect(longName.length).toBe(246);
    const result = await mediaLib.saveFile(fileOf(small, longName), "errors");
    expect(result.success).toBe(true);
    const stored = path.basename(result.filePath!);
    expect(Buffer.byteLength(stored)).toBeLessThanOrEqual(255);
    expect(stored.endsWith(".webp")).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, result.filePath!))).toBe(true);
  });

  it("caps a long document filename the same way, keeping the document extension", async () => {
    const longName = `${"b".repeat(242)}.pdf`;
    const result = await mediaLib.saveFile(fileOf(MINIMAL_PDF, longName), "errors");
    expect(result.success).toBe(true);
    const stored = path.basename(result.filePath!);
    expect(Buffer.byteLength(stored)).toBeLessThanOrEqual(255);
    expect(stored.endsWith(".pdf")).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, result.filePath!))).toBe(true);
  });

  it("gives a friendly message for an unsupported type", async () => {
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(64)]);
    const result = await mediaLib.saveFile(fileOf(gif, "anim.gif"), "errors");
    expect(result.success).toBe(false);
    expect(result.error).toBe("That file type isn't supported.");
  });

  it("gives a friendly message when the format can't be recognized", async () => {
    const junk = Buffer.from("not an image at all, just plain bytes");
    const result = await mediaLib.saveFile(fileOf(junk, "mystery.png"), "errors");
    expect(result.success).toBe(false);
    expect(result.error).toBe(mediaLib.SAVE_FILE_UNREADABLE);
    expect(result.error).toBe("That file could not be read. Please try a different one.");
  });

  it("keeps the size-limit strings the /api/m composites match on", async () => {
    const small = await solidPng(10, 10);
    const result = await mediaLib.saveFile(
      fileOf(small, "big.png", 11 * 1024 * 1024),
      "errors"
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe("File size exceeds limit");
  });

  it("still processes a normal image", async () => {
    const small = await solidPng(100, 100);
    const result = await mediaLib.saveFile(fileOf(small, "small.png"), "errors");
    expect(result.success).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, result.filePath!))).toBe(true);
  });
});
