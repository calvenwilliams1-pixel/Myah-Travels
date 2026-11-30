// Start blank (2026-11-30): a new post seeded with exactly a title
// block + one body block — fully phone-editable, no quiet row, and
// save-as-template from it produces a startable template.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, templates } from "@/drizzle/schema";
import { classifyForPhone } from "@/lib/posts/mobile-content";
import {
  createPostComposite,
  getPostForMobile,
  parseCreatePost,
} from "./posts";
import {
  getTemplatePhoneInfo,
  parseSaveAsTemplate,
  prepareBlankPostContent,
  prepareTemplatePostContent,
  saveAsTemplateComposite,
} from "./templates";
import { getEditorTemplates } from "@/lib/blocks/template-store";
import { templateSeedTypes } from "@/lib/templates/seed";
import type { BlockData } from "@/types/blocks";

const postIds: number[] = [];
const templateIds: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

afterAll(async () => {
  if (postIds.length > 0) {
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
  if (templateIds.length > 0) {
    await db.delete(templates).where(inArray(templates.id, templateIds));
  }
});

describe("prepareBlankPostContent", () => {
  it("seeds exactly [title, body] with templateId blank", () => {
    const content = prepareBlankPostContent("My blank post");
    const parsed = JSON.parse(content) as { blocks: BlockData[]; templateId: string };
    expect(parsed.templateId).toBe("blank");
    expect(parsed.blocks.map((b) => b.type)).toEqual(["title", "body"]);
    expect((parsed.blocks[0].data as { text: string }).text).toBe("My blank post");
  });

  it("classifies fully phone-editable (no locked sections)", () => {
    const shape = classifyForPhone(prepareBlankPostContent("X"));
    expect(shape.editable).toBe(true);
    expect(shape.lockedBlockIds).toEqual([]);
    expect(shape.heroBlockId).toBeFalsy();
  });
});

describe("blank create + save as template", () => {
  it("creates a post with no locked sections (no quiet row / nudge)", async () => {
    const title = `Blank test ${uniq()}`;
    const res = tx((t) =>
      createPostComposite(
        t,
        parseCreatePost({ title, blank: true }),
        prepareBlankPostContent(title)
      )
    );
    const post = (res.payload as { post: { id: number } }).post;
    postIds.push(post.id);
    const detail = await getPostForMobile(post.id);
    expect(detail.editable).toBe(true);
    expect(detail.lockedSections).toEqual([]);
    const blocks = (JSON.parse(detail.post.content) as { blocks: BlockData[] }).blocks;
    expect(blocks.map((b) => b.type)).toEqual(["title", "body"]);
  });

  it("save-as-template from a blank post produces a startable template", async () => {
    const title = `Blank tpl ${uniq()}`;
    const res = tx((t) =>
      createPostComposite(
        t,
        parseCreatePost({ title, blank: true }),
        prepareBlankPostContent(title)
      )
    );
    const post = (res.payload as { post: { id: number; revision: number } }).post;
    postIds.push(post.id);

    const name = `BlankTpl ${uniq()}`;
    const saved = tx((t) =>
      saveAsTemplateComposite(
        t,
        post.id,
        parseSaveAsTemplate({ name, expectedRevision: post.revision })
      )
    );
    const tpl = (saved.payload as { template: { id: string } }).template;
    templateIds.push(tpl.id);

    const all = await getEditorTemplates();
    const found = all.find((t) => t.id === tpl.id);
    expect(found).toBeTruthy();
    const info = getTemplatePhoneInfo(templateSeedTypes(found!));
    expect(info.startable).toBe(true);

    const seeded = await prepareTemplatePostContent(tpl.id, "From blank template");
    const blocks = (JSON.parse(seeded) as { blocks: BlockData[] }).blocks;
    expect(blocks.map((b) => b.type)).toEqual(["title", "body"]);
  });

  it("parseCreatePost accepts blank and rejects blank+templateId together is not required", () => {
    expect(parseCreatePost({ title: "T", blank: true }).blank).toBe(true);
    expect(parseCreatePost({ title: "T" }).blank).toBeUndefined();
    expect(parseCreatePost({ title: "T", templateId: "story" }).templateId).toBe("story");
  });
});
