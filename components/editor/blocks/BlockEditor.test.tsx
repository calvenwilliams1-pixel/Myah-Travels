import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { BlockData, Template } from "@/types/blocks";

// The per-type editors pull in TipTap/pickers; stub them so this
// suite tests BlockEditor's own logic (caps, blank, put back).
vi.mock("./TitleBlockEditor", () => ({ default: () => <div>title-editor</div> }));
vi.mock("./BodyBlockEditor", () => ({ default: () => <div>body-editor</div> }));
vi.mock("./CalloutBlockEditor", () => ({ default: () => <div>callout-editor</div> }));
vi.mock("./HeroBlockEditor", () => ({ default: () => <div>hero-editor</div> }));
vi.mock("./ImageBlockEditor", () => ({ default: () => <div>image-editor</div> }));
vi.mock("./GalleryBlockEditor", () => ({ default: () => <div>gallery-editor</div> }));
vi.mock("./QuickFactsBlockEditor", () => ({ default: () => <div>quickfacts-editor</div> }));
vi.mock("./QuoteBlockEditor", () => ({ default: () => <div>quote-editor</div> }));
vi.mock("./ProsConsBlockEditor", () => ({ default: () => <div>proscons-editor</div> }));
vi.mock("./VerdictBlockEditor", () => ({ default: () => <div>verdict-editor</div> }));
vi.mock("../PreviewPopout", () => ({ default: () => null }));
vi.mock("@/lib/hooks/usePreviewPopup", () => ({
  usePreviewPopup: () => ({
    isOpen: false,
    isBlocked: false,
    open: vi.fn(),
    send: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import BlockEditor from "./BlockEditor";

const layoutTemplate: Template = {
  id: "layout-test",
  name: "Layout Test",
  description: "",
  sections: [],
  layout: ["title", "body"],
};

let seq = 0;
function block(type: BlockData["type"], data: Record<string, unknown>): BlockData {
  seq += 1;
  return { id: `b-${seq}`, type, data } as BlockData;
}

function renderEditor(initialBlocks: BlockData[], onChange = vi.fn()) {
  return {
    onChange,
    ...render(
      <BlockEditor
        initialBlocks={initialBlocks}
        initialTemplateId="layout-test"
        templates={[layoutTemplate]}
        onChange={onChange}
      />
    ),
  };
}

describe("BlockEditor parity (caps, blank, put back, empty)", () => {
  it("Blank seeds exactly [title, body] and reports templateId story", () => {
    const onChange = vi.fn();
    render(
      <BlockEditor
        initialBlocks={[block("title", { text: "Hi", level: 2 })]}
        initialTemplateId="layout-test"
        templates={[layoutTemplate]}
        onChange={onChange}
      />
    );
    vi.stubGlobal("confirm", () => true);
    fireEvent.change(screen.getByDisplayValue("Layout Test"), {
      target: { value: "__blank__" },
    });
    const [blocks, templateId] = onChange.mock.calls.at(-1)!;
    expect(templateId).toBe("story");
    expect((blocks as BlockData[]).map((b) => b.type)).toEqual(["title", "body"]);
    // The select now reads Blank.
    expect(screen.getByDisplayValue("Blank")).toBeTruthy();
  });

  it("singleton cap disables adding a second Quick Facts", () => {
    renderEditor([
      block("title", { text: "T", level: 2 }),
      block("quickFacts", { facts: [{ label: "A", value: "B" }] }),
    ]);
    fireEvent.click(screen.getByText("+ Add Block"));
    const quickFactsButton = screen.getByText("Quick Facts").closest("button")!;
    expect(quickFactsButton.disabled).toBe(true);
  });

  it("body cap disables adding a 13th text section", () => {
    const bodies = Array.from({ length: 12 }, () => block("body", { tiptapJson: "" }));
    renderEditor([block("title", { text: "T", level: 2 }), ...bodies]);
    fireEvent.click(screen.getByText("+ Add Block"));
    const bodyButton = screen.getByText("Body").closest("button")!;
    expect(bodyButton.disabled).toBe(true);
  });

  it("removed non-empty sections can be put back at their index; empty ones never enrol", () => {
    const onChange = vi.fn();
    renderEditor(
      [
        block("title", { text: "T", level: 2 }),
        block("quote", { text: "Hello", author: "Me" }),
        block("callout", { variant: "tip", text: "" }),
      ],
      onChange
    );
    // Remove the quote (non-empty) — the ✕ buttons are in block order.
    const removeButtons = screen.getAllByText("✕");
    fireEvent.click(removeButtons[1]);
    expect(screen.getByText("Removed sections")).toBeTruthy();
    fireEvent.click(screen.getByText("Put back"));
    const [blocks] = onChange.mock.calls.at(-1)!;
    expect((blocks as BlockData[]).map((b) => b.type)).toEqual([
      "title",
      "quote",
      "callout",
    ]);

    // Remove the empty callout — it must NOT enrol for put back.
    const removeButtons2 = screen.getAllByText("✕");
    fireEvent.click(removeButtons2[2]);
    expect(screen.queryByText("Removed sections")).toBeNull();
  });

  it("empty blocks carry an Empty marker", () => {
    renderEditor([
      block("title", { text: "", level: 2 }),
      block("quote", { text: "Filled", author: "" }),
    ]);
    expect(screen.getAllByText("Empty")).toHaveLength(1);
  });
});
