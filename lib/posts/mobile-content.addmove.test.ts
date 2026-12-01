// Add-section + reorder (v1.1, add-section plan 2026-12-01).
//
// Slice 0: assertPreserved restructured into set + per-id +
// order-minus-moved form (Claude's precise form from the
// consensus). These guard tests prove the invariant still rejects
// every mutation class the old positional walk rejected — each
// one is a loud 500 at the composite, DB unchanged.
//
// Slices 1–2 extend this file with add/move semantics.

import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyPhonePatch,
  assertPreserved,
  assertTemplatePreserved,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import { serializeBodyContent } from "@/lib/editor/body-content";
import { getBlockDefinition, isBlockDataEmpty } from "@/lib/blocks/registry";
import { EDITABLE_PHONE_BLOCK_TYPES } from "@/lib/blocks/limits";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import type { BlockData, Template } from "@/types/blocks";

function docWithText(text: string): TipTapDoc {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function bodyBlock(id: string, text: string): BlockData {
  return {
    id,
    type: "body",
    data: { tiptapJson: serializeBodyContent(JSON.stringify(docWithText(text))) },
  };
}

function richBlocks(): BlockData[] {
  return [
    { id: "t1", type: "title", data: { text: "Rich", level: 1 } },
    {
      id: "h1",
      type: "hero",
      data: { imageUrl: "/api/uploads/itinerary-photos/a.webp", alt: "", size: "large" },
    },
    {
      id: "qf1",
      type: "quickFacts",
      data: { facts: [{ label: "When", value: "May" }] },
    },
    bodyBlock("b1", "First body"),
    {
      id: "g1",
      type: "gallery",
      data: { images: [{ url: "/x.jpg", caption: "c" }], style: "grid", columns: 2 },
    } as unknown as BlockData,
    bodyBlock("b2", "Second body"),
    { id: "v1", type: "verdict", data: { text: "Great", rating: 5 } },
  ];
}

function richContent(): string {
  return JSON.stringify({ blocks: richBlocks(), templateId: "review" });
}

describe("Slice 0 guard mutations (assertPreserved restructured)", () => {
  it("rejects a dropped block", () => {
    const before = richBlocks();
    const after = before.filter((b) => b.id !== "g1");
    expect(() => assertPreserved(before, after, [], null)).toThrow(
      /preservation/
    );
  });

  it("rejects a duplicate id in the result", () => {
    const before = richBlocks();
    const after = before.map((b) =>
      b.id === "v1" ? { ...b, id: "g1" } : b
    ) as BlockData[];
    expect(() => assertPreserved(before, after, [], null)).toThrow(
      /duplicate/
    );
  });

  it("rejects a nested-data mutation on an untouched block", () => {
    const before = richBlocks();
    const after = before.map((b) =>
      b.id === "g1"
        ? ({
            ...b,
            data: { images: [{ url: "/x.jpg", caption: "tampered" }], style: "grid", columns: 2 },
          } as unknown as BlockData)
        : b
    );
    expect(() => assertPreserved(before, after, [], null)).toThrow(
      /mutated or moved/
    );
  });

  it("rejects an extra unnamed swap", () => {
    const before = richBlocks();
    const after = [...before];
    const gi = after.findIndex((b) => b.id === "g1");
    const vi = after.findIndex((b) => b.id === "v1");
    [after[gi], after[vi]] = [after[vi], after[gi]];
    expect(() => assertPreserved(before, after, [], null)).toThrow(
      /changed order/
    );
  });

  it("rejects an unrequested new block", () => {
    const before = richBlocks();
    const after = [
      ...before,
      { id: "new1", type: "callout", data: { variant: "tip", text: "hi" } } as BlockData,
    ];
    expect(() => assertPreserved(before, after, [], null)).toThrow(
      /preservation/
    );
  });

  it("rejects an edited block that changed type", () => {
    const applied = applyPhonePatch(richContent(), {
      bodyDoc: docWithText("Edited"),
    });
    const bodyIdx = applied.after.findIndex((b) => b.id === "b1");
    const tampered = applied.after.map((b, i) =>
      i === bodyIdx ? ({ ...b, type: "callout" } as unknown as BlockData) : b
    );
    expect(() =>
      assertPreserved(
        applied.before,
        tampered,
        applied.editedIndices,
        applied.insertedIndex
      )
    ).toThrow(/changed identity/);
  });

  it("rejects a changed templateId (envelope guard)", () => {
    const before = richContent();
    const after = JSON.stringify({
      blocks: richBlocks(),
      templateId: "story",
    });
    expect(() => assertTemplatePreserved(before, after)).toThrow(
      /templateId/
    );
    // Same template passes, including the missing-key default.
    expect(() => assertTemplatePreserved(before, before)).not.toThrow();
    const noKey = JSON.stringify({ blocks: richBlocks() });
    const storyKey = JSON.stringify({ blocks: richBlocks(), templateId: "story" });
    expect(() => assertTemplatePreserved(noKey, storyKey)).not.toThrow();
  });

  it("still accepts the full legacy op mix (remove + restore + patch + hero insert)", () => {
    const removed = applyPhonePatch(richContent(), {
      removeBlockIds: ["qf1"],
    });
    const restored = applyPhonePatch(removed.content, {
      restoreBlocks: [{ block: richBlocks()[2], index: 2 }],
      blockPatches: [
        { id: "g1", data: { images: [{ url: "/y.jpg", caption: "n" }], style: "grid", columns: 2 } },
      ],
    });
    expect(() =>
      assertPreserved(
        restored.before,
        restored.after,
        restored.editedIndices,
        restored.insertedIndex,
        restored.removedIds,
        restored.restoredIds
      )
    ).not.toThrow();

    // Hero insert on a post with no hero.
    const noHero = JSON.stringify({
      blocks: richBlocks().filter((b) => b.type !== "hero"),
      templateId: "review",
    });
    const withHero = applyPhonePatch(noHero, {
      featuredImageUrl: "/api/uploads/itinerary-photos/new.webp",
    });
    expect(withHero.insertedIndex).not.toBeNull();
    expect(() =>
      assertPreserved(
        withHero.before,
        withHero.after,
        withHero.editedIndices,
        withHero.insertedIndex,
        withHero.removedIds,
        withHero.restoredIds
      )
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------
// Slice 1: add
// ---------------------------------------------------------------------

const TEMPLATE: Template = {
  id: "review",
  name: "Review",
  description: "",
  sections: [],
  themeVariant: "minimal",
};

describe("Slice 1 add (applyPhonePatch + assertPreserved)", () => {
  function defaultBlock(type: string, id: string): BlockData {
    const def = getBlockDefinition(type as never);
    return { ...def.getDefaultData(), id } as BlockData;
  }

  it("every addable type's registry default is empty and renders nothing", () => {
    const body = bodyBlock("b1", "Words.");
    const bodyOnly = renderToStaticMarkup(
      React.createElement(PostRenderer, { blocks: [body], template: TEMPLATE })
    );
    for (const type of EDITABLE_PHONE_BLOCK_TYPES) {
      const block = defaultBlock(type, `new-${type}`);
      expect(isBlockDataEmpty(block)).toBe(true);
      const html = renderToStaticMarkup(
        React.createElement(PostRenderer, {
          blocks: [body, block],
          template: TEMPLATE,
        })
      );
      expect(html).toBe(bodyOnly);
    }
  });

  it("inserts at the end when afterId is null", () => {
    const block = defaultBlock("callout", "c-new");
    const applied = applyPhonePatch(richContent(), {
      addBlocks: [{ block, afterId: null }],
    });
    expect(applied.addedIds).toEqual(["c-new"]);
    expect(applied.after.map((b) => b.id)).toEqual([
      "t1", "h1", "qf1", "b1", "g1", "b2", "v1", "c-new",
    ]);
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      )
    ).not.toThrow();
  });

  it("inserts after its anchor; chained adds keep request order", () => {
    const c1 = defaultBlock("callout", "c1");
    const q1 = defaultBlock("quote", "q1");
    const applied = applyPhonePatch(richContent(), {
      addBlocks: [
        { block: c1, afterId: "b1" },
        { block: q1, afterId: "b1" },
      ],
    });
    expect(applied.after.map((b) => b.id)).toEqual([
      "t1", "h1", "qf1", "b1", "c1", "q1", "g1", "b2", "v1",
    ]);
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      )
    ).not.toThrow();
  });

  it("assertPreserved rejects a misplaced added block", () => {
    const block = defaultBlock("callout", "c-new");
    const applied = applyPhonePatch(richContent(), {
      addBlocks: [{ block, afterId: "b1" }],
    });
    // Tamper: move the added block to the end.
    const tampered = [
      ...applied.after.filter((b) => b.id !== "c-new"),
      applied.after.find((b) => b.id === "c-new")!,
    ];
    expect(() =>
      assertPreserved(
        applied.before,
        tampered,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      )
    ).toThrow(/misplaced/);
  });

  it("assertPreserved rejects an added block that differs from its default", () => {
    const block = defaultBlock("callout", "c-new");
    const applied = applyPhonePatch(richContent(), {
      addBlocks: [{ block, afterId: null }],
    });
    const tampered = applied.after.map((b) =>
      b.id === "c-new"
        ? ({ ...b, data: { variant: "tip", text: "sneaky" } } as BlockData)
        : b
    );
    expect(() =>
      assertPreserved(
        applied.before,
        tampered,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      )
    ).toThrow(/differs from its default/);
  });

  it("add combined with a body edit keeps everything else intact", () => {
    const block = defaultBlock("verdict", "v-new");
    const applied = applyPhonePatch(richContent(), {
      bodyDoc: docWithText("Edited first body"),
      addBlocks: [{ block, afterId: null }],
    });
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      )
    ).not.toThrow();
  });
});
