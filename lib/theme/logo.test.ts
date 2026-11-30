// @vitest-environment node
// resolveLogoSrc + safeHttpUrl (settings surface P1, 2026-11-30):
// the header logo resolves every stored shape to a browser-ready
// URL, and only plain http(s) values are safe to render as hrefs.

import { describe, it, expect } from "vitest";
import { resolveLogoSrc, safeHttpUrl } from "./index";

describe("resolveLogoSrc", () => {
  it("passes the phone's full form through", () => {
    expect(resolveLogoSrc("/api/uploads/brand/logo-abc123.webp")).toBe(
      "/api/uploads/brand/logo-abc123.webp"
    );
  });

  it("prefixes a bare media-library path", () => {
    expect(resolveLogoSrc("general/1234-logo.webp")).toBe(
      "/api/uploads/general/1234-logo.webp"
    );
  });

  it("rewrites the stale /uploads/ form", () => {
    expect(resolveLogoSrc("/uploads/general/logo.webp")).toBe(
      "/api/uploads/general/logo.webp"
    );
  });

  it("keeps static /images assets and absolute URLs", () => {
    expect(resolveLogoSrc("/images/logo.png")).toBe("/images/logo.png");
    expect(resolveLogoSrc("https://cdn.example.com/logo.png")).toBe(
      "https://cdn.example.com/logo.png"
    );
  });

  it("resolves empty and unsafe values to no logo", () => {
    expect(resolveLogoSrc("")).toBe("");
    expect(resolveLogoSrc("   ")).toBe("");
    expect(resolveLogoSrc(null)).toBe("");
    expect(resolveLogoSrc(undefined)).toBe("");
    expect(resolveLogoSrc("../secret.png")).toBe("");
    expect(resolveLogoSrc("general\\logo.png")).toBe("");
    expect(resolveLogoSrc("/etc/passwd")).toBe("");
    expect(resolveLogoSrc("javascript:alert(1)")).toBe("");
  });

  it("trims surrounding whitespace", () => {
    expect(resolveLogoSrc("  /api/uploads/brand/logo.webp  ")).toBe(
      "/api/uploads/brand/logo.webp"
    );
  });
});

describe("safeHttpUrl", () => {
  it("accepts http and https", () => {
    expect(safeHttpUrl("https://www.instagram.com/mycaltravels")).toBe(
      "https://www.instagram.com/mycaltravels"
    );
    expect(safeHttpUrl("http://youtube.com/@mycaltravels")).toBe(
      "http://youtube.com/@mycaltravels"
    );
    expect(safeHttpUrl("  https://example.com  ")).toBe("https://example.com");
  });

  it("rejects dangerous and non-URL values", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBe("");
    expect(safeHttpUrl("JaVaScRiPt:alert(1)")).toBe("");
    expect(safeHttpUrl("data:text/html,<script>1</script>")).toBe("");
    expect(safeHttpUrl("instagram.com/mycaltravels")).toBe("");
    expect(safeHttpUrl("@mycaltravels")).toBe("");
    expect(safeHttpUrl("")).toBe("");
    expect(safeHttpUrl(null)).toBe("");
    expect(safeHttpUrl(undefined)).toBe("");
  });
});
