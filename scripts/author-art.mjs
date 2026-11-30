/**
 * Author the theme-pack art library as clean geometric one-ink
 * silhouettes (code-drawn SVG). Writes art-src/<id>.svg for every
 * piece + art-src/sources.json (provenance input for ingestion).
 *
 * Why code-drawn: sourced CC0 clip art for these subjects is
 * mostly heavy photorealistic traces (the test fetch was 1802
 * paths / 571KB) that fail the one-ink elegance gates. Geometric
 * silhouettes converge into one style family by construction.
 * The ingestion pipeline accepts any future sourced SVG dropped
 * into art-src/ with a sources.json entry — pools are data.
 *
 * Run: node scripts/author-art.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "art-src");
mkdirSync(outDir, { recursive: true });

const svg = (viewBox, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>\n`;
const P = (d, extra = "") => `<path d="${d}"${extra}/>`;
const R = (x, y, w, h, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}"${extra}/>`;
const C = (cx, cy, r, extra = "") => `<circle cx="${cx}" cy="${cy}" r="${r}"${extra}/>`;
const rot = (deg, cx = 24, cy = 24) => ` transform="rotate(${deg} ${cx} ${cy})"`;

// ------------------------------------------------------------------
// Divider glyphs — 48x48 grid
// ------------------------------------------------------------------

const petal = "M24 25 C20.6 18 20 11.5 22.4 6.8 L24 9.2 L25.6 6.8 C28 11.5 27.4 18 24 25 Z";
const sakura =
  [0, 72, 144, 216, 288].map((a) => P(petal, a ? rot(a) : "")).join("") + C(24, 24, 2.6);

const torii =
  P("M5 9.5 Q24 5.5 43 9.5 L43 14 Q24 10.5 5 14 Z") +
  R(10, 18, 28, 3.6) +
  P("M13 14 L17.5 14 L16.8 42 L13.8 42 Z") +
  P("M30.5 14 L35 14 L34.2 42 L31.2 42 Z") +
  R(22.4, 14, 3.2, 6);

const lantern =
  C(24, 6.5, 2.4) +
  P("M14 15 L34 15 L30.5 10.5 L17.5 10.5 Z") +
  R(18, 17, 12, 9) +
  R(22, 26, 4, 6) +
  P("M17 38 L31 38 L28.5 32 L19.5 32 Z") +
  R(15.5, 38, 17, 3);

const koi = P(
  "M7 24 C14 14.5 28 11.5 36.5 18.5 L43 11 C43.8 19.5 43.8 28.5 43 37 L36.5 29.5 C28 36.5 14 33.5 7 24 Z"
);

const bambooGlyph =
  R(21, 5, 6, 10, ' rx="2"') +
  R(21, 17.5, 6, 10, ' rx="2"') +
  R(21, 30, 6, 12, ' rx="2"') +
  P("M27 12 C33 6 39 5 43 7 C39 12 33 14 27 14 Z") +
  P("M21 24 C15 18 9 17 5 19 C9 24 15 26 21 26 Z");

const crane =
  P(
    "M5 36 A19 19 0 0 1 43 36 Z " +
      "M23 34.5 L11.5 22.5 L13.3 20.8 L24.2 32.6 Z " +
      "M23.2 34.8 L18.5 18.2 L20.7 17.4 L24.6 32.8 Z " +
      "M24.8 34.8 L27.4 17.4 L29.6 18.2 L24.9 32.8 Z " +
      "M25 34.5 L34.8 20.8 L36.6 22.5 L23.9 32.6 Z",
    ' fill-rule="evenodd"'
  ) +
  R(22.6, 34, 2.8, 9, ' rx="1.4"') +
  C(24, 37.5, 1.7);

const palmGlyph =
  P("M21.5 44 C23 34 24 26 23.5 17 L27.5 17 C26.5 26 26.5 34 27.5 44 Z") +
  P("M25.5 17 C18 9 10 7 4 10 C10 15 18 17 25.5 19 Z") +
  P("M25.5 17 C33 9 41 7 47 10 C41 15 33 17 25.5 19 Z") +
  P("M25.5 16 C23 8 24 3 28 1 C29 7 28.5 12 27.5 17 Z") +
  C(22.5, 19.5, 2.2) +
  C(28.5, 19.5, 2.2);

const shell = P(
  "M24 42 L8 25 A16.5 16.5 0 0 1 12.5 14.5 A16.5 16.5 0 0 1 24 9.5 A16.5 16.5 0 0 1 35.5 14.5 A16.5 16.5 0 0 1 40 25 Z " +
    "M23.2 38 L15.5 17.5 L17.8 16.4 L24 36.4 Z " +
    "M23.2 38 L23 13.5 L25.2 13.5 L25 38 Z " +
    "M24.8 38 L30.4 16.4 L32.7 17.5 L24.9 36.4 Z",
  ' fill-rule="evenodd"'
);

const sunRay = "M24 3 L27 12 L21 12 Z";
const sun =
  C(24, 24, 8) +
  [0, 45, 90, 135, 180, 225, 270, 315].map((a) => P(sunRay, a ? rot(a) : "")).join("");

const waveGlyph = P(
  "M5 36 C12 22 27 15 39 20 C33 21 29 25 29.5 30 C30 35 35 37.5 43 37.5 L43 41 L5 41 Z"
);

const starfish = P(
  "M24 5 L28.5 17.5 L42 15.5 L33 25 L38.5 38 L24 31.5 L9.5 38 L15 25 L6 15.5 L19.5 17.5 Z"
);

const towerGlyph =
  P("M24 3 L27.5 18 L34 44 L28.5 44 L24 29 L19.5 44 L14 44 L20.5 18 Z") +
  R(19, 21, 10, 2.6) +
  R(16.5, 33, 15, 2.6);

const bridgeGlyph =
  R(4, 29, 40, 3.2) +
  R(10, 12, 3.4, 30) +
  R(34.6, 12, 3.4, 30) +
  P("M4 29 C14 17 34 17 44 29 L44 25.5 C34 14.5 14 14.5 4 25.5 Z");

const dome =
  P(
    "M9 31 A15 15 0 0 1 39 31 Z " +
      "M16.6 31 L16.6 25.4 A7.6 7.6 0 0 1 19.4 25.4 L19.4 31 Z " +
      "M22.6 31 L22.6 23.8 A1.4 1.4 0 0 1 25.4 23.8 L25.4 31 Z " +
      "M28.6 31 L28.6 25.4 A7.6 7.6 0 0 1 31.4 25.4 L31.4 31 Z",
    ' fill-rule="evenodd"'
  ) +
  R(23, 8, 2, 7) +
  P("M25 8 L32 10.5 L25 13 Z") +
  R(7, 33, 34, 3) +
  R(11, 36, 26, 7);

const arch = P(
  "M8 42 L8 10 L40 10 L40 42 L31 42 L31 26 A7 7 0 0 0 17 26 L17 42 Z",
  ' fill-rule="evenodd"'
);

const pineGlyph =
  P("M24 3 L32 16 L27.5 16 L35 28 L29.5 28 L38 41 L10 41 L18.5 28 L13 28 L20.5 16 L16 16 Z") +
  R(22, 41, 4, 4);

const peakGlyph = P("M3 42 L17 13 L25 25 L31 17 L45 42 Z");

const snowBar = R(22.8, 4, 2.4, 40, ' rx="1.2"');
const snow =
  snowBar +
  `<g transform="rotate(60 24 24)">${snowBar}</g>` +
  `<g transform="rotate(120 24 24)">${snowBar}</g>` +
  P("M24 18 L29.2 21 L29.2 27 L24 30 L18.8 27 L18.8 21 Z");

const cabinGlyph =
  P("M6 24 L24 10 L42 24 L38 24 L38 42 L10 42 L10 24 Z") +
  R(31, 12, 4, 8) +
  R(21, 30, 6, 12);

const compass =
  P(
    "M24 3 A21 21 0 1 0 24 45 A21 21 0 1 0 24 3 Z M24 8 A16 16 0 1 1 24 40 A16 16 0 1 1 24 8 Z",
    ' fill-rule="evenodd"'
  ) + P("M24 12 L27 21 L36 24 L27 27 L24 36 L21 27 L12 24 L21 21 Z");

const sparkle = (cx, cy, r) =>
  P(
    `M${cx} ${cy - r} L${cx + r * 0.22} ${cy - r * 0.22} L${cx + r} ${cy} L${cx + r * 0.22} ${cy + r * 0.22} L${cx} ${cy + r} L${cx - r * 0.22} ${cy + r * 0.22} L${cx - r} ${cy} L${cx - r * 0.22} ${cy - r * 0.22} Z`
  );
const stars = sparkle(17, 17, 11) + sparkle(34, 30, 8) + sparkle(30, 12, 5);

const leaf =
  P("M38 8 C24 10 12 20 10 36 C26 34 36 24 38 8 Z") +
  P("M10 38 C14 30 22 20 34 12 L36 14 C26 22 18 31 13 40 Z");

const waveBand = (y) =>
  P(`M4 ${y} C12 ${y - 6} 20 ${y + 6} 28 ${y} C34 ${y - 4.5} 39 ${y + 3} 44 ${y} L44 ${y + 4} C39 ${y + 7} 34 ${y - 0.5} 28 ${y + 4} C20 ${y + 10} 12 ${y - 2} 4 ${y + 4} Z`);
const waveLines = waveBand(14) + waveBand(26) + waveBand(38);

// ------------------------------------------------------------------
// Cover horizons — 1200x160 grid, silhouette rises from bottom edge
// ------------------------------------------------------------------

const base = (skyline) => `M0 160 L0 160 ${skyline} L1200 160 Z`;

const pagodaAt = (x, w, h, baseY) => {
  // Five stacked roof tiers, narrowing upward.
  const tiers = 5;
  const tierH = h / tiers;
  let d = "";
  for (let i = 0; i < tiers; i++) {
    const tw = w * (1 - i * 0.13);
    const tx = x + (w - tw) / 2;
    const ty = baseY - (i + 1) * tierH;
    d += `M${tx} ${ty + tierH} L${tx + tw * 0.18} ${ty + tierH * 0.45} L${tx + tw / 2} ${ty} L${tx + tw * 0.82} ${ty + tierH * 0.45} L${tx + tw} ${ty + tierH} Z `;
  }
  return P(d.trim());
};

const fujiCover =
  P("M0 160 L0 128 L250 128 L400 38 L440 52 L470 44 L620 128 L1200 128 L1200 160 Z") +
  pagodaAt(830, 150, 105, 160) +
  P("M700 160 L760 128 L900 128 L960 160 Z");

const toriiAt = (x, w, h, baseY) => {
  const s = w / 100;
  const top = baseY - h;
  return (
    P(`M${x} ${top + 8 * s} Q${x + 50 * s} ${top} ${x + 100 * s} ${top + 8 * s} L${x + 100 * s} ${top + 16 * s} Q${x + 50 * s} ${top + 9 * s} ${x} ${top + 16 * s} Z`) +
    R(x + 14 * s, top + 26 * s, 72 * s, 7 * s) +
    P(`M${x + 22 * s} ${top + 16 * s} L${x + 30 * s} ${top + 16 * s} L${x + 29 * s} ${baseY} L${x + 23 * s} ${baseY} Z`) +
    P(`M${x + 70 * s} ${top + 16 * s} L${x + 78 * s} ${top + 16 * s} L${x + 77 * s} ${baseY} L${x + 71 * s} ${baseY} Z`)
  );
};

const kyotoCover =
  P("M0 160 L0 138 L180 138 L240 116 L420 116 L480 138 L1200 138 L1200 160 Z") +
  toriiAt(520, 170, 120, 160) +
  pagodaAt(90, 120, 92, 160);

const seigaiha = (() => {
  let d = "";
  const r = 60;
  for (let row = 0; row < 3; row++) {
    const y = 160 - row * 34;
    const off = row % 2 ? r : 0;
    for (let x = -r + off; x < 1200 + r; x += r * 2) {
      d += `M${x} ${y} A${r} ${r} 0 0 1 ${x + r * 2} ${y} L${x + r * 2} ${y + 10} A${r} ${r} 0 0 0 ${x} ${y + 10} Z `;
    }
  }
  return P(d.trim());
})();

const bambooCover = (() => {
  let body = "";
  const stalks = [
    [70, 128], [220, 96], [360, 140], [510, 108],
    [660, 132], [810, 100], [950, 124], [1090, 92],
  ];
  for (const [x, h] of stalks) {
    const top = 160 - h;
    const seg = h / 2 - 4;
    body += R(x, top, 20, seg, ' rx="6"');
    body += R(x, top + seg + 8, 20, seg, ' rx="6"');
    body += P(`M${x + 20} ${top + 10} C${x + 58} ${top - 16} ${x + 88} ${top - 14} ${x + 112} ${top} C${x + 82} ${top + 14} ${x + 48} ${top + 20} ${x + 20} ${top + 22} Z`);
    body += P(`M${x} ${top + 26} C${x - 36} ${top + 4} ${x - 62} ${top + 6} ${x - 82} ${top + 18} C${x - 56} ${top + 30} ${x - 26} ${top + 36} ${x} ${top + 38} Z`);
  }
  return body;
})();

const palmAt = (x, h, baseY, flip = 1) => {
  const top = baseY - h;
  const lean = 26 * flip;
  const cx = x + lean + 8;
  return (
    P(`M${x} ${baseY} C${x + lean * 0.4} ${baseY - h * 0.5} ${x + lean * 0.8} ${top + h * 0.25} ${x + lean} ${top} L${x + lean + 17} ${top} C${x + lean + 13} ${top + h * 0.3} ${x + lean + 15} ${baseY - h * 0.45} ${x + 20} ${baseY} Z`) +
    P(`M${cx} ${top + 6} C${cx - 52} ${top - 30} ${cx - 98} ${top - 26} ${cx - 122} ${top - 2} C${cx - 78} ${top + 10} ${cx - 32} ${top + 14} ${cx} ${top + 15} Z`) +
    P(`M${cx} ${top + 6} C${cx + 60} ${top - 32} ${cx + 106} ${top - 28} ${cx + 130} ${top - 4} C${cx + 86} ${top + 8} ${cx + 40} ${top + 13} ${cx} ${top + 15} Z`) +
    P(`M${cx} ${top + 4} C${cx - 10} ${top - 40} ${cx - 2} ${top - 60} ${cx + 16} ${top - 66} C${cx + 22} ${top - 38} ${cx + 18} ${top - 16} ${cx + 8} ${top + 6} Z`) +
    P(`M${cx - 2} ${top + 10} C${cx - 46} ${top + 2} ${cx - 78} ${top + 12} ${cx - 96} ${top + 32} C${cx - 62} ${top + 30} ${cx - 28} ${top + 22} ${cx - 2} ${top + 18} Z`) +
    P(`M${cx + 2} ${top + 10} C${cx + 46} ${top} ${cx + 80} ${top + 10} ${cx + 100} ${top + 30} C${cx + 66} ${top + 29} ${cx + 30} ${top + 21} ${cx + 2} ${top + 18} Z`)
  );
};

const palmsCover =
  P("M0 160 L0 140 C300 122 700 122 1200 140 L1200 160 Z") +
  palmAt(300, 118, 152, 1) +
  palmAt(820, 96, 154, -1);

const surfCover = P(
  "M0 160 L0 118 C180 60 420 18 660 26 C540 34 470 66 478 104 C486 140 560 152 700 150 L1200 150 L1200 160 Z"
);

const islandCover =
  P("M0 160 L0 146 L360 146 C470 104 730 104 840 146 L1200 146 L1200 160 Z") +
  palmAt(560, 92, 128, 1);

const skylineCover = (() => {
  const buildings = [
    [0, 90, 70], [80, 60, 110], [150, 110, 84], [250, 70, 130], [330, 120, 96],
    [440, 64, 140], [514, 100, 76], [604, 84, 118], [698, 130, 88], [818, 70, 124],
    [898, 96, 70], [984, 120, 100], [1094, 106, 82],
  ];
  let body = "";
  for (const [x, w, h] of buildings) body += R(x, 160 - h, w, h);
  body += R(272, 160 - 146, 6, 18); // antenna
  body += P("M632 160 L632 128 L668 128 L668 160 Z M626 128 L674 128 L668 116 L632 116 Z"); // water tower block
  return body;
})();

const bridgeCover =
  P("M0 160 L0 138 L1200 138 L1200 160 Z") +
  R(300, 34, 22, 126) +
  R(878, 34, 22, 126) +
  P("M0 138 C200 60 420 40 600 78 C780 40 1000 60 1200 138 L1200 126 C1000 52 780 30 600 66 C420 30 200 52 0 126 Z") +
  P("M311 40 L889 40 L889 48 L311 48 Z");

const towerCover =
  P("M0 160 L0 126 L180 126 L240 100 L430 100 L500 126 L1200 126 L1200 160 Z") +
  P("M748 160 L776 44 L800 8 L824 44 L852 160 Z") +
  R(764, 92, 72, 9) +
  R(756, 128, 88, 9) +
  R(796, 0, 8, 14);

const peaksCover = P(
  "M0 160 L0 118 L150 52 L250 104 L390 26 L520 96 L640 44 L780 108 L900 36 L1030 98 L1200 58 L1200 160 Z"
);

const pineAt = (x, h, baseY) => {
  const w = h * 0.62;
  const top = baseY - h;
  return P(
    `M${x + w / 2} ${top} L${x + w * 0.78} ${top + h * 0.34} L${x + w * 0.62} ${top + h * 0.34} L${x + w * 0.9} ${top + h * 0.62} L${x + w * 0.72} ${top + h * 0.62} L${x + w} ${baseY} L${x} ${baseY} L${x + w * 0.28} ${top + h * 0.62} L${x + w * 0.1} ${top + h * 0.62} L${x + w * 0.38} ${top + h * 0.34} L${x + w * 0.22} ${top + h * 0.34} Z`
  );
};

const pinesCover = (() => {
  let body = P("M0 160 L0 148 L1200 148 L1200 160 Z");
  const trees = [[40, 96], [150, 128], [280, 84], [380, 116], [500, 92], [600, 134], [730, 88], [830, 120], [950, 96], [1050, 126]];
  for (const [x, h] of trees) body += pineAt(x, h, 160);
  return body;
})();

const lodgeCover =
  P("M0 160 L0 122 L200 62 L340 112 L520 40 L700 108 L880 56 L1200 118 L1200 160 Z") +
  P("M470 160 L470 104 L600 62 L730 104 L730 160 Z") +
  P("M452 108 L600 58 L748 108 L730 108 L600 70 L470 108 Z") +
  R(662, 78, 18, 34) +
  pineAt(360, 92, 160) +
  pineAt(770, 104, 160);

const wavesCover = (() => {
  let body = "";
  const rows = [132, 108, 84];
  for (const y of rows) {
    body += P(
      `M0 ${y + 16} C120 ${y - 12} 240 ${y + 30} 360 ${y + 6} C480 ${y - 18} 600 ${y + 24} 720 ${y + 4} C840 ${y - 16} 960 ${y + 26} 1080 ${y + 6} C1140 ${y - 4} 1180 ${y + 8} 1200 ${y + 10} L1200 ${y + 26} C1080 ${y + 44} 960 ${y + 6} 840 ${y + 30} C720 ${y + 52} 600 ${y + 8} 480 ${y + 34} C360 ${y + 56} 240 ${y + 14} 120 ${y + 40} C80 ${y + 48} 40 ${y + 36} 0 ${y + 30} Z`
    );
  }
  body += P("M0 160 L0 150 L1200 150 L1200 160 Z");
  return body;
})();

const hillsCover =
  P("M0 160 L0 118 C220 78 420 96 600 116 C780 136 980 96 1200 116 L1200 160 Z") +
  pineAt(880, 78, 132) +
  pineAt(950, 58, 138);

// ------------------------------------------------------------------
// Piece table: id -> {viewBox, body, kind}
// ------------------------------------------------------------------

const D = "0 0 48 48";
const CV = "0 0 1200 160";

const PIECES = {
  "japan-cover-fuji": [CV, fujiCover, "cover"],
  "japan-cover-kyoto": [CV, kyotoCover, "cover"],
  "japan-cover-waves": [CV, seigaiha, "cover"],
  "japan-cover-bamboo": [CV, bambooCover, "cover"],
  "japan-divider-sakura": [D, sakura, "divider"],
  "japan-divider-torii": [D, torii, "divider"],
  "japan-divider-lantern": [D, lantern, "divider"],
  "japan-divider-koi": [D, koi, "divider"],
  "japan-divider-bamboo": [D, bambooGlyph, "divider"],
  "japan-divider-crane": [D, crane, "divider"],
  "beach-cover-palms": [CV, palmsCover, "cover"],
  "beach-cover-surf": [CV, surfCover, "cover"],
  "beach-cover-island": [CV, islandCover, "cover"],
  "beach-divider-palm": [D, palmGlyph, "divider"],
  "beach-divider-shell": [D, shell, "divider"],
  "beach-divider-sun": [D, sun, "divider"],
  "beach-divider-wave": [D, waveGlyph, "divider"],
  "beach-divider-starfish": [D, starfish, "divider"],
  "city-cover-skyline": [CV, skylineCover, "cover"],
  "city-cover-bridge": [CV, bridgeCover, "cover"],
  "city-cover-tower": [CV, towerCover, "cover"],
  "city-divider-tower": [D, towerGlyph, "divider"],
  "city-divider-bridge": [D, bridgeGlyph, "divider"],
  "city-divider-dome": [D, dome, "divider"],
  "city-divider-arch": [D, arch, "divider"],
  "alpine-cover-peaks": [CV, peaksCover, "cover"],
  "alpine-cover-pines": [CV, pinesCover, "cover"],
  "alpine-cover-lodge": [CV, lodgeCover, "cover"],
  "alpine-divider-pine": [D, pineGlyph, "divider"],
  "alpine-divider-peak": [D, peakGlyph, "divider"],
  "alpine-divider-snow": [D, snow, "divider"],
  "alpine-divider-cabin": [D, cabinGlyph, "divider"],
  "uni-cover-waves": [CV, wavesCover, "cover"],
  "uni-cover-hills": [CV, hillsCover, "cover"],
  "uni-divider-compass": [D, compass, "divider"],
  "uni-divider-stars": [D, stars, "divider"],
  "uni-divider-leaf": [D, leaf, "divider"],
  "uni-divider-wave": [D, waveLines, "divider"],
};

const sources = {};
for (const [id, [viewBox, body, kind]] of Object.entries(PIECES)) {
  writeFileSync(join(outDir, `${id}.svg`), svg(viewBox, body));
  sources[id] = {
    kind,
    source: "house-authored geometric silhouette (code-drawn, scripts/author-art.mjs)",
    licence: "Original work for MyCalTravels — no third-party rights",
    retrieved: "2026-11-29",
  };
}
writeFileSync(join(outDir, "sources.json"), JSON.stringify(sources, null, 2) + "\n");
console.log(`Wrote ${Object.keys(PIECES).length} pieces to art-src/`);
