// Mobile post templates tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, templates } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { createPostComposite, parseCreatePost } from "./posts";
import {
  getTemplatePhoneInfo,
  listTemplatesForMobile,
  parseSaveAsTemplate,
  prepareTemplatePostContent,
  saveAsTemplateComposite,
  templateSeedTypes,
} from "./templates";
import { parseMobilePostContent } from "@/lib/posts/mobile-content";
import { STARTER_TEMPLATES } from "@/lib/blocks/templates";

const postIds: number[] = [];
const templateSlugs: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function expectMobileError(fn: () => unknown, status: number, code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
    return;
  }
  throw new Error(`Expected MobileApiError ${status}, but nothing was thrown`);
}

async function expectMobileErrorAsync(fn: () => Promise<unknown>, status: number, code?: string) {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    const e = err as MobileApiError;
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
    return;
  }
  throw new Error(`Expected MobileApiError ${status}, but nothing was thrown`);
}

function makePost(title: string, preparedContent?: string) {
  const input = parseCreatePost({ title });
  const res = tx((t) => createPostComposite(t, input, preparedContent));
  const payload = res.payload as {
    post: { id: number; revision: number; content: string };
    editable: boolean;
  };
  postIds.push(payload.post.id);
  return payload;
}

afterAll(async () => {
  if (postIds.length > 0) {
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
  if (templateSlugs.length > 0) {
    await db.delete(templates).where(inArray(templates.slug, templateSlugs));
  }
});

describe("template list + phone info", () => {
  it("all three starters are startable; guide/review carry extra sections", () => {
    const story = STARTER_TEMPLATES.find((t) => t.id === "story")!;
    const guide = STARTER_TEMPLATES.find((t) => t.id === "travel-guide")!;
    const review = STARTER_TEMPLATES.find((t) => t.id === "review")!;
    expect(templateSeedTypes(story)).toEqual(["title", "hero", "body"]);
    expect(getTemplatePhoneInfo(templateSeedTypes(story))).toEqual({
      startable: true,
      reason: "ok",
      extraSections: [],
    });
    const guideInfo = getTemplatePhoneInfo(templateSeedTypes(guide));
    expect(guideInfo.startable).toBe(true);
    expect(guideInfo.extraSections).toEqual(["Quick Facts"]);
    const reviewInfo = getTemplatePhoneInfo(templateSeedTypes(review));
    expect(reviewInfo.startable).toBe(true);
    expect(reviewInfo.extraSections).toEqual(["Pros & Cons", "Verdict"]);
    // Two body blocks: startable — the phone edits the first.
    expect(getTemplatePhoneInfo(["title", "body", "body"]).startable).toBe(true);
  });

  it("pathological shapes refuse with reasons", () => {
    expect(getTemplatePhoneInfo(["title", "hero"]).reason).toBe("no_body");
    expect(getTemplatePhoneInfo(["title", "title", "body"]).reason).toBe(
      "multiple_title"
    );
    expect(getTemplatePhoneInfo(["hero", "hero", "body"]).reason).toBe(
      "multiple_hero"
    );
    expect(getTemplatePhoneInfo(["title", "hero"]).startable).toBe(false);
  });

  it("listTemplatesForMobile carries startable + extras (phoneEditable alias)", async () => {
    const { templates: list } = await listTemplatesForMobile();
    const story = list.find((t) => t.id === "story");
    expect(story?.startable).toBe(true);
    expect(story?.phoneEditable).toBe(true);
    expect(story?.extraSections).toEqual([]);
    const guide = list.find((t) => t.id === "travel-guide");
    expect(guide?.startable).toBe(true);
    expect(guide?.phoneEditable).toBe(true);
    expect(guide?.extraSections).toEqual(["Quick Facts"]);
    const review = list.find((t) => t.id === "review");
    expect(review?.startable).toBe(true);
    expect(review?.extraSections).toEqual(["Pros & Cons", "Verdict"]);
  });
});

describe("create from template", () => {
  it("story template content opens editable with the title in place", async () => {
    const title = `Templated ${uniq()}`;
    const content = await prepareTemplatePostContent("story", title);
    const parsed = parseMobilePostContent(content);
    expect(parsed.kind).toBe("blocks");
    if (parsed.kind === "blocks") {
      expect(parsed.templateId).toBe("story");
      const titleBlock = parsed.blocks.find((b) => b.type === "title");
      expect(titleBlock?.type === "title" && titleBlock.data.text).toBe(title);
    }
    const payload = makePost(title, content);
    expect(payload.editable).toBe(true);
  });

  it("review template seeds every section and opens editable", async () => {
    const title = `Review ${uniq()}`;
    const content = await prepareTemplatePostContent("review", title);
    const parsed = parseMobilePostContent(content);
    expect(parsed.kind).toBe("blocks");
    if (parsed.kind === "blocks") {
      expect(parsed.blocks.map((b) => b.type)).toEqual([
        "title",
        "hero",
        "prosCons",
        "body",
        "verdict",
      ]);
      expect(parsed.blocks[parsed.bodyIndex].type).toBe("body");
    }
    const payload = makePost(title, content);
    expect(payload.editable).toBe(true);
  });

  it("unknown template id is a 404", async () => {
    await expectMobileErrorAsync(
      () => prepareTemplatePostContent(`nope-${uniq()}`, "x"),
      404,
      "template_not_found"
    );
  });
});

describe("save as template", () => {
  it("round-trip: save → appears in list → new post starts from it", async () => {
    const post = makePost(`Source ${uniq()}`);
    const name = `Phone Layout ${uniq()}`;
    const input = parseSaveAsTemplate({
      name,
      expectedRevision: post.post.revision,
    });
    const res = tx((t) => saveAsTemplateComposite(t, post.post.id, input));
    const payload = res.payload as {
      template: { id: string; name: string };
      revision: number;
    };
    templateSlugs.push(payload.template.id);
    expect(res.status).toBe(201);
    expect(payload.template.name).toBe(name);
    expect(payload.revision).toBe(post.post.revision + 1);

    // The post now points at the new template.
    const [row] = await db.select().from(posts).where(eq(posts.id, post.post.id));
    const parsed = parseMobilePostContent(row.content);
    expect(parsed.kind === "blocks" && parsed.templateId).toBe(payload.template.id);

    // It shows in the phone list, phone-editable, and seeds a post.
    const { templates: list } = await listTemplatesForMobile();
    const mine = list.find((t) => t.id === payload.template.id);
    expect(mine?.phoneEditable).toBe(true);
    const content = await prepareTemplatePostContent(payload.template.id, `Next ${uniq()}`);
    const next = makePost(`Next ${uniq()}`, content);
    expect(next.editable).toBe(true);
  });

  it("duplicate names and starter names are refused", () => {
    const post = makePost(`Dup ${uniq()}`);
    const name = `Dup Layout ${uniq()}`;
    const input = parseSaveAsTemplate({ name, expectedRevision: post.post.revision });
    const first = tx((t) => saveAsTemplateComposite(t, post.post.id, input));
    templateSlugs.push((first.payload as { template: { id: string } }).template.id);
    const post2 = makePost(`Dup2 ${uniq()}`);
    expectMobileError(
      () =>
        tx((t) =>
          saveAsTemplateComposite(
            t,
            post2.post.id,
            parseSaveAsTemplate({ name, expectedRevision: post2.post.revision })
          )
        ),
      409,
      "template_exists"
    );
    expectMobileError(
      () =>
        tx((t) =>
          saveAsTemplateComposite(
            t,
            post2.post.id,
            parseSaveAsTemplate({ name: "Story", expectedRevision: post2.post.revision })
          )
        ),
      409,
      "template_exists"
    );
  });

  it("stale revision is a 409, missing post a 404", () => {
    const post = makePost(`Stale ${uniq()}`);
    expectMobileError(
      () =>
        tx((t) =>
          saveAsTemplateComposite(
            t,
            post.post.id,
            parseSaveAsTemplate({ name: `Stale ${uniq()}`, expectedRevision: post.post.revision + 5 })
          )
        ),
      409,
      "stale_edit"
    );
    expectMobileError(
      () =>
        tx((t) =>
          saveAsTemplateComposite(
            t,
            99999999,
            parseSaveAsTemplate({ name: `Gone ${uniq()}`, expectedRevision: 1 })
          )
        ),
      404,
      "not_found"
    );
  });
});
