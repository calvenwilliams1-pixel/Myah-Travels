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
