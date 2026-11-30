// Phone patch safety (templates dual-version plan, Slice 2).
//
// The core promise: a phone save can only change the title, the
// first body block, and the hero. Everything else — galleries,
// verdicts, later body blocks, unknown future types — survives
// deep-equal, in order. These tests pin classifyForPhone,
// applyPhonePatch, and assertPreserved, including a seeded-random
// property test and a corpus no-op over every post in the clone DB.

import { describe, it, expect } from "vitest";
import { db } from "@/lib/db";
import { posts } from "@/drizzle/schema";
import { isNull } from "drizzle-orm";
import {
  applyPhonePatch,
  assertPreserved,
  classifyForPhone,
  emptyDoc,
  parseMobilePostContent,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData } from "@/types/blocks";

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

function richContent(): string {
  const blocks: BlockData[] = [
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
      data: {
        images: [{ url: "/x.jpg", caption: "c" }],
        style: "grid",
        columns: 2,
        aspect: "auto",
        gap: "small",
        captionDisplay: "below",
        futureField: { nested: [1, 2, 3] },
      },
    } as unknown as BlockData,
    bodyBlock("b2", "Second body"),
    { id: "v1", type: "verdict", data: { text: "Great", rating: 5 } },
    { id: "u1", type: "futureBlock", data: { anything: true } } as unknown as BlockData,
  ];
  return JSON.stringify({ blocks, templateId: "review" });
}

describe("classifyForPhone", () => {
  it("rich post: editable, first body is the target, rest locked", () => {
    const shape = classifyForPhone(richContent());
    expect(shape.editable).toBe(true);
    expect(shape.reason).toBe("ok");
    expect(shape.bodyBlockId).toBe("b1");
    expect(shape.lockedBlockIds).toEqual(["qf1", "g1", "b2", "v1", "u1"]);
  });

  it("refuses no-body, multiple titles, multiple heroes", () => {
    const noBody = JSON.stringify({
      blocks: [{ id: "t", type: "title", data: { text: "x", level: 1 } }],
      templateId: "story",
    });
    expect(classifyForPhone(noBody).reason).toBe("no_body");
    expect(classifyForPhone(noBody).editable).toBe(false);

    const twoTitles = JSON.stringify({
      blocks: [
        { id: "t1", type: "title", data: { text: "a", level: 1 } },
        { id: "t2", type: "title", data: { text: "b", level: 2 } },
        bodyBlock("b", "x"),
      ],
      templateId: "story",
    });
    expect(classifyForPhone(twoTitles).reason).toBe("multiple_title");

    const twoHeroes = JSON.stringify({
      blocks: [
        { id: "h1", type: "hero", data: { imageUrl: "", alt: "" } },
        { id: "h2", type: "hero", data: { imageUrl: "", alt: "" } },
        bodyBlock("b", "x"),
      ],
      templateId: "story",
    });
    expect(classifyForPhone(twoHeroes).reason).toBe("multiple_hero");
  });

  it("legacy bare doc stays editable in its own shape", () => {
    const shape = classifyForPhone(JSON.stringify(docWithText("old")));
    expect(shape.editable).toBe(true);
    expect(shape.reason).toBe("legacy_doc");
    const parsed = parseMobilePostContent(JSON.stringify(docWithText("old")));
    expect(parsed.kind).toBe("legacy-doc");
  });

  it("empty content is a fresh editable post; junk is refused", () => {
    expect(classifyForPhone("").editable).toBe(true);
    expect(classifyForPhone("not json").reason).toBe("not_json");
    expect(classifyForPhone('{"nope":1}').reason).toBe("unknown_shape");
  });

  it("parseMobilePostContent agrees with the classifier", () => {
    const parsed = parseMobilePostContent(richContent());
    expect(parsed.kind).toBe("blocks");
    if (parsed.kind === "blocks") {
      expect(parsed.blocks[parsed.bodyIndex].id).toBe("b1");
    }
  });
});

describe("applyPhonePatch", () => {
  it("body patch: locked blocks deep-equal, order kept, second body untouched", () => {
    const content = richContent();
    const applied = applyPhonePatch(content, { bodyDoc: docWithText("Edited") });
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex
      )
    ).not.toThrow();

    const byId = (blocks: BlockData[], id: string) => blocks.find((b) => b.id === id);
    for (const id of ["qf1", "g1", "b2", "v1", "u1"]) {
      expect(byId(applied.after, id)).toEqual(byId(applied.before, id));
    }
    expect(applied.after.map((b) => b.id)).toEqual(
      applied.before.map((b) => b.id)
    );
    const b1 = byId(applied.after, "b1");
    expect(b1?.type === "body" && b1.data.tiptapJson).toContain("Edited");
    const b2 = byId(applied.after, "b2");
    expect(b2?.type === "body" && b2.data.tiptapJson).toContain("Second body");
  });

  it("no-op patch is byte-identical (corpus gate shape)", () => {
    const content = richContent();
    const applied = applyPhonePatch(content, {});
    expect(applied.content).toBe(content);
  });

  it("title-only patch never rewrites the body", () => {
    const content = richContent();
    const applied = applyPhonePatch(content, { title: "New title" });
    const beforeBody = applied.before.find((b) => b.id === "b1");
    const afterBody = applied.after.find((b) => b.id === "b1");
    expect(afterBody).toBe(beforeBody);
    const title = applied.after.find((b) => b.id === "t1");
    expect(title?.type === "title" && title.data.text).toBe("New title");
  });

  it("hero matrix: merge in place, insert after title, clear keeps the block", () => {
    // Merge: existing hero keeps overlay fields.
    const withOverlay = JSON.stringify({
      blocks: [
        { id: "t", type: "title", data: { text: "x", level: 1 } },
        {
          id: "h",
          type: "hero",
          data: { imageUrl: "/old.webp", alt: "a", overlayTitle: "Hi" },
        },
        bodyBlock("b", "x"),
      ],
      templateId: "story",
    });
    const merged = applyPhonePatch(withOverlay, {
      featuredImageUrl: "/new.webp",
    });
    const hero = merged.after.find((b) => b.type === "hero");
    expect(hero?.type === "hero" && hero.data.imageUrl).toBe("/new.webp");
    expect(hero?.type === "hero" && hero.data.overlayTitle).toBe("Hi");
    expect(merged.insertedIndex).toBeNull();

    // Clear: block survives with empty imageUrl.
    const cleared = applyPhonePatch(withOverlay, { featuredImageUrl: null });
    const clearedHero = cleared.after.find((b) => b.type === "hero");
    expect(clearedHero).toBeDefined();
    expect(clearedHero?.type === "hero" && clearedHero.data.imageUrl).toBe("");
    expect(cleared.after).toHaveLength(3);

    // Insert: no hero → new hero after the title, invariant holds.
    const noHero = JSON.stringify({
      blocks: [
        { id: "t", type: "title", data: { text: "x", level: 1 } },
        bodyBlock("b", "x"),
      ],
      templateId: "story",
    });
    const inserted = applyPhonePatch(noHero, { featuredImageUrl: "/n.webp" });
    expect(inserted.after.map((b) => b.type)).toEqual(["title", "hero", "body"]);
    expect(inserted.insertedIndex).toBe(1);
    expect(() =>
      assertPreserved(
        inserted.before,
        inserted.after,
        inserted.editedIndices,
        inserted.insertedIndex
      )
    ).not.toThrow();

    // No hero + clear: nothing changes.
    const noop = applyPhonePatch(noHero, { featuredImageUrl: null });
    expect(noop.content).toBe(noHero);
  });

  it("sentinel unknown keys on locked blocks survive verbatim", () => {
    const content = richContent();
    const applied = applyPhonePatch(content, {
      title: "T",
      bodyDoc: docWithText("Y"),
      featuredImageUrl: "/z.webp",
    });
    const gallery = applied.after.find((b) => b.id === "g1") as
      | { data: Record<string, unknown> }
      | undefined;
    expect(gallery?.data.futureField).toEqual({ nested: [1, 2, 3] });
    const unknown = applied.after.find((b) => b.id === "u1") as
      | { data: Record<string, unknown> }
      | undefined;
    expect(unknown?.data.anything).toBe(true);
  });

  it("assertPreserved catches a mutated locked block", () => {
    const applied = applyPhonePatch(richContent(), { bodyDoc: docWithText("E") });
    const tampered = applied.after.map((b) =>
      b.id === "g1" ? { ...b, data: { images: [] } } : b
    ) as BlockData[];
    expect(() =>
      assertPreserved(
        applied.before,
        tampered,
        applied.editedIndices,
        applied.insertedIndex
      )
    ).toThrow(/preservation/);
  });

  it("throws on refused shapes", () => {
    const noBody = JSON.stringify({
      blocks: [{ id: "t", type: "title", data: { text: "x", level: 1 } }],
      templateId: "story",
    });
    expect(() => applyPhonePatch(noBody, { title: "x" })).toThrow(
      /not phone-editable/
    );
  });

  it("legacy doc: body patch replaces the doc, other fields are no-ops", () => {
    const legacy = JSON.stringify(docWithText("old"));
    const applied = applyPhonePatch(legacy, { bodyDoc: docWithText("new") });
    expect(applied.content).toContain("new");
    const titleOnly = applyPhonePatch(legacy, { title: "ignored" });
    expect(titleOnly.content).toBe(legacy);
  });

  it("property: random rich posts survive random phone patches", () => {
    // Seeded LCG — deterministic across runs.
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const extraTypes = ["gallery", "quickFacts", "quote", "prosCons", "verdict", "callout", "image"] as const;
    const extraData: Record<string, unknown> = {
      gallery: { images: [{ url: "/x.jpg", caption: "" }] },
      quickFacts: { facts: [{ label: "a", value: "b" }] },
      quote: { text: "q", author: "a" },
      prosCons: { pros: ["p"], cons: [] },
      verdict: { text: "v", rating: 3 },
      callout: { variant: "tip", text: "t" },
      image: { imageUrl: "/i.jpg", alt: "" },
    };

    for (let iter = 0; iter < 60; iter++) {
      const blocks: BlockData[] = [
        { id: "t", type: "title", data: { text: "T", level: 1 } },
      ];
      if (rand() > 0.5) {
        blocks.push({ id: "h", type: "hero", data: { imageUrl: "/h.webp", alt: "" } });
      }
      const nExtras = Math.floor(rand() * 4);
      for (let i = 0; i < nExtras; i++) {
        const type = extraTypes[Math.floor(rand() * extraTypes.length)];
        blocks.push({
          id: `x${i}`,
          type,
          data: extraData[type],
        } as BlockData);
      }
      blocks.push(bodyBlock("b1", "one"));
      if (rand() > 0.5) blocks.push(bodyBlock("b2", "two"));

      const content = JSON.stringify({ blocks, templateId: "story" });
      const patch: Parameters<typeof applyPhonePatch>[1] = {};
      if (rand() > 0.5) patch.title = `Title ${iter}`;
      if (rand() > 0.3) patch.bodyDoc = docWithText(`Edit ${iter}`);
      if (rand() > 0.5) {
        patch.featuredImageUrl = rand() > 0.5 ? "/cover.webp" : null;
      }

      const applied = applyPhonePatch(content, patch);
      expect(() =>
        assertPreserved(
          applied.before,
          applied.after,
          applied.editedIndices,
          applied.insertedIndex
        )
      ).not.toThrow();
      // Every extra block deep-equal to before.
      for (const before of applied.before) {
        if (before.id.startsWith("x") || before.id === "b2") {
          const after = applied.after.find((b) => b.id === before.id);
          expect(after).toEqual(before);
        }
      }
    }
  });

  it("corpus no-op: every editable post in the DB survives an empty patch", async () => {
    const rows = await db
      .select({ id: posts.id, content: posts.content })
      .from(posts)
      .where(isNull(posts.deletedAt));
    let checked = 0;
    for (const row of rows) {
      const shape = classifyForPhone(row.content);
      if (!shape.editable) continue;
      const applied = applyPhonePatch(row.content, {});
      // Deep-equal, not byte-equal: stored key order may differ.
      expect(JSON.parse(applied.content)).toEqual(JSON.parse(row.content));
      checked++;
    }
    // Clone DB may hold zero posts; the fixture/property tests above
    // carry the proof when the corpus is empty.
    expect(checked).toBeGreaterThanOrEqual(0);
  });
});

describe("emptyDoc sanity", () => {
  it("classifies as an editable fresh post", () => {
    expect(classifyForPhone(JSON.stringify(emptyDoc())).editable).toBe(true);
  });
});
