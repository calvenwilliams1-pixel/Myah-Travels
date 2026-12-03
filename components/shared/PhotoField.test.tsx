import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import PhotoField from "./PhotoField";

// Bug-hunt pass3 R2 (Risky fix #42): the cover-photo actions measured
// 55x20 / 97x20 / 55x20 on /m — under half the 44px touch target, one of
// them destructive (Remove). Every PhotoField action button must carry
// min-h-11 (44px). The Playwright probe measures rendered pixels on
// preview; these tests pin the classes so the sizes can't regress.

const PHOTO = "/api/uploads/itinerary-photos/probe.webp";

function mockLibrary(total: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ total, items: [] }),
    }))
  );
}

beforeEach(() => {
  mockLibrary(0);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PhotoField touch targets (pass3 R2)", () => {
  it("with a photo: Replace and Remove are 44px targets", () => {
    render(
      <PhotoField value={PHOTO} onChange={() => {}} uploadUrl="/api/m/itinerary-photos" label="Cover photo" />
    );
    expect(screen.getByRole("button", { name: "Replace" }).className).toContain("min-h-11");
    expect(screen.getByRole("button", { name: "Remove" }).className).toContain("min-h-11");
  });

  it("with a photo and a non-empty library: Choose saved is a 44px target", async () => {
    mockLibrary(3);
    render(
      <PhotoField
        value={PHOTO}
        onChange={() => {}}
        uploadUrl="/api/m/itinerary-photos"
        libraryUrl="/api/m/media?probe=thumb"
        label="Cover photo"
      />
    );
    const btn = await screen.findByRole("button", { name: "Choose saved" });
    expect(btn.className).toContain("min-h-11");
  });

  it("without a photo: Add photo is a 44px target", () => {
    render(
      <PhotoField value={null} onChange={() => {}} uploadUrl="/api/m/itinerary-photos" label="Cover photo" />
    );
    expect(screen.getByRole("button", { name: /Add photo/ }).className).toContain("min-h-11");
  });

  it("without a photo and a non-empty library: Choose saved photo is a 44px target", async () => {
    mockLibrary(3);
    render(
      <PhotoField
        value={null}
        onChange={() => {}}
        uploadUrl="/api/m/itinerary-photos"
        libraryUrl="/api/m/media?probe=empty"
        label="Cover photo"
      />
    );
    const btn = await screen.findByRole("button", { name: "Choose saved photo" });
    expect(btn.className).toContain("min-h-11");
  });

  it("Remove still clears the photo (size change kept the wiring)", () => {
    const onChange = vi.fn();
    render(
      <PhotoField value={PHOTO} onChange={onChange} uploadUrl="/api/m/itinerary-photos" label="Cover photo" />
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("library button stays hidden while the library is empty (progressive disclosure kept)", async () => {
    mockLibrary(0);
    render(
      <PhotoField
        value={PHOTO}
        onChange={() => {}}
        uploadUrl="/api/m/itinerary-photos"
        libraryUrl="/api/m/media?probe=hidden"
        label="Cover photo"
      />
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Choose saved" })).toBeNull();
  });
});
