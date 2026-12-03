// Hero preset contrast (bug-hunt pass4-seams R2): every cover
// preset Myah can pick must hold its subtitle (text-lg, normal
// text) at WCAG AA 4.5:1 on BOTH gradient ends, and its title
// (large bold text) at 3:1. Colours are parsed from the actual
// Tailwind classes in PRESETS so the test can't drift from what
// renders. Mirrors lib/theme/contrast.test.ts for site palettes.

import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import HeroBanner, {
  PRESETS,
  BRAND_DEFAULT_FROM,
  BRAND_DEFAULT_TO,
} from "./HeroBanner";
import { contrastRatio, darkenHex } from "@/lib/theme";
import { PALETTES } from "@/lib/theme/palettes";

// Tailwind 3.4 default palette hexes for the tokens PRESETS uses.
const TAILWIND_HEX: Record<string, string> = {
  white: "#ffffff",
  "gray-900": "#111827",
  "blue-700": "#1d4ed8",
  "cyan-700": "#0e7490",
  "amber-300": "#fcd34d",
  "amber-900": "#78350f",
  "amber-950": "#451a03",
  "orange-400": "#fb923c",
  "orange-600": "#ea580c",
  "orange-700": "#c2410c",
  "emerald-700": "#047857",
  "teal-700": "#0f766e",
  "rose-600": "#e11d48",
  "slate-800": "#1e293b",
};

function hexFor(token: string): string {
  const hex = TAILWIND_HEX[token];
  if (!hex) {
    throw new Error(
      `Unknown Tailwind colour token "${token}" — add its hex to TAILWIND_HEX`
    );
  }
  return hex;
}

function parsePreset(classes: string): { text: string; stops: string[] } {
  let text = "";
  const stops: string[] = [];
  for (const cls of classes.split(/\s+/)) {
    if (cls.startsWith("text-")) text = hexFor(cls.slice(5));
    else if (cls.startsWith("from-")) stops.push(hexFor(cls.slice(5)));
    else if (cls.startsWith("to-")) stops.push(hexFor(cls.slice(3)));
    else if (cls.startsWith("bg-") && !cls.startsWith("bg-gradient")) {
      stops.push(hexFor(cls.slice(3)));
    }
  }
  if (!text || stops.length === 0) {
    throw new Error(`Could not parse preset classes: ${classes}`);
  }
  return { text, stops };
}

describe("hero preset contrast", () => {
  for (const [name, classes] of Object.entries(PRESETS)) {
    const { text, stops } = parsePreset(classes);
    for (const stop of stops) {
      it(`${name}: subtitle clears 4.5:1 on ${stop}`, () => {
        expect(contrastRatio(text, stop)).toBeGreaterThanOrEqual(4.5);
      });
      it(`${name}: title clears 3:1 on ${stop}`, () => {
        expect(contrastRatio(text, stop)).toBeGreaterThanOrEqual(3);
      });
    }
  }

  it("brand default gradient holds full white at 4.5:1 on both ends", () => {
    expect(contrastRatio("#ffffff", BRAND_DEFAULT_FROM)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#ffffff", BRAND_DEFAULT_TO)).toBeGreaterThanOrEqual(4.5);
  });

  for (const palette of PALETTES) {
    it(`brand gradient from ${palette.name} primary holds white at 4.5:1`, () => {
      expect(contrastRatio("#ffffff", palette.primary)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio("#ffffff", darkenHex(palette.primary, 0.72))
      ).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("brand subtitle renders at full white (no opacity fade)", () => {
    render(<HeroBanner title="Trip" subtitle="Dates" preset="brand" />);
    expect(screen.getByText("Dates").className).not.toContain("text-white/");
  });

  it("photo subtitle renders at full white (no opacity fade)", () => {
    render(
      <HeroBanner title="Trip" subtitle="Dates" preset="brand" image="/x.jpg" />
    );
    expect(screen.getByText("Dates").className).not.toContain("text-white/");
  });
});
