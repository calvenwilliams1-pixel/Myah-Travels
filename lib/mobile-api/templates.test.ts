// Mobile post templates tests (2026-11-30).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, templates } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { createPostComposite, parseCreatePost } from "./posts";
import {
  getTemplatePhoneInfo,
  listTemplatesForMobile,
  parseSaveAsTemplate,
  parseTemplateWrite,
  prepareTemplatePostContent,
  saveAsTemplateComposite,
  createTemplateComposite,
  updateTemplateComposite,
  deleteTemplateComposite,
  templateSeedTypes,
} from "./templates";
import { parseMobilePostContent } from "@/lib/posts/mobile-content";
import { STARTER_TEMPLATES } from "@/lib/blocks/templates";
import { validateRequiredBlocks } from "@/lib/blocks/validate";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { StoredTemplateMetadata } from "@/lib/blocks/template-store";
import type { BlockData, Template, TemplateSection } from "@/types/blocks";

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

// ---------------------------------------------------------------------
// Parity slice B (2026-12-01): Template Manager writes.
// ---------------------------------------------------------------------

describe("template manager writes", () => {
  // Snapshot any pre-existing "story" override row so the reset
  // test can put the work-clone DB back exactly as it found it.
  let storyRowBefore: typeof templates.$inferSelect | undefined;

  beforeAll(async () => {
    storyRowBefore = (
      await db.select().from(templates).where(eq(templates.slug, "story"))
    )[0];
  });

  afterAll(async () => {
    await db.delete(templates).where(eq(templates.slug, "story"));
    if (storyRowBefore) {
      await db.insert(templates).values(storyRowBefore);
    }
  });

  it("list carries manager fields (starter flag, layout, counts)", async () => {
    const { templates: list } = await listTemplatesForMobile();
    const story = list.find((t) => t.id === "story");
    expect(story?.isStarter).toBe(true);
    expect(typeof story?.hasOverride).toBe("boolean");
    expect(typeof story?.postCount).toBe("number");
    // Layout = desktop arrangementOf semantics: every section type.
    expect(story?.layout).toEqual(
      STARTER_TEMPLATES.find((t) => t.id === "story")!.sections.map((s) => s.type)
    );
    expect(story?.themeVariant).toBeTruthy();
  });

  it("create → list → update → delete round-trip", async () => {
    const name = `SliceB Template ${uniq()}`;
    const res = tx((t) =>
      createTemplateComposite(
        t,
        parseTemplateWrite({
          name,
          description: "Made by the slice B tests",
          themeVariant: "travel",
          layout: ["title", "hero", "body", "quote"],
        })
      )
    );
    expect(res.status).toBe(201);
    const slug = (res.payload as any).template.id as string;
    templateSlugs.push(slug);

    let { templates: list } = await listTemplatesForMobile();
    let found = list.find((t) => t.id === slug);
    expect(found?.name).toBe(name);
    expect(found?.isStarter).toBe(false);
    expect(found?.layout).toEqual(["title", "hero", "body", "quote"]);
    expect(found?.themeVariant).toBe("travel");
    expect(found?.postCount).toBe(0);

    // Duplicate name refused.
    expectMobileError(
      () =>
        tx((t) =>
          createTemplateComposite(
            t,
            parseTemplateWrite({ name, layout: ["title", "body"] })
          )
        ),
      409,
      "template_exists"
    );

    // Update: rename + new arrangement.
    const renamed = `${name} Renamed`;
    const upd = tx((t) =>
      updateTemplateComposite(
        t,
        slug,
        parseTemplateWrite({
          name: renamed,
          description: "Updated",
          themeVariant: "review",
          layout: ["title", "body", "verdict"],
        })
      )
    );
    expect(upd.status).toBe(200);
    ({ templates: list } = await listTemplatesForMobile());
    found = list.find((t) => t.id === slug);
    expect(found?.name).toBe(renamed);
    expect(found?.layout).toEqual(["title", "body", "verdict"]);
    expect(found?.themeVariant).toBe("review");

    // Delete while unused.
    const del = tx((t) => deleteTemplateComposite(t, slug));
    expect((del.payload as any).ok).toBe(true);
    ({ templates: list } = await listTemplatesForMobile());
    expect(list.find((t) => t.id === slug)).toBeUndefined();
  });

  it("refuses to delete a template posts are using", async () => {
    const name = `SliceB InUse ${uniq()}`;
    const res = tx((t) =>
      createTemplateComposite(
        t,
        parseTemplateWrite({ name, layout: ["title", "body"] })
      )
    );
    const slug = (res.payload as any).template.id as string;
    templateSlugs.push(slug);

    const content = await prepareTemplatePostContent(slug, "Uses the template");
    makePost(`SliceB uses ${uniq()}`, content);

    expectMobileError(() => tx((t) => deleteTemplateComposite(t, slug)), 409);
  });

  it("starter update saves an override; delete resets to the original", async () => {
    const starter = STARTER_TEMPLATES.find((t) => t.id === "story")!;
    const upd = tx((t) =>
      updateTemplateComposite(
        t,
        "story",
        parseTemplateWrite({
          name: "Story SliceB Override",
          description: starter.description ?? "",
          themeVariant: starter.themeVariant ?? "minimal",
          layout: ["title", "body"],
        })
      )
    );
    expect(upd.status).toBe(200);

    let { templates: list } = await listTemplatesForMobile();
    let story = list.find((t) => t.id === "story");
    expect(story?.name).toBe("Story SliceB Override");
    expect(story?.hasOverride).toBe(true);

    const del = tx((t) => deleteTemplateComposite(t, "story"));
    expect((del.payload as any).reset).toBe(true);

    ({ templates: list } = await listTemplatesForMobile());
    story = list.find((t) => t.id === "story");
    expect(story?.name).toBe(starter.name);
    expect(story?.hasOverride).toBe(false);
  });

  it("unknown template update/delete handling", () => {
    expectMobileError(
      () =>
        tx((t) =>
          updateTemplateComposite(
            t,
            "sliceb-does-not-exist",
            parseTemplateWrite({ name: "Nope", layout: ["title", "body"] })
          )
        ),
      404
    );
    // Deleting a missing custom template is a no-op success
    // (desktop deleteTemplateFromDb behaves the same).
    const del = tx((t) => deleteTemplateComposite(t, "sliceb-does-not-exist"));
    expect((del.payload as any).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------
// Risky fix (pass1-booking R9): a phone arrangement edit must not
// reset desktop-set section rules (optional/labels/custom caps).
// ---------------------------------------------------------------------

describe("arrangement edit preserves section rules (R9)", () => {
  let storyRowBeforeR9: typeof templates.$inferSelect | undefined;

  beforeAll(async () => {
    storyRowBeforeR9 = (
      await db.select().from(templates).where(eq(templates.slug, "story"))
    )[0];
  });

  afterAll(async () => {
    await db.delete(templates).where(eq(templates.slug, "story"));
    if (storyRowBeforeR9) {
      await db.insert(templates).values(storyRowBeforeR9);
    }
  });

  async function insertCustomTemplate(
    sections: TemplateSection[],
    layout: string[]
  ): Promise<string> {
    const slug = `r9-${uniq()}`;
    const meta: StoredTemplateMetadata = {
      version: 1,
      name: `R9 ${slug}`,
      description: "R9 fixture",
      themeVariant: "minimal",
      sections,
      layout: layout as StoredTemplateMetadata["layout"],
    };
    const now = new Date().toISOString();
    await db.insert(templates).values({
      name: meta.name,
      slug,
      contentType: "post",
      layoutData: JSON.stringify(meta),
      version: 1,
      isBuiltIn: false,
      createdAt: now,
      updatedAt: now,
    });
    templateSlugs.push(slug);
    return slug;
  }

  async function readSections(slug: string): Promise<TemplateSection[]> {
    const [row] = await db.select().from(templates).where(eq(templates.slug, slug));
    const meta = JSON.parse(row.layoutData) as StoredTemplateMetadata;
    return meta.sections;
  }

  const desktopSections: TemplateSection[] = [
    { id: "d-title", type: "title", label: "Headline", state: "required", maxCount: 1 },
    { id: "d-body", type: "body", label: "Story", state: "required", maxCount: 99 },
    { id: "d-quote", type: "quote", label: "Pull Quote", state: "optional", maxCount: 5 },
    { id: "d-gallery", type: "gallery", label: "Photos", state: "optional", maxCount: 3 },
  ];

  it("optional section, label and custom maxCount survive a phone arrangement edit", async () => {
    const slug = await insertCustomTemplate(desktopSections, ["title", "body", "quote", "gallery"]);
    tx((t) =>
      updateTemplateComposite(
        t,
        slug,
        parseTemplateWrite({ name: `R9 ${slug}`, layout: ["title", "quote", "body", "gallery"] })
      )
    );
    const sections = await readSections(slug);
    expect(sections.map((s) => s.type)).toEqual(["title", "quote", "body", "gallery"]);
    expect(sections.find((s) => s.type === "quote")).toMatchObject({
      label: "Pull Quote",
      state: "optional",
      maxCount: 5,
    });
    expect(sections.find((s) => s.type === "gallery")).toMatchObject({
      label: "Photos",
      state: "optional",
      maxCount: 3,
    });
    expect(sections.find((s) => s.type === "body")).toMatchObject({
      label: "Story",
      state: "required",
      maxCount: 99,
    });
    expect(sections.find((s) => s.type === "title")?.label).toBe("Headline");
  });

  it("maxCount is raised when the new layout uses more of a type than the old cap", async () => {
    const slug = await insertCustomTemplate(
      [
        { id: "d-body", type: "body", label: "Story", state: "required", maxCount: 2 },
        { id: "d-quote", type: "quote", label: "Pull Quote", state: "optional", maxCount: 1 },
      ],
      ["body", "quote"]
    );
    tx((t) =>
      updateTemplateComposite(
        t,
        slug,
        parseTemplateWrite({
          name: `R9 ${slug}`,
          layout: ["body", "body", "body", "body", "quote", "quote", "quote"],
        })
      )
    );
    const sections = await readSections(slug);
    expect(sections.find((s) => s.type === "body")?.maxCount).toBe(4);
    expect(sections.find((s) => s.type === "quote")).toMatchObject({
      label: "Pull Quote",
      state: "optional",
      maxCount: 3,
    });
  });

  it("a type newly added to the layout defaults to required with a blank label", async () => {
    const slug = await insertCustomTemplate(desktopSections, ["title", "body", "quote", "gallery"]);
    tx((t) =>
      updateTemplateComposite(
        t,
        slug,
        parseTemplateWrite({ name: `R9 ${slug}`, layout: ["title", "body", "verdict"] })
      )
    );
    const sections = await readSections(slug);
    expect(sections.find((s) => s.type === "verdict")).toMatchObject({
      label: "",
      state: "required",
      maxCount: 1,
    });
    // Existing types keep their rules alongside the new one.
    expect(sections.find((s) => s.type === "body")?.label).toBe("Story");
  });

  it("a type removed from the layout drops its rules", async () => {
    const slug = await insertCustomTemplate(desktopSections, ["title", "body", "quote", "gallery"]);
    tx((t) =>
      updateTemplateComposite(
        t,
        slug,
        parseTemplateWrite({ name: `R9 ${slug}`, layout: ["title", "body"] })
      )
    );
    const sections = await readSections(slug);
    expect(sections.map((s) => s.type)).toEqual(["title", "body"]);
  });

  it("publish validation is unchanged: missing a formerly-optional section still validates", async () => {
    const slug = await insertCustomTemplate(desktopSections, ["title", "body", "quote", "gallery"]);
    tx((t) =>
      updateTemplateComposite(
        t,
        slug,
        parseTemplateWrite({ name: `R9 ${slug}`, layout: ["title", "body", "quote", "gallery"] })
      )
    );
    const sections = await readSections(slug);
    const template: Template = {
      id: slug,
      name: `R9 ${slug}`,
      description: "",
      sections,
    };
    const filledBody = serializeBodyContent(
      JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Words here" }] }],
      })
    );
    const blocks: BlockData[] = [
      { id: "b1", type: "title", data: { text: "A headline", level: 1 } },
      { id: "b2", type: "body", data: { tiptapJson: filledBody } },
    ];
    // No quote/gallery blocks — both are optional, so nothing is missing.
    expect(validateRequiredBlocks(blocks, template)).toEqual([]);
  });

  it("an update without a layout leaves sections untouched", async () => {
    const slug = await insertCustomTemplate(desktopSections, ["title", "body", "quote", "gallery"]);
    tx((t) =>
      updateTemplateComposite(t, slug, parseTemplateWrite({ name: `R9 ${slug} renamed` }))
    );
    const sections = await readSections(slug);
    expect(sections).toEqual(desktopSections);
  });

  it("editing a starter's arrangement on the phone preserves the starter's rules", async () => {
    const starter = STARTER_TEMPLATES.find((t) => t.id === "story")!;
    tx((t) =>
      updateTemplateComposite(
        t,
        "story",
        parseTemplateWrite({
          name: starter.name,
          description: starter.description ?? "",
          themeVariant: starter.themeVariant ?? "minimal",
          layout: ["title", "body", "quote"],
        })
      )
    );
    const sections = await readSections("story");
    expect(sections.find((s) => s.type === "quote")).toMatchObject({
      label: "Pull Quote",
      state: "optional",
      maxCount: 5,
    });
    expect(sections.find((s) => s.type === "body")).toMatchObject({
      label: "Main Content",
      state: "required",
      maxCount: 99,
    });
  });
});
