// @vitest-environment node
// Palette contrast (settings surface, 2026-11-30): every
// palette's text colour on white, and the on-colour on each
// swatch, must clear WCAG AA 4.5:1. Uses the real
// ThemeProvider helpers (onColorFor, darkenForTextOnWhite).

import { describe, it, expect } from "vitest";
import { darkenForTextOnWhite, onColorFor } from "./index";
import { PALETTES } from "./palettes";

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("palette contrast", () => {
  for (const palette of PALETTES) {
    it(`${palette.name}: primary text on white clears 4.5:1`, () => {
      expect(contrast(darkenForTextOnWhite(palette.primary), "#ffffff")).toBeGreaterThanOrEqual(
        4.5
      );
    });

    it(`${palette.name}: on-colour on primary clears 4.5:1`, () => {
      expect(contrast(onColorFor(palette.primary), palette.primary)).toBeGreaterThanOrEqual(
        4.5
      );
    });

    it(`${palette.name}: on-colour on accent clears 4.5:1`, () => {
      expect(contrast(onColorFor(palette.accent), palette.accent)).toBeGreaterThanOrEqual(
        4.5
      );
    });
  }
});
