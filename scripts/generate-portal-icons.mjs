/**
 * Portal PWA icons (offline PWA build, 2026-12-01).
 *
 * Renders each theme pack's divider glyph (white) on the pack
 * colour into the four home-screen sizes the manifest + iOS need:
 *   public/icons/portal/<pack>-192.png          (glyph ~68%)
 *   public/icons/portal/<pack>-512.png          (glyph ~68%)
 *   public/icons/portal/<pack>-maskable-512.png (glyph ~55%, safe zone)
 *   public/icons/portal/<pack>-180.png          (apple-touch, ~68%)
 *
 * Glyphs come from art-src/*.svg (the same sources lib/theme/
 * art-assets.ts is generated from). The source SVGs carry no fill
 * attributes — ingestion adds currentColor — so here the fill is
 * set on the wrapping <g> and inherits into every shape.
 *
 * Run from the repo root: node scripts/generate-portal-icons.mjs
 */
import fs from "fs";
import path from "path";
import sharp from "sharp";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "public", "icons", "portal");

const PACKS = [
  { id: "japan", glyph: "japan-divider-sakura.svg", bg: "#1D3557" },
  { id: "beach", glyph: "beach-divider-palm.svg", bg: "#0077B6" },
  { id: "city", glyph: "city-divider-tower.svg", bg: "#374151" },
  { id: "alpine", glyph: "alpine-divider-pine.svg", bg: "#1B4332" },
  { id: "classic", glyph: "uni-divider-compass.svg", bg: "#374151" },
];

const SIZES = [
  { suffix: "192", size: 192, glyphFraction: 0.68 },
  { suffix: "512", size: 512, glyphFraction: 0.68 },
  { suffix: "maskable-512", size: 512, glyphFraction: 0.55 },
  { suffix: "180", size: 180, glyphFraction: 0.68 },
];

function glyphBody(svgText) {
  const match = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svgText);
  if (!match) throw new Error("Could not parse glyph SVG");
  return match[1];
}

function composeSvg(body, bg, size, glyphFraction) {
  const glyphSize = Math.round(size * glyphFraction);
  const offset = (size - glyphSize) / 2;
  const scale = glyphSize / 48; // divider glyphs are viewBox 0 0 48 48
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" fill="${bg}"/>` +
    `<g transform="translate(${offset} ${offset}) scale(${scale})" fill="#FFFFFF">${body}</g>` +
    `</svg>`
  );
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const pack of PACKS) {
    const svgPath = path.join(ROOT, "art-src", pack.glyph);
    const body = glyphBody(fs.readFileSync(svgPath, "utf8"));
    for (const { suffix, size, glyphFraction } of SIZES) {
      const svg = composeSvg(body, pack.bg, size, glyphFraction);
      const outPath = path.join(OUT_DIR, `${pack.id}-${suffix}.png`);
      await sharp(Buffer.from(svg)).png().toFile(outPath);
      const meta = await sharp(outPath).metadata();
      const bytes = fs.statSync(outPath).size;
      console.log(
        `${pack.id}-${suffix}.png  ${meta.width}x${meta.height}  ${bytes} bytes`
      );
      if (meta.width !== size || meta.height !== size) {
        throw new Error(`${outPath}: expected ${size}x${size}, got ${meta.width}x${meta.height}`);
      }
    }
  }
  console.log("Done:", OUT_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
