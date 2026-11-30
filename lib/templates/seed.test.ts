// Shared template seeding parity (templates dual-version plan,
// Slice 1): desktop BlockEditor and phone create-from-template run
// the same seedBlocksForTemplate, so both surfaces start a post
// with identical blocks.

import { describe, it, expect } from "vitest";
import {
  seedBlocksForTemplate,
  templateSeedTypes,
} from "@/lib/templates/seed";
import { STARTER_TEMPLATES } from "@/lib/blocks/templates";
import { prepareTemplatePostContent } from "@/lib/mobile-api/templates";
import { emptyDoc } from "@/lib/posts/mobile-content";
import type { BlockData, Template } from "@/types/blocks";

function stripIds(blocks: BlockData[]): unknown {
  return blocks.map((b) => ({ type: b.type, data: b.data }));
}

describe("seedBlocksForTemplate", () => {
  it("seeds every starter's required blocks in order", () => {
    const story = STARTER_TEMPLATES.find((t) => t.id === "story")!;
    expect(seedBlocksForTemplate(story).map((b) => b.type)).toEqual([
      "title",
      "hero",
      "body",
    ]);
    const guide = STARTER_TEMPLATES.find((t) => t.id === "travel-guide")!;
    expect(seedBlocksForTemplate(guide).map((b) => b.type)).toEqual([
      "title",
      "hero",
      "quickFacts",
      "body",
    ]);
    const review = STARTER_TEMPLATES.find((t) => t.id === "review")!;
    expect(seedBlocksForTemplate(review).map((b) => b.type)).toEqual([
      "title",
      "hero",
      "prosCons",
      "body",
      "verdict",
    ]);
  });

  it("layout templates seed the full arrangement, duplicates included", () => {
    const layoutTemplate: Template = {
      id: "custom",
      name: "Custom",
      description: "",
      sections: [],
      layout: ["title", "body", "gallery", "body"],
    };
    expect(templateSeedTypes(layoutTemplate)).toEqual([
      "title",
      "body",
      "gallery",
      "body",
    ]);
    expect(seedBlocksForTemplate(layoutTemplate).map((b) => b.type)).toEqual([
      "title",
      "body",
      "gallery",
      "body",
    ]);
  });

  it("desktop defaults: no title text, body keeps registry default", () => {
    const story = STARTER_TEMPLATES.find((t) => t.id === "story")!;
    const blocks = seedBlocksForTemplate(story);
    const title = blocks.find((b) => b.type === "title");
    expect(title?.type === "title" && title.data.text).toBe("");
    const body = blocks.find((b) => b.type === "body");
    expect(body?.type === "body" && body.data.tiptapJson).toBe("");
  });

  it("phone opts: title text + empty-doc envelope in every body", () => {
    const layoutTemplate: Template = {
      id: "custom",
      name: "Custom",
      description: "",
      sections: [],
      layout: ["title", "body", "body"],
    };
    const blocks = seedBlocksForTemplate(layoutTemplate, {
      title: "My trip",
      bodyDoc: emptyDoc(),
    });
    const title = blocks.find((b) => b.type === "title");
    expect(title?.type === "title" && title.data.text).toBe("My trip");
    for (const b of blocks.filter((x) => x.type === "body")) {
      expect(b.type === "body" && b.data.tiptapJson).toContain('"version":1');
    }
  });

  it("parity: phone create content matches the shared seed", async () => {
    for (const starter of STARTER_TEMPLATES) {
      const content = await prepareTemplatePostContent(starter.id, "Parity");
      const parsed = JSON.parse(content) as { blocks: BlockData[] };
      const seeded = seedBlocksForTemplate(starter, {
        title: "Parity",
        bodyDoc: emptyDoc(),
      });
      expect(stripIds(parsed.blocks)).toEqual(stripIds(seeded));
    }
  });
});
