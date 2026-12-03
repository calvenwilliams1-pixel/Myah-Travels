import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { db } from "@/lib/db";
import { tags } from "@/drizzle/schema/tags";
import { tagAliases } from "@/drizzle/schema/tag-aliases";
import { posts } from "@/drizzle/schema/posts";
import { postTags } from "@/drizzle/schema/post-tags";
import { eq, inArray, sql } from "drizzle-orm";
import {
  getFeedItems,
  getFeedTemplateFilters,
  templateIdFromContent,
  normalizeFeedLimit,
  normalizeFeedOffset,
  FEED_DEFAULT_LIMIT,
  FEED_MAX_LIMIT,
} from "./index";

const runId = Date.now().toString(36);

function testSlug(base: string): string {
  return `f${runId}-${base}`;
}

async function makeTag(name: string): Promise<number> {
  const slug = testSlug(name.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const [row] = await db.insert(tags).values({ name: `${name}-${runId}`, slug }).returning();
  return row.id;
}

async function makePost(title: string): Promise<number> {
  return makePostWith(title, "story", "published");
}

async function makePostWith(title: string, templateId: string, status: string): Promise<number> {
  const slug = testSlug(title.toLowerCase().replace(/[^a-z0-9]/g, "") + templateId);
  const [row] = await db.insert(posts).values({
    title: `${title}-${runId}`,
    slug,
    content: JSON.stringify({ blocks: [], templateId }),
    status,
    publishedAt: new Date().toISOString(),
  }).returning();
  return row.id;
}

async function linkPostTag(postId: number, tagId: number) {
  await db.insert(postTags).values({ postId, tagId }).onConflictDoNothing();
}

async function createAlias(aliasId: number, canonicalId: number) {
  await db.insert(tagAliases).values({ aliasTagId: aliasId, canonicalTagId: canonicalId });
}

async function makeTagPair(canonicalName: string, aliasName: string): Promise<{ canonical: number; alias: number }> {
  const canonical = await makeTag(canonicalName);
  const alias = await makeTag(aliasName);
  await createAlias(alias, canonical);
  return { canonical, alias };
}

afterEach(async () => {
  const leftoverPosts = await db.select({ id: posts.id }).from(posts).where(sql`${posts.slug} LIKE ${"f" + runId + "-%"}`);
  if (leftoverPosts.length > 0) {
    const postIds = leftoverPosts.map((r) => r.id);
    await db.delete(postTags).where(inArray(postTags.postId, postIds));
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
  const leftoverTags = await db.select({ id: tags.id }).from(tags).where(sql`${tags.slug} LIKE ${"f" + runId + "-%"}`);
  if (leftoverTags.length > 0) {
    const tagIds = leftoverTags.map((r) => r.id);
    await db.delete(tagAliases).where(inArray(tagAliases.aliasTagId, tagIds));
    await db.delete(tagAliases).where(inArray(tagAliases.canonicalTagId, tagIds));
    await db.delete(postTags).where(inArray(postTags.tagId, tagIds));
    await db.delete(tags).where(inArray(tags.id, tagIds));
  }
});

describe("getFeedItems — tag filtering", () => {
  it("non-alias regression: filter by exact slug finds tagged post", async () => {
    const tagId = await makeTag("plain");
    const tagRow = await db.select().from(tags).where(eq(tags.id, tagId)).limit(1);
    const postId = await makePost("Plain Post");
    await linkPostTag(postId, tagId);

    const items = await getFeedItems("all", "newest", 20, 0, [tagRow[0].slug]);
    expect(items.map((i) => i.id)).toContain(postId);
  });

  it("filter by canonical slug finds post tagged with alias", async () => {
    const { canonical, alias } = await makeTagPair("Disney", "Disneyland");
    const canonicalRow = await db.select().from(tags).where(eq(tags.id, canonical)).limit(1);
    const postId = await makePost("Alias Tagged Post");
    await linkPostTag(postId, alias);

    const items = await getFeedItems("all", "newest", 20, 0, [canonicalRow[0].slug]);
    expect(items.map((i) => i.id)).toContain(postId);
  });

  it("filter by alias slug finds post tagged with canonical", async () => {
    const { canonical, alias } = await makeTagPair("ThemeParks", "ThemeParkAlias");
    const aliasRow = await db.select().from(tags).where(eq(tags.id, alias)).limit(1);
    const postId = await makePost("Canonical Tagged Post");
    await linkPostTag(postId, canonical);

    const items = await getFeedItems("all", "newest", 20, 0, [aliasRow[0].slug]);
    expect(items.map((i) => i.id)).toContain(postId);
  });

  it("two families: AND across, OR within", async () => {
    const { canonical: disneyCanon } = await makeTagPair("Disney2", "Disneyland2");
    const reviewTag = await makeTag("review2");
    const disneyCanonRow = await db.select().from(tags).where(eq(tags.id, disneyCanon)).limit(1);
    const reviewRow = await db.select().from(tags).where(eq(tags.id, reviewTag)).limit(1);

    // Post A: has disney family tag + review tag → should match
    const postA = await makePost("PostA");
    const disneyAliasId = (await db.select().from(tags).where(sql`${tags.name} = ${"Disneyland2-" + runId}`).limit(1))[0].id;
    await linkPostTag(postA, disneyAliasId);
    await linkPostTag(postA, reviewTag);

    // Post B: has disney family tag only → should NOT match
    const postB = await makePost("PostB");
    await linkPostTag(postB, disneyAliasId);

    const items = await getFeedItems("all", "newest", 20, 0, [disneyCanonRow[0].slug, reviewRow[0].slug]);
    const ids = items.map((i) => i.id);
    expect(ids).toContain(postA);
    expect(ids).not.toContain(postB);
  });

  it("unknown slug returns empty result without throwing", async () => {
    const items = await getFeedItems("all", "newest", 20, 0, [`nonexistent-${runId}`]);
    expect(Array.isArray(items)).toBe(true);
    expect(items.length).toBe(0);
  });
});

describe("type overhaul — the template is the type", () => {
  it("templateIdFromContent parses, and survives junk", () => {
    expect(templateIdFromContent('{"blocks":[],"templateId":"story"}')).toBe("story");
    expect(templateIdFromContent('{"blocks":[]}')).toBeNull();
    expect(templateIdFromContent("not json")).toBeNull();
    expect(templateIdFromContent(null)).toBeNull();
  });

  it("filtering by a template slug returns only that template's posts, with its name", async () => {
    const storyPost = await makePostWith("Tmpl Story", "story", "published");
    const guidePost = await makePostWith("Tmpl Guide", "travel-guide", "published");

    const storyItems = await getFeedItems("story", "newest", 50, 0, []);
    const ids = storyItems.map((i) => i.id);
    expect(ids).toContain(storyPost);
    expect(ids).not.toContain(guidePost);
    const mine = storyItems.find((i) => i.id === storyPost);
    expect(mine?.templateId).toBe("story");
    expect(mine?.templateName).toBe("Story");
    expect(mine?.type).toBe("post");
  });

  it("an invalid type value returns empty instead of throwing", async () => {
    const items = await getFeedItems('x"; DROP TABLE posts;--', "newest", 20, 0, []);
    expect(items).toEqual([]);
  });

  it("template filters list only templates with published posts", async () => {
    await makePostWith("Filter Story", "story", "published");
    await makePostWith("Filter Draft", "review", "draft");

    const filters = await getFeedTemplateFilters();
    const story = filters.find((f) => f.id === "story");
    expect(story).toBeDefined();
    expect(story!.count).toBeGreaterThanOrEqual(1);
    // 'review' has only a draft in this run — it must not appear
    // because of that draft (it may legitimately appear from other
    // fixtures only if they published under it, which none do).
    const review = filters.find((f) => f.id === "review");
    expect(review).toBeUndefined();
  });
});


describe("feed pagination clamp (pass4-uploads R7)", () => {
  it("normalizeFeedLimit passes well-formed values through", () => {
    expect(normalizeFeedLimit(1)).toBe(1);
    expect(normalizeFeedLimit(5)).toBe(5);
    expect(normalizeFeedLimit(50)).toBe(50);
    expect(normalizeFeedLimit(FEED_MAX_LIMIT)).toBe(FEED_MAX_LIMIT);
  });

  it("normalizeFeedLimit caps anything above the ceiling", () => {
    expect(normalizeFeedLimit(FEED_MAX_LIMIT + 1)).toBe(FEED_MAX_LIMIT);
    expect(normalizeFeedLimit(999999)).toBe(FEED_MAX_LIMIT);
  });

  it("normalizeFeedLimit falls back on NaN, non-finite and non-positive", () => {
    expect(normalizeFeedLimit(NaN)).toBe(FEED_DEFAULT_LIMIT);
    expect(normalizeFeedLimit(Infinity)).toBe(FEED_DEFAULT_LIMIT);
    expect(normalizeFeedLimit(-Infinity)).toBe(FEED_DEFAULT_LIMIT);
    expect(normalizeFeedLimit(-1)).toBe(FEED_DEFAULT_LIMIT);
    expect(normalizeFeedLimit(0)).toBe(FEED_DEFAULT_LIMIT);
  });

  it("normalizeFeedLimit honours a caller fallback, itself clamped", () => {
    expect(normalizeFeedLimit(NaN, 50)).toBe(50);
    expect(normalizeFeedLimit(-3, 50)).toBe(50);
    expect(normalizeFeedLimit(NaN, 500)).toBe(FEED_MAX_LIMIT);
    expect(normalizeFeedLimit(NaN, NaN)).toBe(FEED_DEFAULT_LIMIT);
  });

  it("normalizeFeedLimit floors fractions with a minimum of 1", () => {
    expect(normalizeFeedLimit(2.9)).toBe(2);
    expect(normalizeFeedLimit(0.5)).toBe(1);
  });

  it("normalizeFeedOffset zeroes NaN, non-finite and negatives", () => {
    expect(normalizeFeedOffset(0)).toBe(0);
    expect(normalizeFeedOffset(7)).toBe(7);
    expect(normalizeFeedOffset(-5)).toBe(0);
    expect(normalizeFeedOffset(NaN)).toBe(0);
    expect(normalizeFeedOffset(Infinity)).toBe(0);
    expect(normalizeFeedOffset(3.7)).toBe(3);
  });
});

describe("getFeedItems — pagination clamp against 105 published posts", () => {
  // Unique template slug isolates these fixtures from every other test.
  const clampTemplate = `clamp${runId}`;

  async function seedClampPosts(count: number): Promise<void> {
    const values = Array.from({ length: count }, (_, i) => ({
      title: `Clamp ${i}-${runId}`,
      slug: testSlug(`clamp${i}`),
      content: JSON.stringify({ blocks: [], templateId: clampTemplate }),
      status: "published",
      publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    }));
    await db.insert(posts).values(values);
  }

  it("caps an oversized limit at the ceiling", async () => {
    await seedClampPosts(105);
    expect((await getFeedItems(clampTemplate, "newest", 999999, 0, [])).length).toBe(FEED_MAX_LIMIT);
    expect((await getFeedItems(clampTemplate, "newest", FEED_MAX_LIMIT, 0, [])).length).toBe(FEED_MAX_LIMIT);
  });

  it("falls back to the default page size for invalid limits", async () => {
    await seedClampPosts(105);
    expect((await getFeedItems(clampTemplate, "newest", -1, 0, [])).length).toBe(FEED_DEFAULT_LIMIT);
    expect((await getFeedItems(clampTemplate, "newest", NaN, 0, [])).length).toBe(FEED_DEFAULT_LIMIT);
    expect((await getFeedItems(clampTemplate, "newest", 0, 0, [])).length).toBe(FEED_DEFAULT_LIMIT);
  });

  it("leaves well-formed limits and the default call unchanged", async () => {
    await seedClampPosts(105);
    expect((await getFeedItems(clampTemplate, "newest", 5, 0, [])).length).toBe(5);
    expect((await getFeedItems(clampTemplate)).length).toBe(FEED_DEFAULT_LIMIT);
  });

  it("normalizes offsets: negative/NaN page like 0, real offsets page", async () => {
    await seedClampPosts(105);
    const first = await getFeedItems(clampTemplate, "newest", 5, 0, []);
    const neg = await getFeedItems(clampTemplate, "newest", 5, -5, []);
    const nan = await getFeedItems(clampTemplate, "newest", 5, NaN, []);
    expect(neg.map((i) => i.id)).toEqual(first.map((i) => i.id));
    expect(nan.map((i) => i.id)).toEqual(first.map((i) => i.id));
    const second = await getFeedItems(clampTemplate, "newest", 5, 5, []);
    expect(second.length).toBe(5);
    expect(second.map((i) => i.id)).not.toEqual(first.map((i) => i.id));
    expect((await getFeedItems(clampTemplate, "newest", 5, 1000, [])).length).toBe(0);
  });

  it("keeps the DTO free of the content column", async () => {
    await seedClampPosts(3);
    const items = await getFeedItems(clampTemplate, "newest", 5, 0, []);
    expect(items.length).toBe(3);
    expect(items[0]).not.toHaveProperty("content");
    expect(items[0].templateId).toBe(clampTemplate);
  });
});
