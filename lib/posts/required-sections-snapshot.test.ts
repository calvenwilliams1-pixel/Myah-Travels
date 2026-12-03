// Risky fix #49 (bug-hunt pass4-seams R6): template edits used to
// change existing posts' publishability on desktop (validation ran
// against the CURRENT template) while the phone checked no sections
// at all. Posts now snapshot their template's required sections at
// create; desktop publish/schedule, phone publish/schedule, the
// scheduled-edit guard, and the publish job all validate against
// the snapshot. Snapshot-less posts fall back to the current
// template on the interactive surfaces (desktop behaviour); the job
// keeps its title + words bar for them.

import { describe, it, expect, afterAll } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activityLog,
  posts,
  postTags,
  postVersions,
  revisions,
  templates,
} from "@/drizzle/schema";
import { publishScheduledPosts } from "@/lib/jobs";
import { MobileApiError } from "@/lib/mobile-api";
import {
  createPostComposite,
  parseCreatePost,
  parsePatchPost,
  parseRevisionInput,
  parseSchedulePost,
  patchPostComposite,
  publishPostComposite,
  schedulePostComposite,
} from "@/lib/mobile-api/posts";
import {
  parseSaveAsTemplate,
  prepareBlankPostContent,
  prepareTemplatePostContent,
  saveAsTemplateComposite,
} from "@/lib/mobile-api/templates";
import { createMobilePostContent } from "@/lib/posts/mobile-content";
import {
  envelopeFromContent,
  missingRequiredSections,
  requiredSectionsOf,
  snapshotFromContent,
  withRequiredSections,
} from "@/lib/blocks/validate";
import { missingPublishSections } from "@/lib/posts/readiness";
import {
  mergeSnapshotForSave,
  stampSnapshotForCreate,
} from "@/lib/posts/snapshot-merge";
import { restorePostVersion } from "@/lib/posts/versions";
import type { BlockData, Template } from "@/types/blocks";

const createdIds: number[] = [];
const createdTemplateSlugs: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PAST = "2020-01-01T00:00:00.000Z";
const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();
const COVER = "itinerary-photos/abcdefghijklmnop.webp";

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function docWithText(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

const titleBlock = (text: string): BlockData =>
  ({ id: "t", type: "title", data: { text, level: 1 } }) as BlockData;
const bodyBlock = (text: string): BlockData =>
  ({
    id: "b",
    type: "body",
    data: {
      tiptapJson: JSON.stringify({
        version: 1,
        content: docWithText(text),
      }),
    },
  }) as BlockData;
const heroBlock = (imageUrl: string): BlockData =>
  ({ id: "h", type: "hero", data: { imageUrl, alt: "" } }) as BlockData;

function envelope(
  blocks: BlockData[],
  templateId: string,
  requiredSections?: { type: string; label: string }[]
): string {
  return JSON.stringify({
    blocks,
    templateId,
    ...(requiredSections ? { requiredSections } : {}),
  });
}

const HERO_REQUIRED = [{ type: "hero", label: "Hero Image" }];

async function insertPost(content: string, status = "draft") {
  const [row] = await db
    .insert(posts)
    .values({
      title: `R6 post ${uniq()}`,
      slug: `r6-post-${uniq()}`,
      content,
      status,
      revision: 1,
    })
    .returning();
  createdIds.push(row.id);
  return row;
}

async function rowOf(id: number) {
  const [row] = await db.select().from(posts).where(eq(posts.id, id));
  return row;
}

function sectionsMeta(sections: unknown[]) {
  return JSON.stringify({
    version: 1,
    name: "R6 Template",
    description: "",
    themeVariant: "minimal",
    sections,
  });
}

const TITLE_SECTION = {
  id: "r6-title",
  type: "title",
  label: "Article Title",
  state: "required",
  maxCount: 1,
};
const BODY_SECTION = {
  id: "r6-body",
  type: "body",
  label: "Main Content",
  state: "required",
  maxCount: 99,
};
const HERO_SECTION = {
  id: "r6-hero",
  type: "hero",
  label: "Hero Image",
  state: "required",
  maxCount: 1,
};

async function insertTemplate(slug: string, sections: unknown[]) {
  const now = new Date().toISOString();
  await db.insert(templates).values({
    name: "R6 Template",
    slug,
    contentType: "post",
    layoutData: sectionsMeta(sections),
    version: 1,
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
  });
  createdTemplateSlugs.push(slug);
}

afterAll(async () => {
  if (createdIds.length > 0) {
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "post"),
          inArray(activityLog.entityId, createdIds)
        )
      );
    await db.delete(postVersions).where(inArray(postVersions.postId, createdIds));
    await db.delete(revisions).where(inArray(revisions.contentId, createdIds));
    await db.delete(postTags).where(inArray(postTags.postId, createdIds));
    await db.delete(posts).where(inArray(posts.id, createdIds));
  }
  if (createdTemplateSlugs.length > 0) {
    await db
      .delete(templates)
      .where(inArray(templates.slug, createdTemplateSlugs));
  }
});

// -------------------------------------------------------------------
// Pure helpers
// -------------------------------------------------------------------

describe("snapshot helpers (R6)", () => {
  it("requiredSectionsOf keeps only required sections, in order", () => {
    const template = {
      id: "x",
      name: "X",
      description: "",
      sections: [
        { id: "1", type: "title", label: "T", state: "required", maxCount: 1 },
        { id: "2", type: "quote", label: "Q", state: "optional", maxCount: 1 },
        { id: "3", type: "hero", label: "H", state: "required", maxCount: 1 },
      ],
    } as Template;
    expect(requiredSectionsOf(template)).toEqual([
      { type: "title", label: "T" },
      { type: "hero", label: "H" },
    ]);
    expect(requiredSectionsOf(null)).toEqual([]);
  });

  it("snapshotFromContent distinguishes absent, empty, and present", () => {
    expect(snapshotFromContent(envelope([titleBlock("T")], "story"))).toBeNull();
    expect(snapshotFromContent(envelope([titleBlock("T")], "blank", []))).toEqual([]);
    expect(
      snapshotFromContent(envelope([titleBlock("T")], "story", HERO_REQUIRED))
    ).toEqual(HERO_REQUIRED);
    expect(snapshotFromContent("not json")).toBeNull();
    expect(snapshotFromContent(JSON.stringify(docWithText("x")))).toBeNull();
  });

  it("missingPublishSections: snapshot wins over the current template", () => {
    const content = envelope([titleBlock("T"), bodyBlock("words")], "story", []);
    const strictTemplate = {
      id: "story",
      name: "Story",
      description: "",
      sections: [HERO_SECTION],
    } as unknown as Template;
    // Snapshot says nothing required — template edit can't tighten it.
    expect(missingPublishSections(content, strictTemplate)).toEqual([]);
    // Without a snapshot the template decides.
    const legacy = envelope([titleBlock("T"), bodyBlock("words")], "story");
    expect(missingPublishSections(legacy, strictTemplate)).toEqual(["Hero Image"]);
    expect(missingPublishSections(legacy)).toEqual([]);
    // Legacy bare doc: no sections to check.
    expect(
      missingPublishSections(JSON.stringify(docWithText("words")), strictTemplate)
    ).toEqual([]);
  });

  it("missingRequiredSections treats an empty hero as missing", () => {
    expect(
      missingRequiredSections([heroBlock("")], [
        { type: "hero", label: "Hero Image" },
      ])
    ).toEqual(["Hero Image"]);
    expect(
      missingRequiredSections([heroBlock("/x.jpg")], [
        { type: "hero", label: "Hero Image" },
      ])
    ).toEqual([]);
  });
});

describe("desktop snapshot merge (R6)", () => {
  const storyTemplate = {
    id: "story",
    name: "Story",
    description: "",
    sections: [TITLE_SECTION, HERO_SECTION, BODY_SECTION],
  } as unknown as Template;
  const reviewTemplate = {
    id: "review",
    name: "Review",
    description: "",
    sections: [
      TITLE_SECTION,
      { id: "r6-verdict", type: "verdict", label: "Final Verdict", state: "required", maxCount: 1 },
    ],
  } as unknown as Template;
  const templates = [storyTemplate, reviewTemplate];

  it("stampSnapshotForCreate stamps the template's required sections", () => {
    const stamped = stampSnapshotForCreate(
      envelope([titleBlock("T")], "story"),
      templates
    );
    expect(snapshotFromContent(stamped)).toEqual([
      { type: "title", label: "Article Title" },
      { type: "hero", label: "Hero Image" },
      { type: "body", label: "Main Content" },
    ]);
    // Non-block content is untouched.
    expect(stampSnapshotForCreate("plain", templates)).toBe("plain");
  });

  it("mergeSnapshotForSave carries the stored snapshot forward", () => {
    const stored = envelope([titleBlock("T")], "story", HERO_REQUIRED);
    const incoming = envelope([titleBlock("T2")], "story");
    expect(snapshotFromContent(mergeSnapshotForSave(incoming, stored, templates))).toEqual(
      HERO_REQUIRED
    );
  });

  it("mergeSnapshotForSave discards a client-sent snapshot", () => {
    const stored = envelope([titleBlock("T")], "story", HERO_REQUIRED);
    const incoming = envelope([titleBlock("T")], "story", []);
    expect(snapshotFromContent(mergeSnapshotForSave(incoming, stored, templates))).toEqual(
      HERO_REQUIRED
    );
    // Legacy stored post: a client-sent snapshot is stripped, not adopted.
    const legacyStored = envelope([titleBlock("T")], "story");
    expect(
      snapshotFromContent(mergeSnapshotForSave(incoming, legacyStored, templates))
    ).toBeNull();
  });

  it("mergeSnapshotForSave re-snapshots only on an explicit template switch", () => {
    const stored = envelope([titleBlock("T")], "story", HERO_REQUIRED);
    // Switch: new templateId AND reset blocks -> new template's rules.
    const switched = envelope([titleBlock("T"), bodyBlock("w")], "review");
    expect(
      snapshotFromContent(mergeSnapshotForSave(switched, stored, templates))
    ).toEqual([
      { type: "title", label: "Article Title" },
      { type: "verdict", label: "Final Verdict" },
    ]);
    // Save-as-template: new templateId, same blocks -> snapshot kept.
    const savedAs = envelope([titleBlock("T")], "review");
    expect(
      snapshotFromContent(mergeSnapshotForSave(savedAs, stored, templates))
    ).toEqual(HERO_REQUIRED);
  });
});

// -------------------------------------------------------------------
// Create paths stamp the snapshot
// -------------------------------------------------------------------

describe("create paths stamp the snapshot (R6)", () => {
  it("prepareTemplatePostContent stamps the template's required sections", async () => {
    const content = await prepareTemplatePostContent("review", "R6 review");
    expect(snapshotFromContent(content)).toEqual([
      { type: "title", label: "Review Title" },
      { type: "hero", label: "Hero Image" },
      { type: "prosCons", label: "Pros & Cons" },
      { type: "body", label: "Review Content" },
      { type: "verdict", label: "Final Verdict" },
    ]);
  });

  it("prepareBlankPostContent stamps an empty snapshot", () => {
    expect(snapshotFromContent(prepareBlankPostContent("R6 blank"))).toEqual([]);
  });

  it("createMobilePostContent stamps the seeded title + body pair", () => {
    expect(snapshotFromContent(createMobilePostContent("R6 default"))).toEqual([
      { type: "title", label: "Article Title" },
      { type: "body", label: "Main Content" },
    ]);
  });
});

// -------------------------------------------------------------------
// The finding itself: template edits don't move publishability
// -------------------------------------------------------------------

describe("template edits don't change existing posts (R6)", () => {
  it("a post created before a template edit keeps its original bar on the phone", async () => {
    const slug = `r6-tpl-${uniq()}`;
    await insertTemplate(slug, [TITLE_SECTION, BODY_SECTION]);

    const prepared = await prepareTemplatePostContent(slug, "R6 A");
    const res = tx((t) =>
      createPostComposite(t, parseCreatePost({ title: "R6 A" }), prepared)
    );
    const post = (res.payload as { post: { id: number; revision: number } }).post;
    createdIds.push(post.id);
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("words") })
      )
    );

    // The template gains a required hero AFTER the post exists.
    await db
      .update(templates)
      .set({ layoutData: sectionsMeta([TITLE_SECTION, HERO_SECTION, BODY_SECTION]) })
      .where(eq(templates.slug, slug));

    const stored = await rowOf(post.id);
    // Snapshot untouched by the template edit...
    expect(snapshotFromContent(stored.content)).toEqual([
      { type: "title", label: "Article Title" },
      { type: "body", label: "Main Content" },
    ]);
    // ...and the phone still publishes it (pre-fix desktop refused).
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    expect(pub.status).toBe(200);
    expect((await rowOf(post.id)).status).toBe("published");
  });

  it("a post created after the edit is held to the new bar on the phone", async () => {
    const slug = `r6-tpl2-${uniq()}`;
    await insertTemplate(slug, [TITLE_SECTION, HERO_SECTION, BODY_SECTION]);

    const prepared = await prepareTemplatePostContent(slug, "R6 B");
    const res = tx((t) =>
      createPostComposite(t, parseCreatePost({ title: "R6 B" }), prepared)
    );
    const post = (res.payload as { post: { id: number; revision: number } }).post;
    createdIds.push(post.id);
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("words") })
      )
    );

    // Hero seeded empty: publish and schedule both refuse, naming it.
    for (const attempt of [
      () =>
        tx((t) =>
          publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
        ),
      () =>
        tx((t) =>
          schedulePostComposite(
            t,
            post.id,
            parseSchedulePost({ expectedRevision: 2, scheduledAt: futureIso() })
          )
        ),
    ]) {
      let thrown: unknown;
      try {
        attempt();
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(MobileApiError);
      expect((thrown as MobileApiError).status).toBe(422);
      expect((thrown as MobileApiError).message).toContain("Hero Image");
    }
    expect((await rowOf(post.id)).status).toBe("draft");

    // Fill the cover from the phone; now it publishes.
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 2, featuredImage: COVER })
      )
    );
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    expect(pub.status).toBe(200);
  });
});

// -------------------------------------------------------------------
// Legacy fallback + job behaviour
// -------------------------------------------------------------------

describe("snapshot-less posts (R6 fallback)", () => {
  it("phone publish falls back to the current template (desktop parity)", async () => {
    const post = await insertPost(
      envelope([titleBlock("T"), bodyBlock("words")], "story")
    );
    let thrown: unknown;
    try {
      tx((t) =>
        publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
      );
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(MobileApiError);
    expect((thrown as MobileApiError).message).toContain("Hero Image");

    await db
      .update(posts)
      .set({
        content: envelope(
          [titleBlock("T"), heroBlock("/x.jpg"), bodyBlock("words")],
          "story"
        ),
      })
      .where(eq(posts.id, post.id));
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    expect(pub.status).toBe(200);
  });

  it("the job enforces the snapshot but keeps title+words for legacy posts", async () => {
    const withSnapshot = await insertPost(
      envelope([titleBlock("T"), heroBlock(""), bodyBlock("words")], "story", HERO_REQUIRED),
      "scheduled"
    );
    await db
      .update(posts)
      .set({ scheduledAt: PAST })
      .where(eq(posts.id, withSnapshot.id));
    const legacy = await insertPost(
      envelope([titleBlock("T"), bodyBlock("words")], "story"),
      "scheduled"
    );
    await db.update(posts).set({ scheduledAt: PAST }).where(eq(posts.id, legacy.id));

    const result = await publishScheduledPosts();
    expect(result.postSlugs).not.toContain(withSnapshot.slug);
    expect(result.postSlugs).toContain(legacy.slug);
    expect((await rowOf(withSnapshot.id)).status).toBe("scheduled");
    expect((await rowOf(legacy.id)).status).toBe("published");

    // Fill the hero; the next tick publishes the snapshot post.
    await db
      .update(posts)
      .set({
        content: envelope(
          [titleBlock("T"), heroBlock("/x.jpg"), bodyBlock("words")],
          "story",
          HERO_REQUIRED
        ),
      })
      .where(eq(posts.id, withSnapshot.id));
    const second = await publishScheduledPosts();
    expect(second.postSlugs).toContain(withSnapshot.slug);
  });

  it("the scheduled-edit guard refuses clearing a snapshot-required cover", async () => {
    const post = await insertPost(
      envelope([titleBlock("T"), heroBlock("/x.jpg"), bodyBlock("words")], "story", HERO_REQUIRED),
      "scheduled"
    );
    let thrown: unknown;
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({ expectedRevision: 1, featuredImage: null })
        )
      );
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(MobileApiError);
    expect((thrown as MobileApiError).status).toBe(422);
    expect((thrown as MobileApiError).message).toContain("Hero Image");
    expect((await rowOf(post.id)).content).toContain("/x.jpg");
  });
});

// -------------------------------------------------------------------
// Snapshot survival: phone saves, save-as-template, version restore
// -------------------------------------------------------------------

describe("snapshot survival (R6)", () => {
  it("phone patches preserve the snapshot", async () => {
    const post = await insertPost(
      envelope([titleBlock("T"), bodyBlock("old")], "story", HERO_REQUIRED)
    );
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("new words") })
      )
    );
    expect(snapshotFromContent((await rowOf(post.id)).content)).toEqual(HERO_REQUIRED);
  });

  it("save-as-template changes templateId but not the snapshot", async () => {
    const post = await insertPost(
      envelope([titleBlock("T"), bodyBlock("words")], "story", HERO_REQUIRED)
    );
    const name = `R6 Saved ${uniq()}`;
    const res = tx((t) =>
      saveAsTemplateComposite(
        t,
        post.id,
        parseSaveAsTemplate({ name, expectedRevision: 1 })
      )
    );
    expect(res.status).toBe(201);
    const payload = res.payload as { template: { id: string } };
    createdTemplateSlugs.push(payload.template.id);
    const after = await rowOf(post.id);
    const env = envelopeFromContent(after.content);
    expect(env?.templateId).toBe(payload.template.id);
    expect(env?.requiredSections).toEqual(HERO_REQUIRED);
  });

  it("version restore carries the restored version's snapshot", async () => {
    const post = await insertPost(
      envelope([titleBlock("T"), bodyBlock("words")], "story", HERO_REQUIRED)
    );
    const olderContent = envelope([titleBlock("T"), bodyBlock("older")], "story", []);
    const [version] = await db
      .insert(postVersions)
      .values({
        postId: post.id,
        title: post.title,
        content: olderContent,
        createdAt: new Date().toISOString(),
      })
      .returning();
    restorePostVersion(post.id, "post_versions", version.id, 1);
    expect(snapshotFromContent((await rowOf(post.id)).content)).toEqual([]);
  });

  it("withRequiredSections leaves non-block content alone", () => {
    expect(withRequiredSections("plain text", HERO_REQUIRED)).toBe("plain text");
    const stamped = withRequiredSections(
      envelope([titleBlock("T")], "story"),
      HERO_REQUIRED
    );
    expect(snapshotFromContent(stamped)).toEqual(HERO_REQUIRED);
  });
});
