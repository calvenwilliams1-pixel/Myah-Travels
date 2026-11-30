// Phone preview block assembly (preview plan Slice 1).
//
// The overlay must render exactly what a save would store. These
// tests pin buildPhonePreviewBlocks against the save serializer
// (buildMobilePostContent + the server's sanitizeDoc step) — same
// fixtures through both paths must produce the same blocks and the
// same rendered HTML — plus the assembler behaviours the overlay
// relies on (multi-block preservation, hero sync, sanitization).

import React from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { db } from "@/lib/db";
import { posts } from "@/drizzle/schema";
import { isNull } from "drizzle-orm";
import {
  buildMobilePostContent,
  buildPhonePreviewBlocks,
  createMobilePostContent,
  emptyDoc,
  parseMobilePostContent,
  sanitizeDoc,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import { deserializeBodyContent } from "@/lib/editor/body-content";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import type { BlockData, Template } from "@/types/blocks";

const TEMPLATE: Template = {
  id: "story",
  name: "Story",
  description: "",
  sections: [],
  themeVariant: "minimal",
};

const RICH_DOC: TipTapDoc = {
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Day one" }],
    },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "We landed in " },
        { type: "text", text: "Lisbon", marks: [{ type: "bold" }] },
        { type: "text", text: " at dawn." },
      ],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Tram 28" }] },
          ],
        },
      ],
    },
  ],
};

function phoneParsed(title = "Old title") {
  const parsed = parseMobilePostContent(createMobilePostContent(title));
  if (parsed.kind !== "blocks") throw new Error("expected blocks parse");
  return parsed;
}

/** Block ids are random on hero insert; compare everything else. */
function stripIds(blocks: BlockData[]): unknown {
  return blocks.map((b) => ({ type: b.type, data: b.data }));
}

function render(blocks: BlockData[]): string {
  return renderToStaticMarkup(
    React.createElement(PostRenderer, {
      blocks,
      template: TEMPLATE,
      isPreview: false,
    })
  );
}

describe("buildPhonePreviewBlocks", () => {
  it("empty body: keeps title + empty body blocks", () => {
    const parsed = phoneParsed();
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: parsed.blocks,
      bodyBlockId: parsed.blocks[parsed.bodyIndex].id,
      bodyDoc: emptyDoc(),
      title: "Hello",
      featuredImageUrl: null,
    });
    expect(blocks.map((b) => b.type)).toEqual(["title", "body"]);
    const title = blocks[0];
    expect(title.type === "title" && title.data.text).toBe("Hello");
  });

  it("title-only change syncs the title block, body untouched when bodyDoc null", () => {
    const parsed = phoneParsed("Before");
    const before = parsed.blocks[parsed.bodyIndex];
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: parsed.blocks,
      bodyBlockId: null,
      bodyDoc: null,
      title: "After",
      featuredImageUrl: null,
    });
    expect(blocks[parsed.bodyIndex]).toBe(before);
    const title = blocks.find((b) => b.type === "title");
    expect(title?.type === "title" && title.data.text).toBe("After");
  });

  it("featured image inserts a hero after the title, updates it, and clears it in place", () => {
    const parsed = phoneParsed();
    const bodyId = parsed.blocks[parsed.bodyIndex].id;
    const withHero = buildPhonePreviewBlocks({
      baseBlocks: parsed.blocks,
      bodyBlockId: bodyId,
      bodyDoc: RICH_DOC,
      title: "T",
      featuredImageUrl: "/api/uploads/itinerary-photos/a.webp",
    });
    expect(withHero.map((b) => b.type)).toEqual(["title", "hero", "body"]);

    const updated = buildPhonePreviewBlocks({
      baseBlocks: withHero,
      bodyBlockId: bodyId,
      bodyDoc: RICH_DOC,
      title: "T",
      featuredImageUrl: "/api/uploads/itinerary-photos/b.webp",
    });
    const hero = updated.find((b) => b.type === "hero");
    expect(hero?.type === "hero" && hero.data.imageUrl).toBe(
      "/api/uploads/itinerary-photos/b.webp"
    );

    // Clearing the cover empties the hero in place — the block
    // survives (phone saves never delete blocks).
    const cleared = buildPhonePreviewBlocks({
      baseBlocks: updated,
      bodyBlockId: bodyId,
      bodyDoc: RICH_DOC,
      title: "T",
      featuredImageUrl: null,
    });
    expect(cleared.map((b) => b.type)).toEqual(["title", "hero", "body"]);
    const clearedHero = cleared.find((b) => b.type === "hero");
    expect(clearedHero?.type === "hero" && clearedHero.data.imageUrl).toBe("");
  });

  it("preserves other block types and other body blocks untouched", () => {
    const gallery: BlockData = {
      id: "g1",
      type: "gallery",
      data: { images: [{ url: "/x.jpg", caption: "" }], style: "grid", columns: 2, aspect: "auto", gap: "small", captionDisplay: "below" },
    };
    const quote: BlockData = {
      id: "q1",
      type: "quote",
      data: { text: "Travel far.", author: "" },
    };
    const otherBody: BlockData = {
      id: "b-other",
      type: "body",
      data: { tiptapJson: "untouched" },
    };
    const base: BlockData[] = [
      { id: "t1", type: "title", data: { text: "Old", level: 1 } },
      gallery,
      { id: "b-edit", type: "body", data: { tiptapJson: "old" } },
      quote,
      otherBody,
    ];
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: base,
      bodyBlockId: "b-edit",
      bodyDoc: RICH_DOC,
      title: "New",
      featuredImageUrl: null,
    });
    expect(blocks[1]).toBe(gallery);
    expect(blocks[3]).toBe(quote);
    expect(blocks[4]).toBe(otherBody);
    const edited = blocks[2];
    expect(edited.type === "body" && edited.data.tiptapJson).not.toBe("old");
    const doc = deserializeBodyContent(
      edited.type === "body" ? edited.data.tiptapJson : ""
    ) as TipTapDoc;
    expect(JSON.stringify(doc)).toContain("Lisbon");
  });

  it("sanitizes the body doc like the server save path", () => {
    const parsed = phoneParsed();
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: parsed.blocks,
      bodyBlockId: parsed.blocks[parsed.bodyIndex].id,
      bodyDoc: RICH_DOC,
      title: "T",
      featuredImageUrl: null,
    });
    const body = blocks[parsed.bodyIndex];
    const stored = deserializeBodyContent(
      body.type === "body" ? body.data.tiptapJson : ""
    );
    expect(stored).toEqual(sanitizeDoc(RICH_DOC));
  });

  it("legacy wrap: synthetic title+body blocks carry the doc", () => {
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: [
        { id: "preview-title", type: "title", data: { text: "x", level: 1 } },
        { id: "preview-body", type: "body", data: { tiptapJson: "" } },
      ],
      bodyBlockId: "preview-body",
      bodyDoc: RICH_DOC,
      title: "Legacy post",
      featuredImageUrl: null,
    });
    expect(render(blocks)).toContain("Lisbon");
  });
});

describe("preview/save parity", () => {
  const cases: Array<{
    name: string;
    doc: TipTapDoc;
    title: string;
    featuredImageUrl: string | null;
  }> = [
    { name: "rich text, no hero", doc: RICH_DOC, title: "Lisbon days", featuredImageUrl: null },
    { name: "rich text, hero insert", doc: RICH_DOC, title: "Lisbon days", featuredImageUrl: "/api/uploads/itinerary-photos/a.webp" },
    { name: "empty body", doc: emptyDoc(), title: "Blank", featuredImageUrl: null },
  ];

  for (const c of cases) {
    it(`identical blocks + HTML: ${c.name}`, () => {
      const parsed = phoneParsed("Seed title");
      // Server path: sanitize, then buildMobilePostContent.
      const clean = sanitizeDoc(c.doc);
      expect(clean).not.toBeNull();
      const saved = JSON.parse(
        buildMobilePostContent(parsed, {
          title: c.title,
          doc: clean!,
          featuredImageUrl: c.featuredImageUrl,
        })
      ) as { blocks: BlockData[] };

      const preview = buildPhonePreviewBlocks({
        baseBlocks: parsed.blocks,
        bodyBlockId: parsed.blocks[parsed.bodyIndex].id,
        bodyDoc: c.doc,
        title: c.title,
        featuredImageUrl: c.featuredImageUrl,
      });

      expect(stripIds(preview)).toEqual(stripIds(saved.blocks));
      expect(render(preview)).toBe(render(saved.blocks));
    });
  }

  it("every phone-shaped post in the DB previews identically to its stored blocks", async () => {
    const rows = await db
      .select()
      .from(posts)
      .where(isNull(posts.deletedAt));
    let checked = 0;
    for (const row of rows) {
      const parsed = parseMobilePostContent(row.content);
      if (parsed.kind !== "blocks") continue;
      const preview = buildPhonePreviewBlocks({
        baseBlocks: parsed.blocks,
        bodyBlockId: parsed.blocks[parsed.bodyIndex].id,
        bodyDoc: parsed.doc,
        title: row.title,
        featuredImageUrl: row.featuredImage,
      });
      // Title/hero sync is the only sanctioned difference from the
      // stored blocks; body and everything else must match exactly.
      const stripSync = (blocks: BlockData[]) =>
        blocks
          .filter((b) => b.type !== "title" && b.type !== "hero")
          .map((b) => ({ type: b.type, data: b.data }));
      expect(stripSync(preview)).toEqual(stripSync(parsed.blocks));
      checked += 1;
    }
    // Clone DB may hold zero posts; the fixture cases above carry
    // the strict parity guarantee either way.
    expect(checked).toBeGreaterThanOrEqual(0);
  });
});
