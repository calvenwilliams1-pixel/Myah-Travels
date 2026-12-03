import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

// Bug-hunt pass3 R3 (Risky fix #43): the desktop admin Tags table sized
// its Name/Slug columns to the longest unbroken tag name (546px/537px),
// pushing Merge/Delete off the card even at 1440px, and the expandable
// rename/merge/alias forms spilled out of their cells over neighbours.
// The table now uses fixed layout with a readable minimum width inside
// the scrolling card, wraps unbroken names, and stacks the forms.
// These tests pin the classes; the Playwright probe measures pixels.

const UNBROKEN = "verylongunbrokenwordthatkeepsgoingandgoingandgoingandgoing";

const TAGS = [
  { id: 1, name: "Japan", slug: "japan", isFavourite: false, usageCount: 3, photoCount: 2 },
  { id: 2, name: UNBROKEN, slug: UNBROKEN, isFavourite: true, usageCount: 0, photoCount: 0 },
  { id: 3, name: "Kyoto", slug: "kyoto", isFavourite: false, usageCount: 1, photoCount: 0 },
];

const ALIAS_MAP = new Map([
  [1, { aliasesOf: [{ id: 3, name: "Kyoto", slug: "kyoto" }] }],
  [3, { isAliasOf: { id: 1, name: "Japan", slug: "japan" }, aliasesOf: [] }],
]);

vi.mock("@/lib/content", () => ({
  getAllTagsWithCounts: vi.fn(async () => TAGS),
}));

vi.mock("@/lib/tags/aliases", () => ({
  getAliasMap: vi.fn(async () => ALIAS_MAP),
}));

vi.mock("../app/admin/(dashboard)/settings/tags/actions", () => ({
  toggleTagFavouriteAction: vi.fn(),
  deleteTagAction: vi.fn(),
  mergeTagsAction: vi.fn(),
  renameTagAction: vi.fn(),
  addAliasAction: vi.fn(),
  removeAliasAction: vi.fn(),
}));

import TagsPage from "@/app/admin/(dashboard)/settings/tags/page";

async function renderPage() {
  const ui = await TagsPage({ searchParams: {} });
  return render(ui);
}

describe("admin Tags table layout (pass3 R3)", () => {
  it("table uses fixed layout with a readable minimum width and 8 columns", async () => {
    const { container } = await renderPage();
    const table = container.querySelector("table");
    expect(table).toBeTruthy();
    expect(table!.className).toContain("table-fixed");
    expect(table!.className).toContain("min-w-[760px]");
    expect(container.querySelectorAll("colgroup col").length).toBe(8);
  });

  it("name and slug cells wrap unbroken strings", async () => {
    const { container } = await renderPage();
    const cells = [...container.querySelectorAll("tbody td")].filter(
      (td) => td.textContent?.trim() === UNBROKEN
    );
    expect(cells.length).toBe(2);
    for (const cell of cells) {
      expect(cell.className).toContain("break-words");
      expect(cell.className).toContain("[overflow-wrap:anywhere]");
    }
  });

  it("alias cell wraps alias names", async () => {
    await renderPage();
    const aliasCell = screen.getByText(/alias of #Japan/).closest("td");
    expect(aliasCell!.className).toContain("break-words");
    expect(aliasCell!.className).toContain("[overflow-wrap:anywhere]");
  });

  it("rename form stacks and its input can shrink inside the column", async () => {
    const { container } = await renderPage();
    const input = container.querySelector('input[name="newName"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.className).toContain("w-full");
    expect(input.className).toContain("min-w-0");
    expect(input.closest("form")!.className).toContain("flex-col");
  });

  it("merge form stacks and its select can shrink inside the column", async () => {
    const { container } = await renderPage();
    const select = container.querySelector('select[name="targetId"]') as HTMLSelectElement;
    expect(select).toBeTruthy();
    expect(select.className).toContain("w-full");
    expect(select.className).toContain("min-w-0");
    expect(select.closest("form")!.className).toContain("flex-col");
  });

  it("add-alias select can shrink inside the column", async () => {
    const { container } = await renderPage();
    const select = container.querySelector('select[name="aliasId"]') as HTMLSelectElement;
    expect(select).toBeTruthy();
    expect(select.className).toContain("w-full");
    expect(select.className).toContain("min-w-0");
    expect(select.closest("form")!.className).toContain("flex-col");
  });

  it("tag actions are still all present (rename/merge/delete untouched)", async () => {
    await renderPage();
    expect(screen.getAllByRole("button", { name: "Save" }).length).toBe(TAGS.length);
    expect(screen.getAllByRole("button", { name: "Confirm Merge" }).length).toBe(TAGS.length);
    expect(screen.getAllByRole("button", { name: "Confirm Delete" }).length).toBe(TAGS.length);
    expect(screen.getAllByText(/\(\+2 photos\)/).length).toBe(1);
  });
});
