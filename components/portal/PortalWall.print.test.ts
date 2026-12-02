// Glance print isolation seam (bug hunt B1, 2026-12-02): the print CSS
// in globals.css keys on [data-has-glance="true"], but nothing ever set
// that attribute, so printing the glance printed the whole wall. These
// source-level assertions pin the two sides of the seam together.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

const wall = readFileSync(
  path.resolve(__dirname, "PortalWall.tsx"),
  "utf8"
);
const css = readFileSync(
  path.resolve(__dirname, "../../app/globals.css"),
  "utf8"
);

describe("glance print isolation", () => {
  it("PortalWall sets data-has-glance from the glance presence", () => {
    expect(wall).toContain('data-has-glance={hasGlance ? "true" : "false"}');
  });

  it("globals.css keeps the glance print-isolation rules on that attribute", () => {
    expect(css).toContain('[data-has-glance="true"] [data-portal-chrome]');
    expect(css).toContain(
      '[data-has-glance="true"] [data-wall-item]:not([data-variant="glance"])'
    );
    expect(css).toContain('[data-has-glance="true"] [data-variant="glance"]');
    expect(css).toContain('[data-has-glance="true"] .glance-day');
  });
});
