// @vitest-environment node
// Per-group baseHash (bug-hunt pass2 R4): hex colour values hash
// case-insensitively so a desktop colour-input save (browsers
// return lowercase) cannot flip the phone hash for a colour
// nobody changed. Non-hex values stay byte-exact.

import { describe, it, expect } from "vitest";
import { createHash } from "crypto";
import { groupHash } from "./hash";

describe("groupHash colour case", () => {
  it("hashes uppercase and lowercase hex identically", () => {
    const upper = groupHash("colours", { primary_color: "#0077B6", accent_color: "#FFB703" });
    const lower = groupHash("colours", { primary_color: "#0077b6", accent_color: "#ffb703" });
    expect(upper).toBe(lower);
  });

  it("still changes for a real colour change", () => {
    const a = groupHash("colours", { primary_color: "#0077b6", accent_color: "#ffb703" });
    const b = groupHash("colours", { primary_color: "#0077b7", accent_color: "#ffb703" });
    expect(a).not.toBe(b);
  });

  it("is unchanged for already-lowercase values (prod hashes stable)", () => {
    const pairs = [
      ["accent_color", "#2563eb"],
      ["primary_color", "#374151"],
    ];
    const expected = createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
    expect(groupHash("colours", { primary_color: "#374151", accent_color: "#2563eb" })).toBe(expected);
  });

  it("keeps non-hex values byte-exact (case-sensitive)", () => {
    const a = groupHash("identity", { site_name: "My Site", tagline: "Hello" });
    const b = groupHash("identity", { site_name: "my site", tagline: "Hello" });
    expect(a).not.toBe(b);
  });

  it("keeps a non-hex colour-group value byte-exact", () => {
    const a = groupHash("colours", { primary_color: "red", accent_color: "#2563eb" });
    const b = groupHash("colours", { primary_color: "RED", accent_color: "#2563eb" });
    expect(a).not.toBe(b);
  });
});
