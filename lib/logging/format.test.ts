import { describe, it, expect } from "vitest";
import { formatActivityDetails } from "./format";

describe("formatActivityDetails", () => {
  it("passes plain text through untouched", () => {
    expect(formatActivityDetails("Updated site settings", "update", "settings")).toBe(
      "Updated site settings"
    );
    expect(formatActivityDetails("Exported clients to CSV", "export", "client")).toBe(
      "Exported clients to CSV"
    );
  });

  it("humanizes settings group JSON (phone save)", () => {
    const details = JSON.stringify({
      group: "colours",
      via: "m",
      changes: [
        { key: "primary_color", from: "#111111", to: "#222222" },
        { key: "accent_color", from: "#333333", to: "#444444" },
      ],
    });
    expect(formatActivityDetails(details, "update", "settings")).toBe(
      "Site settings updated via phone: colours (primary colour, accent colour)"
    );
  });

  it("humanizes settings JSON with social keys and no changes list", () => {
    expect(
      formatActivityDetails(JSON.stringify({ group: "links", via: "m", changes: [] }), "update", "settings")
    ).toBe("Site settings updated via phone: links");
    const withKeys = JSON.stringify({
      group: "links",
      via: "m",
      changes: [{ key: "tiktok_url", from: "", to: "https://www.tiktok.com/@x" }],
    });
    expect(formatActivityDetails(withKeys, "update", "settings")).toBe(
      "Site settings updated via phone: links (TikTok)"
    );
  });

  it("humanizes media JSON (string change keys, desktop)", () => {
    const details = JSON.stringify({ via: "desktop", changes: ["caption", "altText"] });
    expect(formatActivityDetails(details, "update", "media")).toBe(
      "Photo updated on the computer: label, description"
    );
  });

  it("humanizes inquiry conversion JSON", () => {
    const details = JSON.stringify({ via: "inquiry", inquiryId: 7, portalName: "Smith Family" });
    expect(formatActivityDetails(details, "create", "portal")).toBe(
      "Trip started from an inquiry: Smith Family"
    );
  });

  it("never leaks raw JSON: unrecognized shapes fall back to action + entity", () => {
    expect(formatActivityDetails('{"weird":true}', "update", "settings")).toBe("Site settings updated");
    expect(formatActivityDetails("{not json", "update", "media")).toBe("Photo updated");
    expect(formatActivityDetails(null, "export", "client")).toBe("Client exported");
    expect(formatActivityDetails("", "delete", null)).toBe("deleted");
  });
});
