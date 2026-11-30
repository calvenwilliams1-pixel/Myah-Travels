// Block registry isEmpty contract (templates dual-version plan,
// Slice 0). Empty = no user-authored content; conservative — a
// verdict rating with no text and hero overlay text with no image
// are still content.

import { describe, it, expect } from "vitest";
import {
  BLOCK_REGISTRY,
  getAllBlockDefinitions,
  isBlockDataEmpty,
} from "@/lib/blocks/registry";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData } from "@/types/blocks";

describe("registry isEmpty", () => {
  it("every block type defines isEmpty and its default data is empty", () => {
    for (const def of getAllBlockDefinitions()) {
      expect(typeof def.isEmpty).toBe("function");
      expect(def.isEmpty(def.getDefaultData().data)).toBe(true);
    }
  });

  it("title: whitespace-only text is empty", () => {
    expect(BLOCK_REGISTRY.title.isEmpty({ text: "  ", level: 1 })).toBe(true);
    expect(BLOCK_REGISTRY.title.isEmpty({ text: "Hi", level: 1 })).toBe(false);
  });

  it("body: envelope and legacy shapes", () => {
    const empty = serializeBodyContent(
      JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })
    );
    expect(BLOCK_REGISTRY.body.isEmpty({ tiptapJson: empty })).toBe(true);
    expect(BLOCK_REGISTRY.body.isEmpty({ tiptapJson: "" })).toBe(true);
    const full = serializeBodyContent(
      JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Words" }] },
        ],
      })
    );
    expect(BLOCK_REGISTRY.body.isEmpty({ tiptapJson: full })).toBe(false);
    // Legacy bare doc (no envelope) still reads.
    const legacy = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Old" }] },
      ],
    });
    expect(BLOCK_REGISTRY.body.isEmpty({ tiptapJson: legacy })).toBe(false);
  });

  it("hero: overlay text or caption without an image is content", () => {
    expect(BLOCK_REGISTRY.hero.isEmpty({ imageUrl: "", alt: "" })).toBe(true);
    expect(
      BLOCK_REGISTRY.hero.isEmpty({ imageUrl: "", alt: "", overlayTitle: "Hi" })
    ).toBe(false);
    expect(
      BLOCK_REGISTRY.hero.isEmpty({ imageUrl: "", alt: "", caption: "Cap" })
    ).toBe(false);
    expect(
      BLOCK_REGISTRY.hero.isEmpty({ imageUrl: "/x.webp", alt: "" })
    ).toBe(false);
  });

  it("gallery / quickFacts / prosCons: blank items don't count", () => {
    expect(
      BLOCK_REGISTRY.gallery.isEmpty({ images: [{ url: " ", caption: "" }] })
    ).toBe(true);
    expect(
      BLOCK_REGISTRY.gallery.isEmpty({ images: [{ url: "/x.jpg", caption: "" }] })
    ).toBe(false);
    expect(
      BLOCK_REGISTRY.quickFacts.isEmpty({ facts: [{ label: "", value: "" }] })
    ).toBe(true);
    expect(
      BLOCK_REGISTRY.quickFacts.isEmpty({ facts: [{ label: "When", value: "" }] })
    ).toBe(false);
    expect(
      BLOCK_REGISTRY.prosCons.isEmpty({ pros: ["", " "], cons: [] })
    ).toBe(true);
    expect(
      BLOCK_REGISTRY.prosCons.isEmpty({ pros: [], cons: ["Crowded"] })
    ).toBe(false);
  });

  it("verdict: a rating with no text is NOT empty", () => {
    expect(BLOCK_REGISTRY.verdict.isEmpty({ text: "" })).toBe(true);
    expect(BLOCK_REGISTRY.verdict.isEmpty({ text: "", rating: 0 })).toBe(true);
    expect(BLOCK_REGISTRY.verdict.isEmpty({ text: "", rating: 4 })).toBe(false);
    expect(BLOCK_REGISTRY.verdict.isEmpty({ text: "Great" })).toBe(false);
  });

  it("quote / callout / image", () => {
    expect(BLOCK_REGISTRY.quote.isEmpty({ text: "", author: "" })).toBe(true);
    expect(BLOCK_REGISTRY.quote.isEmpty({ text: "", author: "Jo" })).toBe(false);
    expect(
      BLOCK_REGISTRY.callout.isEmpty({ variant: "tip", text: " " })
    ).toBe(true);
    expect(BLOCK_REGISTRY.image.isEmpty({ imageUrl: "", alt: "" })).toBe(true);
  });

  it("isBlockDataEmpty: unknown types are never empty", () => {
    const weird = {
      id: "w1",
      type: "futureBlock",
      data: {},
    } as unknown as BlockData;
    expect(isBlockDataEmpty(weird)).toBe(false);
  });
});
