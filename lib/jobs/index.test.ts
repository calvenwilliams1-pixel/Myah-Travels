// Scheduled-publish job tests (parity slice B, 2026-12-01).
// publishScheduledPosts existed but had no caller until this
// slice wired it into the per-minute cron endpoint.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts } from "@/drizzle/schema";
import { publishScheduledPosts } from "./index";

const createdIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function makeScheduledPost(scheduledAt: string) {
  const slug = `sliceb-job-${uniq()}`;
  const [row] = await db
    .insert(posts)
    .values({
      title: `SliceB job ${uniq()}`,
      slug,
      content: JSON.stringify({ blocks: [], templateId: "story" }),
      status: "scheduled",
      scheduledAt,
      revision: 3,
    })
    .returning();
  createdIds.push(row.id);
  return row;
}

afterAll(async () => {
  if (createdIds.length > 0) {
    await db.delete(posts).where(inArray(posts.id, createdIds));
  }
});

describe("publishScheduledPosts", () => {
  it("publishes due posts, bumps revision, returns slugs; future posts wait", async () => {
    const due = await makeScheduledPost("2020-01-01T00:00:00.000Z");
    const future = await makeScheduledPost("2099-01-01T00:00:00.000Z");

    const result = await publishScheduledPosts();
    expect(result.total).toBeGreaterThanOrEqual(1);
    expect(result.postSlugs).toContain(due.slug);
    expect(result.postSlugs).not.toContain(future.slug);

    const [dueAfter] = await db.select().from(posts).where(eq(posts.id, due.id));
    expect(dueAfter.status).toBe("published");
    expect(dueAfter.publishedAt).toBeTruthy();
    expect(dueAfter.revision).toBe(4);

    const [futureAfter] = await db
      .select()
      .from(posts)
      .where(eq(posts.id, future.id));
    expect(futureAfter.status).toBe("scheduled");
    expect(futureAfter.publishedAt).toBeNull();
  });

  it("leaves soft-deleted scheduled posts alone", async () => {
    const deleted = await makeScheduledPost("2020-01-01T00:00:00.000Z");
    await db
      .update(posts)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(posts.id, deleted.id));

    const result = await publishScheduledPosts();
    expect(result.postSlugs).not.toContain(deleted.slug);

    const [after] = await db.select().from(posts).where(eq(posts.id, deleted.id));
    expect(after.status).toBe("scheduled");
  });
});
