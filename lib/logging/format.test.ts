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

  it("humanizes media JSON in the {field} shape (phone photo edits, R3)", () => {
    const details = JSON.stringify({
      via: "m",
      changes: [
        { field: "caption", from: "Museum", to: "Temple" },
        { field: "tags", from: [], to: ["tokyo"] },
      ],
    });
    expect(formatActivityDetails(details, "update", "media")).toBe(
      "Photo updated via phone: label, tags"
    );
  });

  it("labels folder + visibility changes and hide/restore verbs (R3)", () => {
    const moved = JSON.stringify({
      via: "m",
      changes: [{ field: "folderId", from: null, to: 4 }],
    });
    expect(formatActivityDetails(moved, "update", "media")).toBe(
      "Photo updated via phone: folder"
    );
    const hidden = JSON.stringify({
      via: "m",
      changes: [{ field: "hidden", from: false, to: true }],
    });
    expect(formatActivityDetails(hidden, "hide", "media")).toBe(
      "Photo hidden via phone: visibility"
    );
    const restored = JSON.stringify({
      via: "m",
      changes: [{ field: "hidden", from: true, to: false }],
    });
    expect(formatActivityDetails(restored, "restore", "media")).toBe(
      "Photo restored via phone: visibility"
    );
  });

  it("reads mixed {key} and {field} change shapes in one row", () => {
    const details = JSON.stringify({
      via: "desktop",
      changes: [{ key: "caption" }, { field: "altText" }, "category"],
    });
    expect(formatActivityDetails(details, "update", "media")).toBe(
      "Photo updated on the computer: label, description, group"
    );
  });

  it("renders label rows (booking sheets, trip parts, post transitions)", () => {
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", label: "Smith Family" }),
        "create",
        "booking"
      )
    ).toBe("Booking sheet created via phone: Smith Family");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "desktop", label: "Japan in Bloom" }),
        "create",
        "itinerary"
      )
    ).toBe("Trip created on the computer: Japan in Bloom");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", label: "Flight to Tokyo Haneda" }),
        "create",
        "itinerary_segment"
      )
    ).toBe("Plan item created via phone: Flight to Tokyo Haneda");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "desktop", label: "My Post" }),
        "publish",
        "post"
      )
    ).toBe("Post published on the computer: My Post");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "scheduled", label: "My Post" }),
        "publish",
        "post"
      )
    ).toBe("Post published on schedule: My Post");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", label: "My Post" }),
        "schedule",
        "post"
      )
    ).toBe("Post scheduled via phone: My Post");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", label: "My Post" }),
        "unpublish",
        "post"
      )
    ).toBe("Post unpublished via phone: My Post");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", label: "My Post" }),
        "unschedule",
        "post"
      )
    ).toBe("Post unscheduled via phone: My Post");
  });

  it("keeps the surface on via-only JSON rows instead of dropping it", () => {
    expect(
      formatActivityDetails(JSON.stringify({ via: "m" }), "create", "itinerary_day")
    ).toBe("Trip day created via phone");
    expect(
      formatActivityDetails(JSON.stringify({ via: "desktop" }), "delete", "booking")
    ).toBe("Booking sheet deleted on the computer");
  });

  it("humanizes booking + itinerary field changes", () => {
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "desktop", changes: ["clientName", "reservations"] }),
        "update",
        "booking"
      )
    ).toBe("Booking sheet updated on the computer: client name, reservations");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", changes: ["title", "startTime", "location"] }),
        "update",
        "itinerary_segment"
      )
    ).toBe("Plan item updated via phone: title, start time, place");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "m", changes: ["hotelName", "checkInDate"] }),
        "update",
        "itinerary_stay"
      )
    ).toBe("Stay updated via phone: hotel, check-in date");
    expect(
      formatActivityDetails(
        JSON.stringify({ via: "desktop", changes: ["themePreset", "timezone"] }),
        "update",
        "itinerary"
      )
    ).toBe("Trip updated on the computer: cover style, time zone");
  });

  it("falls back with plain labels for the new entity + legacy setting rows", () => {
    expect(formatActivityDetails(null, "update", "setting")).toBe("Site settings updated");
    expect(formatActivityDetails(null, "create", "booking")).toBe("Booking sheet created");
    expect(formatActivityDetails(null, "update", "itinerary_section")).toBe(
      "Trip part updated"
    );
    expect(formatActivityDetails(null, "delete", "itinerary_segment")).toBe(
      "Plan item deleted"
    );
    expect(formatActivityDetails(null, "update", "itinerary_stay")).toBe("Stay updated");
    expect(formatActivityDetails(null, "publish", "post")).toBe("Post published");
  });

  it("never leaks raw JSON: unrecognized shapes fall back to action + entity", () => {
    expect(formatActivityDetails('{"weird":true}', "update", "settings")).toBe("Site settings updated");
    expect(formatActivityDetails("{not json", "update", "media")).toBe("Photo updated");
    expect(formatActivityDetails(null, "export", "client")).toBe("Client exported");
    expect(formatActivityDetails("", "delete", null)).toBe("deleted");
  });
});
