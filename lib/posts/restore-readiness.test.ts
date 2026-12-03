// Risky fix #50 (bug-hunt pass4-seams R7, restore half): restoring a
// version onto a SCHEDULED post used to write title + content with
// only a revision check, so an early/empty version could leave the
// post scheduled-but-unpublishable (the publish job now skips it,
// but nothing warned). The restore now validates the version being
// put back against the same readiness bar as scheduling — title +
// words + required sections, against the RESTORED content's own
// requiredSections snapshot (which rides along, fix #49) — and
// refuses with nothing written. Drafts and published posts keep
// the old behaviour. Both surfaces share restorePostVersionTx
// (desktop action via restorePostVersion, /m route directly), so
// these tests cover both.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions, revisions, templates } from "@/drizzle/schema";
import {
  restorePostVersion,
  VersionRestoreError,
} from "@/lib/posts/versions";
import { snapshotFromContent } from "@/lib/blocks/validate";
import type { BlockData } from "@/types/blocks";

const createdIds: number[] = [];
const createdTemplateSlugs: string[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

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
      tiptapJson: JSON.stringify({ version: 1, content: docWithText(text) }),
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
const READY_CONTENT = envelope(
  [titleBlock("Ready"), bodyBlock("real words here")],
  "story",
  []
);
const EMPTY_CONTENT = envelope([titleBlock("Ready"), bodyBlock("")], "story", []);

async function insertPost(
  content: string,
  status = "draft",
  title = `R7 post ${uniq()}`
) {
  const [row] = await db
    .insert(posts)
    .values({
      title,
      slug: `r7-post-${uniq()}`,
      content,
      status,
      scheduledAt: status === "scheduled" ? futureIso() : null,
      revision: 1,
    })
    .returning();
  createdIds.push(row.id);
  return row;
}

async function insertVersion(postId: number, title: string, content: string) {
  const [row] = await db
    .insert(postVersions)
    .values({
      postId,
      title,
      content,
      createdAt: new Date().toISOString(),
    })
    .returning();
  return row;
}

async function rowOf(id: number) {
  const [row] = await db.select().from(posts).where(eq(posts.id, id));
  return row;
}

async function snapshotCounts(postId: number) {
  const pv = await db
    .select()
    .from(postVersions)
    .where(eq(postVersions.postId, postId));
  const rev = await db
    .select()
    .from(revisions)
    .where(eq(revisions.contentId, postId));
  return { pv: pv.length, rev: rev.length };
}

function expectNotReady(fn: () => unknown, messagePart: string) {
  try {
    fn();
    expect.unreachable();
  } catch (err) {
    expect(err).toBeInstanceOf(VersionRestoreError);
    expect((err as VersionRestoreError).code).toBe("not_ready");
    expect((err as VersionRestoreError).message).toContain(messagePart);
  }
}

afterAll(async () => {
  if (createdIds.length > 0) {
    await db.delete(postVersions).where(inArray(postVersions.postId, createdIds));
    await db.delete(revisions).where(inArray(revisions.contentId, createdIds));
    await db.delete(posts).where(inArray(posts.id, createdIds));
  }
  if (createdTemplateSlugs.length > 0) {
    await db
      .delete(templates)
      .where(inArray(templates.slug, createdTemplateSlugs));
  }
});

describe("restore onto a scheduled post (R7)", () => {
  it("refuses an empty version, writing nothing", async () => {
    const post = await insertPost(READY_CONTENT, "scheduled");
    const version = await insertVersion(post.id, post.title, EMPTY_CONTENT);
    const before = await snapshotCounts(post.id);

    expectNotReady(
      () => restorePostVersion(post.id, "post_versions", version.id, 1),
      "needs words before it can publish"
    );

    const after = await rowOf(post.id);
    expect(after.content).toBe(READY_CONTENT);
    expect(after.revision).toBe(1);
    expect(after.status).toBe("scheduled");
    expect(await snapshotCounts(post.id)).toEqual(before);
  });

  it("refuses a version with an empty title", async () => {
    const post = await insertPost(READY_CONTENT, "scheduled");
    const version = await insertVersion(post.id, "  ", READY_CONTENT);

    expectNotReady(
      () => restorePostVersion(post.id, "post_versions", version.id, 1),
      "needs words before it can publish"
    );
    expect((await rowOf(post.id)).revision).toBe(1);
  });

  it("refuses a version missing a snapshot-required section, naming it", async () => {
    const post = await insertPost(READY_CONTENT, "scheduled");
    const heroLess = envelope(
      [titleBlock("Ready"), bodyBlock("words but no hero")],
      "story",
      HERO_REQUIRED
    );
    const version = await insertVersion(post.id, post.title, heroLess);

    expectNotReady(
      () => restorePostVersion(post.id, "post_versions", version.id, 1),
      "Hero Image"
    );
    const after = await rowOf(post.id);
    expect(after.content).toBe(READY_CONTENT);
    expect(after.revision).toBe(1);
  });

  it("validates against the RESTORED snapshot, not the current post's", async () => {
    // Current post requires a hero; the version being restored does
    // not (snapshot []) and has words. The restored snapshot rides
    // along (fix #49), so the restore is ready and must succeed.
    const current = envelope(
      [titleBlock("Ready"), heroBlock("/x.jpg"), bodyBlock("words")],
      "story",
      HERO_REQUIRED
    );
    const post = await insertPost(current, "scheduled");
    const version = await insertVersion(post.id, post.title, READY_CONTENT);

    const result = restorePostVersion(post.id, "post_versions", version.id, 1);
    expect(result.revision).toBe(2);
    const after = await rowOf(post.id);
    expect(after.content).toBe(READY_CONTENT);
    expect(snapshotFromContent(after.content)).toEqual([]);
    expect(after.status).toBe("scheduled");
  });

  it("restores a ready version onto a scheduled post, schedule untouched", async () => {
    const post = await insertPost(READY_CONTENT, "scheduled");
    const other = envelope(
      [titleBlock("Ready"), bodyBlock("different real words")],
      "story",
      []
    );
    const version = await insertVersion(post.id, post.title, other);

    const result = restorePostVersion(post.id, "post_versions", version.id, 1);
    expect(result.revision).toBe(2);
    expect(result.status).toBe("scheduled");
    const after = await rowOf(post.id);
    expect(after.content).toBe(other);
    expect(after.scheduledAt).toBe(post.scheduledAt);
  });

  it("falls back to the current template for snapshot-less versions", async () => {
    // A legacy version with no requiredSections snapshot: the
    // interactive-surface fallback (today's desktop behaviour)
    // resolves its template, which requires a hero.
    const slug = `r7-tpl-${uniq()}`;
    createdTemplateSlugs.push(slug);
    const now = new Date().toISOString();
    await db.insert(templates).values({
      name: "R7 Template",
      slug,
      contentType: "post",
      layoutData: JSON.stringify({
        version: 1,
        name: "R7 Template",
        description: "",
        themeVariant: "minimal",
        sections: [
          { id: "r7-title", type: "title", label: "Article Title", state: "required", maxCount: 1 },
          { id: "r7-hero", type: "hero", label: "Hero Image", state: "required", maxCount: 1 },
          { id: "r7-body", type: "body", label: "Main Content", state: "required", maxCount: 99 },
        ],
      }),
      version: 1,
      isBuiltIn: false,
      createdAt: now,
      updatedAt: now,
    });
    const post = await insertPost(READY_CONTENT, "scheduled");
    const legacy = envelope(
      [titleBlock("Ready"), bodyBlock("legacy words, no hero")],
      slug
    );
    const version = await insertVersion(post.id, post.title, legacy);

    expectNotReady(
      () => restorePostVersion(post.id, "post_versions", version.id, 1),
      "Hero Image"
    );
    expect((await rowOf(post.id)).revision).toBe(1);
  });
});

describe("restore onto draft / published posts is unchanged (R7)", () => {
  it("restores an empty version onto a draft", async () => {
    const post = await insertPost(READY_CONTENT, "draft");
    const version = await insertVersion(post.id, post.title, EMPTY_CONTENT);

    const result = restorePostVersion(post.id, "post_versions", version.id, 1);
    expect(result.revision).toBe(2);
    expect((await rowOf(post.id)).content).toBe(EMPTY_CONTENT);
  });

  it("restores an empty version onto a published post", async () => {
    const post = await insertPost(READY_CONTENT, "published");
    const version = await insertVersion(post.id, post.title, EMPTY_CONTENT);

    const result = restorePostVersion(post.id, "post_versions", version.id, 1);
    expect(result.revision).toBe(2);
    expect((await rowOf(post.id)).content).toBe(EMPTY_CONTENT);
  });
});
