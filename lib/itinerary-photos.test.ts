import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Point uploads at a temp dir and stub the media-row insert (DB).
// The module under test reads UPLOADS_DIR at import time, and ESM
// imports hoist above the env assignment — so import it dynamically.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "itin-photos-"));
process.env.UPLOADS_DIR = tmpRoot;
vi.mock("@/lib/media", () => ({
  addMediaRecord: vi.fn(async () => []),
}));

let processItineraryPhoto: typeof import("./itinerary-photos").processItineraryPhoto;
let resolvePhoto: typeof import("./itinerary-photos").resolvePhoto;
let PhotoError: typeof import("./itinerary-photos").PhotoError;

beforeAll(async () => {
  const mod = await import("./itinerary-photos");
  processItineraryPhoto = mod.processItineraryPhoto;
  resolvePhoto = mod.resolvePhoto;
  PhotoError = mod.PhotoError;
  expect(fs.existsSync(tmpRoot)).toBe(true);
});
import { isValidPhotoPath } from "./itinerary-photos-shared";

async function makeJpeg(
  width: number,
  height: number,
  orientation?: number
): Promise<Buffer> {
  let img = sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 60, b: 30 } },
  }).jpeg();
  if (orientation) {
    img = img.withMetadata({ orientation });
  }
  return img.toBuffer();
}

describe("isValidPhotoPath", () => {
  it("accepts stored paths and rejects traversal/schemes", () => {
    expect(isValidPhotoPath("itinerary-photos/abcdefghijklmnop.webp")).toBe(true);
    expect(isValidPhotoPath("itinerary-photos/abcdefghijklmnop-1100.webp")).toBe(true);
    expect(isValidPhotoPath("itinerary-photos/../documents/x.pdf")).toBe(false);
    expect(isValidPhotoPath("/api/uploads/itinerary-photos/abcdefghijklmnop.webp")).toBe(false);
    expect(isValidPhotoPath("https://evil.example/x.webp")).toBe(false);
    expect(isValidPhotoPath("javascript:alert(1)")).toBe(false);
    expect(isValidPhotoPath("")).toBe(false);
    expect(isValidPhotoPath(null)).toBe(false);
    expect(isValidPhotoPath("itinerary-photos/short.webp")).toBe(false);
  });
});

describe("processItineraryPhoto", () => {
  it("writes 1600 + 1100 WebP variants, caps at 1600, strips EXIF", async () => {
    const src = await makeJpeg(4000, 3000, 6); // EXIF orientation 6 (rotate 90°)
    const out = await processItineraryPhoto(src, "temple.jpg");

    expect(out.path).toMatch(/^itinerary-photos\/[A-Za-z0-9_-]{16,}\.webp$/);
    // Orientation 6 swaps axes: 4000×3000 stored → 3000×4000 upright,
    // capped inside 1600×1600 → 1200×1600.
    expect(out.width).toBe(1200);
    expect(out.height).toBe(1600);

    const fullAbs = path.join(tmpRoot, out.path);
    const smallAbs = path.join(tmpRoot, out.path.replace(".webp", "-1100.webp"));
    expect(fs.existsSync(fullAbs)).toBe(true);
    expect(fs.existsSync(smallAbs)).toBe(true);

    const fullMeta = await sharp(fullAbs).metadata();
    expect(fullMeta.format).toBe("webp");
    expect(fullMeta.exif).toBeUndefined();
    const smallMeta = await sharp(smallAbs).metadata();
    expect(smallMeta.width).toBe(1100);
  });

  it("never enlarges a small photo", async () => {
    const src = await makeJpeg(400, 300);
    const out = await processItineraryPhoto(src, "small.jpg");
    expect(out.width).toBe(400);
    expect(out.height).toBe(300);
  });

  it("rejects GIF and non-image bytes with a friendly error", async () => {
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: "#fff" },
    })
      .gif()
      .toBuffer();
    await expect(processItineraryPhoto(gif, "x.gif")).rejects.toBeInstanceOf(PhotoError);
    await expect(
      processItineraryPhoto(Buffer.from("not an image"), "x.jpg")
    ).rejects.toBeInstanceOf(PhotoError);
    await expect(processItineraryPhoto(Buffer.alloc(0), "x.jpg")).rejects.toBeInstanceOf(
      PhotoError
    );
  });

  it("resolvePhoto hides missing files and builds srcSet", async () => {
    expect(resolvePhoto(null)).toBeNull();
    expect(resolvePhoto("itinerary-photos/doesnotexist1234.webp")).toBeNull();
    const src = await makeJpeg(2000, 1000);
    const out = await processItineraryPhoto(src, "ship.jpg");
    const resolved = resolvePhoto(out.path);
    expect(resolved?.src).toBe(`/api/uploads/${out.path}`);
    expect(resolved?.srcSet).toContain("1100w");
    expect(resolved?.srcSet).toContain("1600w");
  });

  it("writes a 320px grid thumb variant", async () => {
    const src = await makeJpeg(2000, 1000);
    const out = await processItineraryPhoto(src, "thumb.jpg");
    const thumbAbs = path.join(tmpRoot, out.path.replace(".webp", "-320.webp"));
    expect(fs.existsSync(thumbAbs)).toBe(true);
    const thumbMeta = await sharp(thumbAbs).metadata();
    expect(thumbMeta.width).toBe(320);
    expect(thumbMeta.format).toBe("webp");
  });

  it("files the media row by kind with an auto-label", async () => {
    const { addMediaRecord } = await import("@/lib/media");
    const mock = addMediaRecord as unknown as { mock: { calls: unknown[][] } };
    mock.mock.calls.length = 0;
    const src = await makeJpeg(800, 600);
    await processItineraryPhoto(src, "hotel.jpg", {
      kind: "stay",
      label: "  Hotel Niwa   Tokyo ",
    });
    expect(mock.mock.calls).toHaveLength(1);
    const arg = mock.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.category).toBe("stays");
    expect(arg.caption).toBe("Hotel Niwa Tokyo");
  });

  it("never labels flight photos (titles can contain client names)", async () => {
    const { addMediaRecord } = await import("@/lib/media");
    const mock = addMediaRecord as unknown as { mock: { calls: unknown[][] } };
    mock.mock.calls.length = 0;
    const src = await makeJpeg(800, 600);
    await processItineraryPhoto(src, "plane.jpg", {
      kind: "segment:flight",
      label: "Flight for the Smiths",
    });
    const arg = mock.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.category).toBe("transport");
    expect(arg.caption).toBeUndefined();
  });

  it("unknown kinds fall back to other without failing the upload", async () => {
    const { addMediaRecord } = await import("@/lib/media");
    const mock = addMediaRecord as unknown as { mock: { calls: unknown[][] } };
    mock.mock.calls.length = 0;
    const src = await makeJpeg(800, 600);
    const out = await processItineraryPhoto(src, "misc.jpg", { kind: "bogus" });
    expect(out.path).toMatch(/\.webp$/);
    const arg = mock.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.category).toBe("other");
  });
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});
