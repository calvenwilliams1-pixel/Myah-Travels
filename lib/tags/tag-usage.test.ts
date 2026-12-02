import { describe, it, expect, afterEach } from "vitest";
import { db } from "@/lib/db";
import { tags } from "@/drizzle/schema/tags";
import { tagAliases } from "@/drizzle/schema/tag-aliases";
import { posts } from "@/drizzle/schema/posts";
import { postTags } from "@/drizzle/schema/post-tags";
import { guides } from "@/drizzle/schema/guides";
import { guideTags } from "@/drizzle/schema/guide-tags";
import { media } from "@/drizzle/schema/media";
import { mediaTags } from "@/drizzle/schema/media-tags";
import { eq, inArray } from "drizzle-orm";
import { createAlias, deleteCanonicalSafe, mergeTagsWithAliases } from "./aliases";
import { renameTag } from "@/lib/content";

// Regression tests for pass1-booking R1+R2 (Risky fix #22):
//  - tag delete must refuse while posts/guides/reviews or photo
//    hashtags still use the tag (no silent untag, no orphan rows);
//  - rename and merge must propagate to media_tags (photo hashtags
//    share the tag vocabulary, stored as bare slugs).

const runId = Date.now().toString(36);

function testSlug(base: string): string {
  return `u${runId}-${base}`;
}

const trackTagIds: number[] = [];
const trackPostIds: number[] = [];
const trackGuideIds: number[] = [];
const trackMediaIds: number[] = [];

async function makeTag(name: string): Promise<{ id: number; slug: string }> {
  const slug = testSlug(name.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const [row] = await db
    .insert(tags)
    .values({ name: `${name}-${runId}`, slug })
    .returning();
  trackTagIds.push(row.id);
  return { id: row.id, slug };
}

async function makePost(): Promise<number> {
  const [row] = await db
    .insert(posts)
    .values({
      title: `Usage probe ${runId}`,
      slug: testSlug(`post${trackPostIds.length}`),
      content: JSON.stringify({ blocks: [], templateId: "story" }),
      status: "published",
      publishedAt: new Date().toISOString(),
    })
    .returning();
  trackPostIds.push(row.id);
  return row.id;
}

async function makeGuide(): Promise<number> {
  const [row] = await db
    .insert(guides)
    .values({
      title: `Usage guide ${runId}`,
      slug: testSlug(`guide${trackGuideIds.length}`),
      content: JSON.stringify({ blocks: [], templateId: "story" }),
      status: "published",
    })
    .returning();
  trackGuideIds.push(row.id);
  return row.id;
}

async function makeMedia(): Promise<number> {
  const [row] = await db
    .insert(media)
    .values({
      filePath: `/uploads/usage-probe-${runId}-${trackMediaIds.length}.jpg`,
      folder: "itinerary-photos",
    })
    .returning();
  trackMediaIds.push(row.id);
  return row.id;
}

async function tagSlugsForMedia(mediaId: number): Promise<string[]> {
  const rows = await db
    .select({ tag: mediaTags.tag })
    .from(mediaTags)
    .where(eq(mediaTags.mediaId, mediaId));
  return rows.map((r) => r.tag).sort();
}

afterEach(async () => {
  if (trackPostIds.length > 0) {
    await db.delete(postTags).where(inArray(postTags.postId, trackPostIds));
    await db.delete(posts).where(inArray(posts.id, trackPostIds));
    trackPostIds.length = 0;
  }
  if (trackGuideIds.length > 0) {
    await db.delete(guideTags).where(inArray(guideTags.guideId, trackGuideIds));
    await db.delete(guides).where(inArray(guides.id, trackGuideIds));
    trackGuideIds.length = 0;
  }
  if (trackMediaIds.length > 0) {
    await db.delete(mediaTags).where(inArray(mediaTags.mediaId, trackMediaIds));
    await db.delete(media).where(inArray(media.id, trackMediaIds));
    trackMediaIds.length = 0;
  }
  if (trackTagIds.length > 0) {
    await db.delete(postTags).where(inArray(postTags.tagId, trackTagIds));
    await db.delete(guideTags).where(inArray(guideTags.tagId, trackTagIds));
    await db.delete(tagAliases).where(inArray(tagAliases.aliasTagId, trackTagIds));
    await db.delete(tagAliases).where(inArray(tagAliases.canonicalTagId, trackTagIds));
    await db.delete(tags).where(inArray(tags.id, trackTagIds));
    trackTagIds.length = 0;
  }
});

describe("tag delete refuses while in use (R1)", () => {
  it("refuses when a post uses the tag; tag and junction row stay", async () => {
    const tag = await makeTag("UsedByPost");
    const postId = await makePost();
    await db.insert(postTags).values({ postId, tagId: tag.id });

    const result = await deleteCanonicalSafe(tag.id);
    expect(result).toHaveProperty("error");
    if ("error" in result) {
      expect(result.error).toContain("1 post");
    }
    const tagRow = await db.select().from(tags).where(eq(tags.id, tag.id)).limit(1);
    expect(tagRow.length).toBe(1);
    const junction = await db
      .select()
      .from(postTags)
      .where(eq(postTags.tagId, tag.id));
    expect(junction.length).toBe(1);
  });

  it("refuses when a guide uses the tag", async () => {
    const tag = await makeTag("UsedByGuide");
    const guideId = await makeGuide();
    await db.insert(guideTags).values({ guideId, tagId: tag.id });

    const result = await deleteCanonicalSafe(tag.id);
    expect(result).toHaveProperty("error");
    if ("error" in result) {
      expect(result.error).toContain("1 guide");
    }
    const tagRow = await db.select().from(tags).where(eq(tags.id, tag.id)).limit(1);
    expect(tagRow.length).toBe(1);
  });

  it("refuses when a photo hashtag uses the tag slug", async () => {
    const tag = await makeTag("UsedByPhoto");
    const mediaId = await makeMedia();
    await db.insert(mediaTags).values({ mediaId, tag: tag.slug });

    const result = await deleteCanonicalSafe(tag.id);
    expect(result).toHaveProperty("error");
    if ("error" in result) {
      expect(result.error).toContain("1 photo");
    }
    const tagRow = await db.select().from(tags).where(eq(tags.id, tag.id)).limit(1);
    expect(tagRow.length).toBe(1);
    expect(await tagSlugsForMedia(mediaId)).toEqual([tag.slug]);
  });

  it("error names every kind of usage at once", async () => {
    const tag = await makeTag("UsedEverywhere");
    const postId = await makePost();
    await db.insert(postTags).values({ postId, tagId: tag.id });
    const mediaId = await makeMedia();
    await db.insert(mediaTags).values({ mediaId, tag: tag.slug });

    const result = await deleteCanonicalSafe(tag.id);
    expect(result).toHaveProperty("error");
    if ("error" in result) {
      expect(result.error).toContain("1 post");
      expect(result.error).toContain("1 photo");
    }
  });

  it("still deletes an unused tag", async () => {
    const tag = await makeTag("Unused");
    const result = await deleteCanonicalSafe(tag.id);
    expect(result).toEqual({ success: true });
    const tagRow = await db.select().from(tags).where(eq(tags.id, tag.id)).limit(1);
    expect(tagRow.length).toBe(0);
  });

  it("alias refusal still wins when aliases point at the tag", async () => {
    const canonical = await makeTag("AliasCanon");
    const alias = await makeTag("AliasChild");
    await createAlias(alias.id, canonical.id);
    const result = await deleteCanonicalSafe(canonical.id);
    expect(result).toHaveProperty("error");
    if ("blockingAliases" in result) {
      expect(result.blockingAliases?.length).toBe(1);
    }
  });
});

describe("rename propagates to photo hashtags (R2)", () => {
  it("rename updates media_tags slugs old -> new", async () => {
    const tag = await makeTag("BeforeRename");
    const mediaId = await makeMedia();
    await db.insert(mediaTags).values({ mediaId, tag: tag.slug });

    const newName = `AfterRename-${runId}`;
    const result = await renameTag(tag.id, newName);
    expect(result).toHaveProperty("success");

    const tagRow = await db.select().from(tags).where(eq(tags.id, tag.id)).limit(1);
    expect(tagRow[0].slug).not.toBe(tag.slug);
    expect(await tagSlugsForMedia(mediaId)).toEqual([tagRow[0].slug]);
  });

  it("rename dedupes when a photo already carries the new slug", async () => {
    const tag = await makeTag("RenameDedupe");
    const mediaId = await makeMedia();
    const newName = `RenameDedupeNew-${runId}`;
    const newSlug = newName.toLowerCase();
    await db.insert(mediaTags).values({ mediaId, tag: tag.slug });
    await db.insert(mediaTags).values({ mediaId, tag: newSlug });

    const result = await renameTag(tag.id, newName);
    expect(result).toHaveProperty("success");
    expect(await tagSlugsForMedia(mediaId)).toEqual([newSlug]);
  });
});

describe("merge propagates to photo hashtags (R2)", () => {
  it("merge repoints media_tags source slug -> target slug", async () => {
    const source = await makeTag("MergeSrc");
    const target = await makeTag("MergeDst");
    const mediaId = await makeMedia();
    await db.insert(mediaTags).values({ mediaId, tag: source.slug });

    const result = await mergeTagsWithAliases(source.id, target.id);
    expect(result).toHaveProperty("success");
    expect(await tagSlugsForMedia(mediaId)).toEqual([target.slug]);
  });

  it("merge dedupes when a photo carries both slugs", async () => {
    const source = await makeTag("MergeBothSrc");
    const target = await makeTag("MergeBothDst");
    const mediaId = await makeMedia();
    await db.insert(mediaTags).values({ mediaId, tag: source.slug });
    await db.insert(mediaTags).values({ mediaId, tag: target.slug });

    const result = await mergeTagsWithAliases(source.id, target.id);
    expect(result).toHaveProperty("success");
    expect(await tagSlugsForMedia(mediaId)).toEqual([target.slug]);
  });

  it("merge into an alias resolves photos to the canonical slug", async () => {
    const root = await makeTag("MergeRoot");
    const alias = await makeTag("MergeAliasTarget");
    await createAlias(alias.id, root.id);
    const source = await makeTag("MergeIntoAliasSrc");
    const mediaId = await makeMedia();
    await db.insert(mediaTags).values({ mediaId, tag: source.slug });

    const result = await mergeTagsWithAliases(source.id, alias.id);
    expect(result).toHaveProperty("success");
    expect(await tagSlugsForMedia(mediaId)).toEqual([root.slug]);
  });
});
