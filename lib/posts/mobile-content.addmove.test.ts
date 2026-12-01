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
  validateBlockMove,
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

// ---------------------------------------------------------------------
// Slice 2: move
// ---------------------------------------------------------------------

describe("Slice 2 move (validateBlockMove + applyPhonePatch)", () => {
  // richBlocks: t1(title) h1(hero) qf1 b1(body) g1 b2(body) v1
  // prefixEnd = 1 (hero). firstBody = b1 @3.

  it("accepts moving a section within the region, incl. above the first body", () => {
    const blocks = richBlocks();
    expect(validateBlockMove(blocks, { id: "v1", afterId: "h1" })).toBeNull();
    expect(validateBlockMove(blocks, { id: "g1", afterId: "qf1" })).toBeNull();
    expect(validateBlockMove(blocks, { id: "b2", afterId: "g1" })).toBeNull();
  });

  it("rejects title, hero, first body, and unknown-type subjects", () => {
    const blocks = richBlocks();
    expect(validateBlockMove(blocks, { id: "t1", afterId: "b1" })).toMatch(/title/);
    expect(validateBlockMove(blocks, { id: "h1", afterId: "b1" })).toMatch(/cover/);
    expect(validateBlockMove(blocks, { id: "b1", afterId: "g1" })).toMatch(/writing/);
    const withUnknown: BlockData[] = [
      ...blocks,
      { id: "u1", type: "futureWidget", data: { anything: true } } as unknown as BlockData,
    ];
    expect(validateBlockMove(withUnknown, { id: "u1", afterId: "v1" })).toMatch(/computer/);
    expect(validateBlockMove(blocks, { id: "nope", afterId: "v1" })).toMatch(/isn't in this post/);
  });

  it("rejects anchors inside the prefix, self-anchors, and bodies landing above the first body", () => {
    const blocks = richBlocks();
    expect(validateBlockMove(blocks, { id: "v1", afterId: "t1" })).toMatch(/couldn't be moved/);
    expect(validateBlockMove(blocks, { id: "v1", afterId: "v1" })).toMatch(/couldn't be moved/);
    expect(validateBlockMove(blocks, { id: "b2", afterId: "qf1" })).toMatch(/couldn't be moved/);
    // Section above the first body is fine (anchor = hero, region top).
    expect(validateBlockMove(blocks, { id: "qf1", afterId: "h1" })).toBeNull();
  });

  it("moves a section above the first body; editable body stays pinned by id", () => {
    const applied = applyPhonePatch(richContent(), {
      moveBlock: { id: "v1", afterId: "h1" },
      bodyDoc: docWithText("Still the first body"),
    });
    expect(applied.movedId).toBe("v1");
    expect(applied.after.map((b) => b.id)).toEqual([
      "t1", "h1", "v1", "qf1", "b1", "g1", "b2",
    ]);
    // The doc landed in b1 (original first body), not b2.
    const b1 = applied.after.find((b) => b.id === "b1")!;
    const b2 = applied.after.find((b) => b.id === "b2")!;
    expect(JSON.stringify(b1.data)).toContain("Still the first body");
    expect(JSON.stringify(b2.data)).toContain("Second body");
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        { movedId: applied.movedId }
      )
    ).not.toThrow();
  });

  it("hopping over an unknown block preserves its raw JSON", () => {
    const blocks: BlockData[] = [
      ...richBlocks(),
      { id: "u1", type: "futureWidget", data: { anything: true, nested: [1, 2] } } as unknown as BlockData,
      { id: "c1", type: "callout", data: { variant: "tip", text: "hi" } },
    ];
    const content = JSON.stringify({ blocks, templateId: "review" });
    const applied = applyPhonePatch(content, {
      moveBlock: { id: "c1", afterId: "v1" },
    });
    expect(applied.after.map((b) => b.id)).toEqual([
      "t1", "h1", "qf1", "b1", "g1", "b2", "v1", "c1", "u1",
    ]);
    const u1 = applied.after.find((b) => b.id === "u1")!;
    expect(JSON.stringify(u1)).toBe(JSON.stringify(blocks[7]));
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        { movedId: applied.movedId }
      )
    ).not.toThrow();
  });

  it("assertPreserved rejects an unmoved-survivor swap during a move", () => {
    const applied = applyPhonePatch(richContent(), {
      moveBlock: { id: "v1", afterId: "h1" },
    });
    // Tamper: also swap g1 and b2 (unmoved survivors).
    const tampered = [...applied.after];
    const gi = tampered.findIndex((b) => b.id === "g1");
    const bi = tampered.findIndex((b) => b.id === "b2");
    [tampered[gi], tampered[bi]] = [tampered[bi], tampered[gi]];
    expect(() =>
      assertPreserved(
        applied.before,
        tampered,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        { movedId: applied.movedId }
      )
    ).toThrow(/changed order|body blocks/);
  });

  it("assertPreserved rejects a move that disturbs the title+hero prefix", () => {
    const before = richBlocks();
    const tampered = [...before];
    const [hero] = tampered.splice(1, 1);
    tampered.splice(3, 0, hero); // hero below qf1+b1
    expect(() =>
      assertPreserved(before, tampered, [], null, [], [], { movedId: "qf1" })
    ).toThrow(/prefix|changed order/);
  });

  it("assertPreserved rejects bodies changing relative order", () => {
    // Adjacent bodies: swapping the FIRST two bodies leaves
    // order-minus-moved identical, so the bodies check is what
    // must fire. (Multi-body plan: bodies 2+ may swap via a
    // legitimate move, but the first body can never change
    // identity — the identity guard fires here.)
    const before: BlockData[] = [
      { id: "t1", type: "title", data: { text: "T", level: 1 } },
      bodyBlock("b1", "one"),
      bodyBlock("b2", "two"),
      { id: "v1", type: "verdict", data: { text: "Great", rating: 5 } },
    ];
    const tampered = [...before];
    [tampered[1], tampered[2]] = [tampered[2], tampered[1]];
    expect(() =>
      assertPreserved(before, tampered, [], null, [], [], { movedId: "b2" })
    ).toThrow(/body blocks|first body/);
  });

  it("a no-op move (already after anchor) is accepted and changes nothing", () => {
    const applied = applyPhonePatch(richContent(), {
      moveBlock: { id: "g1", afterId: "b1" },
    });
    expect(applied.after.map((b) => b.id)).toEqual(
      richBlocks().map((b) => b.id)
    );
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        { movedId: applied.movedId }
      )
    ).not.toThrow();
  });
});
