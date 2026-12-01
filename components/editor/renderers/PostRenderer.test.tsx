// PostRenderer empty-block skipping (templates dual-version plan,
// Slice 0): a post published from the phone renders no placeholder
// boxes for sections that wait for the computer. Blocks stay in
// the stored JSON — only the public render skips them.

import React from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData, Template } from "@/types/blocks";

const TEMPLATE: Template = {
  id: "review",
  name: "Review",
  description: "",
  sections: [],
  themeVariant: "minimal",
};

function bodyBlock(id: string, text: string): BlockData {
  return {
    id,
    type: "body",
    data: {
      tiptapJson: serializeBodyContent(
        JSON.stringify({
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text }] }],
        })
      ),
    },
  };
}

function render(blocks: BlockData[]): string {
  return renderToStaticMarkup(
    React.createElement(PostRenderer, { blocks, template: TEMPLATE })
  );
}

describe("PostRenderer skip-empty", () => {
  it("phone-published Review shape: no placeholder boxes for empty sections", () => {
    const blocks: BlockData[] = [
      { id: "t", type: "title", data: { text: "My review", level: 1 } },
      { id: "h", type: "hero", data: { imageUrl: "", alt: "" } },
      { id: "pc", type: "prosCons", data: { pros: [], cons: [] } },
      bodyBlock("b", "Wrote this on the phone."),
      { id: "v", type: "verdict", data: { text: "" } },
    ];
    const html = render(blocks);
    expect(html).toContain("Wrote this on the phone.");
    expect(html).not.toContain("No verdict yet");
    expect(html).not.toContain("Hero image");
    expect(html).not.toContain("Pros");
  });

  it("filled sections still render", () => {
    const blocks: BlockData[] = [
      { id: "t", type: "title", data: { text: "My review", level: 1 } },
      { id: "pc", type: "prosCons", data: { pros: ["Fast"], cons: [] } },
      bodyBlock("b", "Words."),
      { id: "v", type: "verdict", data: { text: "Loved it", rating: 5 } },
    ];
    const html = render(blocks);
    expect(html).toContain("Fast");
    expect(html).toContain("Loved it");
  });

  it("empty gallery / quickFacts / callout / quote are skipped", () => {
    const blocks: BlockData[] = [
      { id: "g", type: "gallery", data: { images: [] } },
      { id: "qf", type: "quickFacts", data: { facts: [] } },
      { id: "c", type: "callout", data: { variant: "tip", text: "" } },
      { id: "q", type: "quote", data: { text: "", author: "" } },
      bodyBlock("b", "Only this shows."),
    ];
    const html = render(blocks);
    expect(html).toContain("Only this shows.");
    expect(html).not.toContain("Gallery placeholder");
    expect(html).not.toContain("No facts added yet");
    expect(html).not.toContain("Empty callout");
  });

  it("a rating-only verdict renders (rating is content)", () => {
    const blocks: BlockData[] = [
      bodyBlock("b", "Words."),
      { id: "v", type: "verdict", data: { text: "", rating: 4 } },
    ];
    const html = render(blocks);
    expect(html).toContain("★");
  });
});

// Wiring audit B1 (2026-11-30): the public page and phone preview
// render posts.title as their own H1, and the phone syncs that same
// text into a level-1 title block on every save — so phone-published
// posts showed the title twice. When the page passes postTitle, a
// level-1 title block repeating it is skipped; everything else
// (different text, level ≥2, editor previews without postTitle)
// renders exactly as before.
describe("PostRenderer duplicate-title guard (audit B1)", () => {
  function renderWithTitle(blocks: BlockData[], postTitle?: string): string {
    return renderToStaticMarkup(
      React.createElement(PostRenderer, {
        blocks,
        template: TEMPLATE,
        isPreview: false,
        postTitle,
      })
    );
  }

  it("phone-shaped post: synced level-1 title block is skipped when postTitle matches", () => {
    const blocks: BlockData[] = [
      { id: "t", type: "title", data: { text: "My review", level: 1 } },
      bodyBlock("b", "Wrote this on the phone."),
    ];
    const html = renderWithTitle(blocks, "My review");
    expect(html).toContain("Wrote this on the phone.");
    expect(html).not.toContain("My review");
    expect(html).not.toContain("<h1");
  });

  it("level-1 title block with different text still renders", () => {
    const blocks: BlockData[] = [
      { id: "t", type: "title", data: { text: "A different heading", level: 1 } },
      bodyBlock("b", "Words."),
    ];
    const html = renderWithTitle(blocks, "My review");
    expect(html).toContain("A different heading");
  });

  it("level-2 title block with the same text still renders (subheading, not a duplicate H1)", () => {
    const blocks: BlockData[] = [
      { id: "t", type: "title", data: { text: "My review", level: 2 } },
      bodyBlock("b", "Words."),
    ];
    const html = renderWithTitle(blocks, "My review");
    expect(html).toContain("My review");
    expect(html).toContain("<h2");
  });

  it("without postTitle the title block renders (editor previews unchanged)", () => {
    const blocks: BlockData[] = [
      { id: "t", type: "title", data: { text: "My review", level: 1 } },
      bodyBlock("b", "Words."),
    ];
    const html = renderWithTitle(blocks, undefined);
    expect(html).toContain("My review");
    expect(html).toContain("<h1");
  });

  it("legacy post without a title block renders normally with postTitle set", () => {
    const blocks: BlockData[] = [bodyBlock("b", "Old words.")];
    const html = renderWithTitle(blocks, "Legacy title");
    expect(html).toContain("Old words.");
  });
});
