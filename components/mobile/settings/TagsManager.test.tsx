import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";
import { TagsManager, type MobileTagView } from "./TagsManager";
import { ToastProvider } from "@/components/ui/toast/ToastProvider";

// Bug-hunt pass3 R3 (Risky fix #43), /m parity: a long unbroken tag name
// blew out of its card and widened the whole page (694px on a 390px
// phone), and the same unbroken name overflowed the merge explainer in
// the tag sheet. Names now wrap inside their card/sheet and the flex
// rows keep their buttons in place. The Playwright probe measures
// rendered pixels on preview; these tests pin the classes.

const UNBROKEN = "verylongunbrokenwordthatkeepsgoingandgoingandgoingandgoing";

const TAGS: MobileTagView[] = [
  {
    id: 1,
    name: UNBROKEN,
    slug: UNBROKEN,
    isFavourite: false,
    usageCount: 0,
    photoCount: 0,
    isAliasOf: null,
    aliasesOf: [],
  },
  {
    id: 2,
    name: "Japan",
    slug: "japan",
    isFavourite: true,
    usageCount: 3,
    photoCount: 1,
    isAliasOf: null,
    aliasesOf: [{ id: 3, name: "Kyoto", slug: "kyoto" }],
  },
  {
    id: 3,
    name: "Kyoto",
    slug: "kyoto",
    isFavourite: false,
    usageCount: 1,
    photoCount: 0,
    isAliasOf: { id: 2, name: "Japan", slug: "japan" },
    aliasesOf: [],
  },
];

function renderManager() {
  return render(
    <ToastProvider>
      <TagsManager initialTags={TAGS} />
    </ToastProvider>
  );
}

describe("TagsManager card layout (pass3 R3)", () => {
  it("long unbroken tag name wraps inside its card", () => {
    renderManager();
    const name = screen.getByText(new RegExp(`^#${UNBROKEN}$`));
    expect(name.className).toContain("min-w-0");
    expect(name.className).toContain("break-words");
    expect(name.className).toContain("[overflow-wrap:anywhere]");
  });

  it("usage count stays on one line beside the name", () => {
    renderManager();
    const count = screen.getByText(/^0 uses$/);
    expect(count.className).toContain("shrink-0");
    expect(count.className).toContain("whitespace-nowrap");
  });

  it("alias lines wrap long names", () => {
    renderManager();
    const line = screen.getByText(/Aliases: #Kyoto/);
    expect(line.className).toContain("break-words");
    expect(line.className).toContain("[overflow-wrap:anywhere]");
  });
});

describe("TagsManager sheet layout (pass3 R3)", () => {
  it("rename input can shrink and Save stays put", () => {
    renderManager();
    fireEvent.click(screen.getByText(new RegExp(`^#${UNBROKEN}$`)));
    const input = screen.getByLabelText("Rename") as HTMLInputElement;
    expect(input.className).toContain("min-w-0");
    expect(screen.getByRole("button", { name: "Save" }).className).toContain("shrink-0");
  });

  it("merge explainer wraps the unbroken tag name", () => {
    renderManager();
    fireEvent.click(screen.getByText(new RegExp(`^#${UNBROKEN}$`)));
    const explainer = screen.getByText(/Everything tagged/);
    expect(explainer.className).toContain("break-words");
    expect(explainer.className).toContain("[overflow-wrap:anywhere]");
  });

  it("alias rows wrap the name and keep Remove in place", () => {
    renderManager();
    fireEvent.click(screen.getByText(/^#Japan$/));
    const aliasName = screen
      .getAllByText(/^#Kyoto$/, { selector: "span" })
      .find((el) => el.className.includes("text-ui-secondary"));
    expect(aliasName).toBeTruthy();
    expect(aliasName!.className).toContain("min-w-0");
    expect(aliasName!.className).toContain("break-words");
    expect(screen.getByRole("button", { name: "Remove" }).className).toContain("shrink-0");
  });

  it("merge and alias selects can shrink inside the sheet", () => {
    renderManager();
    fireEvent.click(screen.getByText(/^#Japan$/));
    expect(screen.getByLabelText("Merge into").className).toContain("min-w-0");
    expect(screen.getByLabelText("Tag to make an alias").className).toContain("min-w-0");
    expect(screen.getByRole("button", { name: "Add alias" }).className).toContain("shrink-0");
  });
});
