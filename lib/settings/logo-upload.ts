/**
 * Logo upload processing (settings surface v1.2, 2026-11-30).
 * One upload → one WebP in data/uploads/brand/, EXIF baked in
 * then stripped, fitted inside 800×320 without enlargement,
 * alpha preserved (logos are often transparent PNGs). The
 * filename is the content hash, so the same bytes always land
 * on the same file + media row (dedupe). The upload never sets
 * the logo_path setting — the logo group PATCH does that.
 */

import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import sharp from "sharp";
import { fileTypeFromBuffer } from "file-type";
import { addMediaRecord, findMediaByPath } from "@/lib/media";

const UPLOADS_DIR =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

export const MAX_LOGO_BYTES = 8 * 1024 * 1024;
export const LOGO_FOLDER = "brand";

export class LogoError extends Error {
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

const ACCEPTED = new Set(["jpg", "jpeg", "png", "webp"]);

export interface ProcessedLogo {
  mediaId: number;
  /** Relative stored path, e.g. "brand/logo-abc123.webp". */
  path: string;
  width: number;
  height: number;
}

export async function processLogoUpload(
  buffer: Buffer,
  originalName: string
): Promise<ProcessedLogo> {
  if (buffer.length === 0) {
    throw new LogoError("Pick a logo first.");
  }
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new LogoError("That logo is too large. Please choose one under 8 MB.");
  }

  // Magic bytes decide, never the filename: a text file renamed
  // .png (or an SVG/GIF) is rejected here.
  let detected;
  try {
    detected = await fileTypeFromBuffer(new Uint8Array(buffer));
  } catch {
    detected = undefined;
  }
  if (!detected || !ACCEPTED.has(detected.ext)) {
    throw new LogoError(
      "That logo format isn't supported yet. Please choose a JPG, PNG, or WebP."
    );
  }

  const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 12);
  const fileName = `logo-${hash}.webp`;
  const relPath = `${LOGO_FOLDER}/${fileName}`;

  // Same bytes → same file + row. Never reprocess.
  const existing = await findMediaByPath(relPath);
  if (existing && !existing.deletedAt) {
    const abs = path.join(UPLOADS_DIR, relPath);
    if (fs.existsSync(abs)) {
      const meta = await sharp(abs).metadata();
      return {
        mediaId: existing.id,
        path: relPath,
        width: meta.width ?? 0,
        height: meta.height ?? 0,
      };
    }
  }

  let out: Buffer;
  let info: sharp.OutputInfo;
  try {
    const result = await sharp(buffer, { limitInputPixels: 25_000_000 })
      .rotate() // bake EXIF orientation in before metadata is dropped
      .resize({ width: 800, height: 320, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .webp({ quality: 90, alphaQuality: 100 })
      .toBuffer({ resolveWithObject: true });
    out = result.data;
    info = result.info;
  } catch {
    throw new LogoError("That logo could not be read. Please try a different one.");
  }

  const folderPath = path.join(UPLOADS_DIR, LOGO_FOLDER);
  fs.mkdirSync(folderPath, { recursive: true });
  const absPath = path.join(folderPath, fileName);
  const tmpPath = `${absPath}.tmp`;
  fs.writeFileSync(tmpPath, out);
  fs.renameSync(tmpPath, absPath);

  const rows = await addMediaRecord({
    filePath: relPath,
    fileName: originalName || fileName,
    fileType: "image/webp",
    fileSize: out.length,
    folder: LOGO_FOLDER,
    category: "other",
  });
  const row = rows[0];
  if (!row) {
    throw new LogoError("That logo could not be saved. Please try again.", 500);
  }

  return { mediaId: row.id, path: relPath, width: info.width, height: info.height };
}
