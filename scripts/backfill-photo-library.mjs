#!/usr/bin/env node
/**
 * One-off backfill for the photo library (migration 0041):
 *  1. Assign media.category (+ caption where unambiguous) to
 *     itinerary-photos rows that predate the column, by reverse-
 *     looking-up which stay/segment references each path.
 *     Multiple contexts → "other", no caption. No references →
 *     "other". Captions are only filled when empty, and never for
 *     travel segments (titles can contain client names).
 *  2. Generate missing -320 grid-thumb variants for existing files.
 *
 * Idempotent: safe to re-run. Run from the app root:
 *   node scripts/backfill-photo-library.mjs
 * DB: data/site.db (or $SITE_DB). Uploads: data/uploads (or
 * $UPLOADS_DIR). Take a DB snapshot before running on prod.
 */
import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import sharp from "sharp";

const dbPath = process.env.SITE_DB || path.join(process.cwd(), "data", "site.db");
const uploadsDir =
  process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");

const db = new Database(dbPath);

const SEGMENT_CATEGORY = {
  meal: "food-drink",
  activity: "sights-activities",
  travel: "transport",
  free_day: "other",
};

function cleanLabel(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\s+/g, " ").slice(0, 200);
  return cleaned || null;
}

const staysForPath = db.prepare(
  "SELECT hotel_name FROM itinerary_stays WHERE image_path = ?"
);
const segmentsForPath = db.prepare(
  "SELECT type, title FROM itinerary_segments WHERE image_path = ?"
);
const updateRow = db.prepare(
  "UPDATE media SET category = ?, caption = COALESCE(NULLIF(caption, ''), ?) WHERE id = ?"
);

const rows = db
  .prepare(
    "SELECT id, file_path, caption FROM media WHERE folder = 'itinerary-photos' AND category IS NULL"
  )
  .all();

let categorized = 0;
let captioned = 0;
let ambiguous = 0;
let unreferenced = 0;

const applyAll = db.transaction(() => {
  for (const row of rows) {
    const stays = staysForPath.all(row.file_path);
    const segments = segmentsForPath.all(row.file_path);

    const contexts = new Set();
    const namesByContext = new Map();
    const addName = (ctx, name) => {
      if (!namesByContext.has(ctx)) namesByContext.set(ctx, new Set());
      const cleaned = cleanLabel(name);
      if (cleaned) namesByContext.get(ctx).add(cleaned);
    };

    for (const s of stays) {
      contexts.add("stays");
      addName("stays", s.hotel_name);
    }
    for (const seg of segments) {
      const ctx = SEGMENT_CATEGORY[seg.type] ?? "other";
      contexts.add(ctx);
      addName(ctx, seg.title);
    }

    let category = "other";
    let caption = null;
    if (contexts.size === 1) {
      category = [...contexts][0];
      if (category === "stays" || category === "food-drink" || category === "sights-activities") {
        const names = [...(namesByContext.get(category) ?? [])];
        if (names.length === 1) caption = names[0];
      }
    } else if (contexts.size > 1) {
      ambiguous++;
    } else {
      unreferenced++;
    }

    updateRow.run(category, caption, row.id);
    categorized++;
    if (caption && !row.caption) captioned++;
  }
});
applyAll();

console.log(
  `[backfill] categories: ${categorized} rows (${captioned} captioned, ${ambiguous} ambiguous→other, ${unreferenced} unreferenced→other)`
);

// --- 320px thumbs for existing files ---
const allRows = db
  .prepare("SELECT file_path FROM media WHERE folder = 'itinerary-photos'")
  .all();
let thumbsMade = 0;
let thumbsSkipped = 0;
for (const row of allRows) {
  const fullAbs = path.join(uploadsDir, row.file_path);
  const thumbAbs = fullAbs.replace(/\.webp$/, "-320.webp");
  if (!fs.existsSync(fullAbs) || fs.existsSync(thumbAbs)) {
    thumbsSkipped++;
    continue;
  }
  try {
    const thumb = await sharp(fullAbs)
      .resize({ width: 320, withoutEnlargement: true })
      .webp({ quality: 70, effort: 4 })
      .toBuffer();
    const tmp = `${thumbAbs}.tmp`;
    await fs.promises.writeFile(tmp, thumb);
    await fs.promises.rename(tmp, thumbAbs);
    thumbsMade++;
  } catch (err) {
    console.warn(`[backfill] thumb failed for ${row.file_path}: ${err.message}`);
  }
}
console.log(`[backfill] thumbs: ${thumbsMade} generated, ${thumbsSkipped} already present/missing source`);

db.close();
