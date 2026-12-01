// @vitest-environment node
// Logo upload processing (settings surface v1.2, 2026-11-30).
// Runs against the clone's real data dir + site.db; created
// files + media rows are removed afterwards.

import { describe, it, expect, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { media } from "@/drizzle/schema";
import { LogoError, MAX_LOGO_BYTES, processLogoUpload } from "./logo-upload";

const UPLOADS_DIR = path.join(process.cwd(), "data", "uploads");
const createdPaths: string[] = [];

afterAll(async () => {
  if (createdPaths.length > 0) {
    await db.delete(media).where(inArray(media.filePath, createdPaths));
    for (const rel of createdPaths) {
      fs.rmSync(path.join(UPLOADS_DIR, rel), { force: true });
    }
  }
});

async function track<T extends { path: string }>(p: Promise<T>): Promise<T> {
  const result = await p;
  createdPaths.push(result.path);
  return result;
}

function solidPng(width: number, height: number, alpha = false): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha
        ? { r: 200, g: 30, b: 30, alpha: 0.5 }
        : { r: 200, g: 30, b: 30 },
    },
  })
    .png()
    .toBuffer();
}

describe("processLogoUpload", () => {
  it("converts a PNG to a fitted WebP in brand/ with a media row", async () => {
    const png = await solidPng(1600, 800);
    const result = await track(processLogoUpload(png, "logo.png"));
    expect(result.path).toMatch(/^brand\/logo-[0-9a-f]{12}\.webp$/);
    expect(result.width).toBe(640); // 1600×800 fitted inside 800×320
    expect(result.height).toBe(320);
    const meta = await sharp(path.join(UPLOADS_DIR, result.path)).metadata();
    expect(meta.format).toBe("webp");
  });

  it("preserves alpha (no flatten)", async () => {
    const png = await solidPng(200, 100, true);
    const result = await track(processLogoUpload(png, "alpha.png"));
    const meta = await sharp(path.join(UPLOADS_DIR, result.path)).metadata();
    expect(meta.hasAlpha).toBe(true);
  });

  it("never enlarges a small logo", async () => {
    const png = await solidPng(120, 40);
    const result = await track(processLogoUpload(png, "small.png"));
    expect(result.width).toBe(120);
    expect(result.height).toBe(40);
  });

  it("dedupes identical bytes to the same media row", async () => {
    const png = await solidPng(300, 90);
    const first = await track(processLogoUpload(png, "dupe.png"));
    const second = await processLogoUpload(png, "dupe-again.png");
    expect(second.mediaId).toBe(first.mediaId);
    expect(second.path).toBe(first.path);
  });

  it("rejects a spoofed file (text renamed .png)", async () => {
    await expect(
      processLogoUpload(Buffer.from("not an image at all"), "fake.png")
    ).rejects.toBeInstanceOf(LogoError);
  });

  it("rejects SVG and GIF by magic bytes", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'
    );
    await expect(processLogoUpload(svg, "logo.svg")).rejects.toBeInstanceOf(LogoError);
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .gif()
      .toBuffer();
    await expect(processLogoUpload(gif, "logo.gif")).rejects.toBeInstanceOf(LogoError);
  });

  it("rejects over-25MP images", async () => {
    const huge = await solidPng(6000, 5000); // 30MP
    await expect(processLogoUpload(huge, "huge.png")).rejects.toBeInstanceOf(LogoError);
  });

  it("rejects over-8MB payloads", async () => {
    const big = Buffer.alloc(MAX_LOGO_BYTES + 1, 1);
    await expect(processLogoUpload(big, "big.png")).rejects.toBeInstanceOf(LogoError);
  });

  it("strips EXIF metadata", async () => {
    const jpeg = await sharp({
      create: { width: 100, height: 50, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .withExif({ IFD0: { Copyright: "test-marker" } })
      .jpeg()
      .toBuffer();
    const result = await track(processLogoUpload(jpeg, "exif.jpg"));
    const meta = await sharp(path.join(UPLOADS_DIR, result.path)).metadata();
    expect(meta.exif).toBeUndefined();
  });
});
