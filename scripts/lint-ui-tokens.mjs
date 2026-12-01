#!/usr/bin/env node
// UI round 2 (2026-12-01) — token enforcement for the /m app.
//
// Scans /m-scoped TSX (app/m, components/mobile, and the /m-only
// primitives in components/ui) for off-token styling:
//   1. arbitrary px values in classes (use the type/spacing tokens)
//   2. fractional spacing utilities (p-2.5, gap-1.5, mt-0.5…)
//   3. off-scale spacing steps — the scale is 4/8/12/16/24/32/48
//      (Tailwind units 1/2/3/4/6/8/12) for padding/margin/gap/space
//   4. raw hex colours in class strings (use --ui-* tokens)
//   5. raw duration utilities (use duration-press/fade/sheet)
//   6. glyph/emoji chrome (use lucide icons via components/ui/Icon)
//
// Desktop-shared ui files (Input, Button, Card, Modal, Table,
// Pagination, ColorPicker, Autocomplete*, Date/TimeInput,
// ConfirmSubmitButton, SuggestionDropdown, autosave/, toast/) are
// out of scope — desktop adoption is a later parity pass.
//
// A line can opt out with a trailing `lint-ui-allow` comment.
// Run: npm run lint:ui
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

const UI_ALLOWLIST_FILES = new Set([
  "BackLink.tsx",
  "Chip.tsx",
  "EmptyState.tsx",
  "Field.tsx",
  "Icon.tsx",
  "IconBadge.tsx",
  "IconButton.tsx",
  "ListGroup.tsx",
  "ListRow.tsx",
  "PhotoCard.tsx",
  "PhotoTile.tsx",
  "PrivacyPill.tsx",
  "SectionHeader.tsx",
  "SettingsRow.tsx",
  "Sheet.tsx",
  "SheetHeader.tsx",
  "Skeleton.tsx",
  "TabBarItem.tsx",
]);

// Arbitrary px values that are component dimensions, not rhythm.
const PX_ALLOWLIST = [
  "max-w-[560px]", // sheet modal width
  "h-[52px]", // CTA / input height
  "min-h-[52px]", // CTA / tab height
  "min-w-[52px]",
  "min-h-[140px]", // dashboard tile height (UI round 2 Drop 2 spec)
  "min-h-[72px]", // two-line row
  "min-h-[300px]", // TipTap editor floor
  "h-[300px]", // TipTap editor floor
  "min-h-[120px]", // form textarea floor
  "left-[22px]", // toggle-switch knob travel
  "max-w-[220px]", // logo preview cap
  "max-w-[280px]", // empty-state measure
  "max-w-[640px]", // tablet form cap
  "max-w-[960px]", // tablet hub cap
  "max-w-[65ch]",
  "w-[340px]", // two-pane list column
  "h-[90dvh]",
  "max-h-[90dvh]",
  "pb-[max(0.75rem,env(safe-area-inset-bottom))]",
  "pb-[max(1rem,env(safe-area-inset-bottom))]",
  "pt-[max(0.75rem,env(safe-area-inset-top))]",
];

const CLASS_ALLOWLIST = new Set([
  "pb-28", // shell main: tab-bar clearance
  "pb-24", // post editor: docked-toolbar clearance
]);

const SCALE_UNITS = new Set(["0", "1", "2", "3", "4", "6", "8", "12"]);

function collect(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) collect(p, out);
    else if (name.endsWith(".tsx") && !name.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

const files = [
  ...collect(join(ROOT, "app/m"), []),
  ...collect(join(ROOT, "components/mobile"), []),
  ...readdirSync(join(ROOT, "components/ui"))
    .filter((n) => UI_ALLOWLIST_FILES.has(n))
    .map((n) => join(ROOT, "components/ui", n)),
];

const violations = [];

function report(file, lineNo, rule, text) {
  violations.push(`${relative(ROOT, file)}:${lineNo} [${rule}] ${text.trim().slice(0, 120)}`);
}

for (const file of files) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (line.includes("lint-ui-allow")) return;
    // Only inspect lines that look like class strings or JSX text.
    const inClass = /className=/.test(line) || /^\s*["'`]/.test(line) || /`[^`]*`/.test(line);

    // 1. arbitrary px values
    for (const m of line.matchAll(/[a-z-]+-\[[^\]]*?\d+(?:\.\d+)?px[^\]]*?\]/g)) {
      if (PX_ALLOWLIST.includes(m[0])) continue;
      report(file, lineNo, "arbitrary-px", m[0]);
    }

    if (inClass) {
      // 2. fractional spacing
      for (const m of line.matchAll(/(?<!scroll-)\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\d+\.5\b/g)) {
        report(file, lineNo, "fractional-spacing", m[0]);
      }
      // 3. off-scale spacing steps
      for (const m of line.matchAll(/(?<!scroll-)\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-(\d+)\b/g)) {
        if (CLASS_ALLOWLIST.has(m[0])) continue;
        if (!SCALE_UNITS.has(m[1])) report(file, lineNo, "off-scale-spacing", m[0]);
      }
      // 4. raw hex in class strings
      for (const m of line.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) {
        report(file, lineNo, "raw-hex", m[0]);
      }
      // 5. raw durations
      for (const m of line.matchAll(/\bduration-\d+\b/g)) {
        report(file, lineNo, "raw-duration", m[0]);
      }
    }

    // 6. glyph chrome in JSX text / string literals (comments exempt)
    const trimmed = line.trim();
    if (!trimmed.startsWith("//") && !trimmed.startsWith("*") && !trimmed.startsWith("/*")) {
      for (const m of line.matchAll(/[📷🔍✓✕ℹ★☆←→↑↓]/g)) {
        report(file, lineNo, "glyph", m[0]);
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`lint:ui — ${violations.length} violation(s):`);
  for (const v of violations) console.error("  " + v);
  process.exit(1);
}
console.log(`lint:ui — clean (${files.length} files scanned)`);
