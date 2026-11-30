// PostRenderer with phone-edited block shapes (blocks-editable
// plan, 2026-11-30): every extra block type renders its content,
// empty blocks are skipped, and text is escaped (no raw HTML).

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

function render(blocks: BlockData[]): string {
  return renderToStaticMarkup(
    React.createElement(PostRenderer, { blocks, template: TEMPLATE })
  );
}

const body: BlockData = {
  id: "b",
  type: "body",
  data: {
    tiptapJson: serializeBodyContent(
      JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Body words." }] },
        ],
      })
    ),
  },
};

describe("PostRenderer phone-edited blocks", () => {
  it("renders every extra block type with content", () => {
    const html = render([
      { id: "t", type: "title", data: { text: "Trip", level: 1 } },
      {
        id: "qf",
        type: "quickFacts",
        data: { facts: [{ label: "Best time", value: "April" }] },
      },
      body,
      {
        id: "pc",
        type: "prosCons",
        data: { pros: ["Great food"], cons: ["Pricey"] },
      },
      { id: "q", type: "quote", data: { text: "Lovely place", author: "Ann" } },
      { id: "c", type: "callout", data: { variant: "tip", text: "Book early" } },
      {
        id: "img",
        type: "image",
        data: {
          imageUrl: "/api/uploads/itinerary-photos/a.webp",
          alt: "Beach",
          caption: "The beach",
        },
      },
      {
        id: "g",
        type: "gallery",
        data: {
          images: [{ url: "/api/uploads/itinerary-photos/b.webp", caption: "Sunset" }],
        },
      },
      { id: "v", type: "verdict", data: { text: "Worth it.", rating: 4 } },
    ]);
    expect(html).toContain("Best time");
    expect(html).toContain("April");
    expect(html).toContain("Great food");
    expect(html).toContain("Pricey");
    expect(html).toContain("Lovely place");
    expect(html).toContain("Book early");
    expect(html).toContain("The beach");
    expect(html).toContain("Sunset");
    expect(html).toContain("Worth it.");
  });

  it("skips empty blocks (incl. rating 0 verdict) but renders rating-only verdict", () => {
    const html = render([
      body,
      { id: "qf", type: "quickFacts", data: { facts: [] } },
      { id: "pc", type: "prosCons", data: { pros: [], cons: [] } },
      { id: "q", type: "quote", data: { text: "", author: "" } },
      { id: "c", type: "callout", data: { variant: "tip", text: "" } },
      { id: "v0", type: "verdict", data: { text: "", rating: 0 } },
      { id: "v4", type: "verdict", data: { text: "", rating: 4 } },
    ]);
    // Only the body + the rating-only verdict render stars.
    expect(html).toContain("Body words.");
    expect(html).toContain("★");
  });

  it("escapes script-like text in block fields", () => {
    const html = render([
      body,
      {
        id: "q",
        type: "quote",
        data: { text: "<script>alert(1)</script>", author: "<img onerror=x>" },
      },
      {
        id: "c",
        type: "callout",
        data: { variant: "info", text: "<b>bold?</b>" },
      },
    ]);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<b>bold?</b>");
  });
});
