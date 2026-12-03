// Scheduled-publish job tests (parity slice B, 2026-12-01).
// publishScheduledPosts existed but had no caller until this
// slice wired it into the per-minute cron endpoint.

import { describe, it, expect, afterAll } from "vitest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, clients, posts } from "@/drizzle/schema";
import { publishScheduledPosts, purgeSoftDeletedRecords, runWeeklyCleanup } from "./index";
import { runScheduledDailyCleanup } from "./daily-cleanup";
import { serializeBodyContent } from "@/lib/editor/body-content";

const createdIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// A post with real words — the job re-validates readiness since
// R4, so an empty fixture would (correctly) be skipped.
function contentWithWords(title: string): string {
  const doc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "words" }] },
    ],
  };
  return JSON.stringify({
    blocks: [
      { id: "t1", type: "title", data: { text: title, level: 1 } },
      {
        id: "b1",
        type: "body",
        data: { tiptapJson: serializeBodyContent(JSON.stringify(doc)) },
      },
    ],
    templateId: "story",
  });
}

async function makeScheduledPost(scheduledAt: string) {
  const slug = `sliceb-job-${uniq()}`;
  const title = `SliceB job ${uniq()}`;
  const [row] = await db
    .insert(posts)
    .values({
      title,
      slug,
      content: contentWithWords(title),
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
    await db
      .delete(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "post"),
          inArray(activityLog.entityId, createdIds)
        )
      );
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

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): a job-published post gets a
// "via scheduled" row; a skipped (not-ready) post gets none.
// ---------------------------------------------------------------------

describe("publish job activity logging (Risky fix #47)", () => {
  it("logs each post the job publishes", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const post = await makeScheduledPost(past);
    await publishScheduledPosts();

    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "post"),
          eq(activityLog.entityId, post.id)
        )
      )
      .orderBy(asc(activityLog.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("publish");
    expect(rows[0].userId).toBeNull();
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({
      via: "scheduled",
      label: post.title,
    });
  });

  it("logs nothing for a due post skipped as not ready", async () => {
    const slug = `sliceb-job-empty-${uniq()}`;
    const [row] = await db
      .insert(posts)
      .values({
        title: `Empty scheduled ${uniq()}`,
        slug,
        content: JSON.stringify({ blocks: [], templateId: "story" }),
        status: "scheduled",
        scheduledAt: new Date(Date.now() - 60_000).toISOString(),
        revision: 1,
      })
      .returning();
    createdIds.push(row.id);

    await publishScheduledPosts();

    const after = await db
      .select()
      .from(posts)
      .where(eq(posts.id, row.id))
      .limit(1);
    expect(after[0].status).toBe("scheduled");
    const rows = await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "post"),
          eq(activityLog.entityId, row.id)
        )
      );
    expect(rows).toHaveLength(0);
  });
});

describe("scheduled daily cleanup (consensus C1)", () => {
  const postIds: number[] = [];
  const clientIds: number[] = [];
  const activityIds: number[] = [];

  afterAll(async () => {
    if (postIds.length > 0) {
      await db.delete(posts).where(inArray(posts.id, postIds));
    }
    if (clientIds.length > 0) {
      await db.delete(clients).where(inArray(clients.id, clientIds));
    }
    if (activityIds.length > 0) {
      await db.delete(activityLog).where(inArray(activityLog.id, activityIds));
    }
  });

  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString();
  };

  async function makePost(deletedDaysAgo: number | null) {
    const slug = `c1-job-${uniq()}`;
    const [row] = await db
      .insert(posts)
      .values({
        title: `C1 job ${uniq()}`,
        slug,
        content: "{}",
        status: "draft",
        deletedAt: deletedDaysAgo === null ? null : daysAgo(deletedDaysAgo),
      })
      .returning();
    postIds.push(row.id);
    return row;
  }

  async function makeActivity(createdDaysAgo: number) {
    const [row] = await db
      .insert(activityLog)
      .values({
        actionType: "c1-test",
        entityType: "post",
        entityId: 0,
        details: `c1 fixture ${uniq()}`,
        createdAt: daysAgo(createdDaysAgo),
      })
      .returning();
    activityIds.push(row.id);
    return row;
  }

  async function makeOldClient() {
    const [row] = await db
      .insert(clients)
      .values({
        fullName: `C1 Inactive ${uniq()}`,
        email: `c1-${uniq()}@example.com`,
        createdAt: daysAgo(365 * 3),
      })
      .returning();
    clientIds.push(row.id);
    return row;
  }

  it("dry-run counts eligible rows and deletes nothing", async () => {
    const oldPost = await makePost(400);
    const oldActivity = await makeActivity(400);

    const result = await runScheduledDailyCleanup({ dryRun: true });
    expect(result.dryRun).toBe(true);
    expect(result.purged.perTable.posts).toBeGreaterThanOrEqual(1);
    expect("count" in result.activity && result.activity.count).toBeGreaterThanOrEqual(1);

    const postAfter = await db.select().from(posts).where(eq(posts.id, oldPost.id));
    expect(postAfter).toHaveLength(1);
    const activityAfter = await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.id, oldActivity.id));
    expect(activityAfter).toHaveLength(1);
  });

  it("purges >365d soft-deletes and trims >365d activity; recent rows survive", async () => {
    const oldPost = await makePost(400);
    const recentPost = await makePost(10);
    const livePost = await makePost(null);
    const oldActivity = await makeActivity(400);
    const recentActivity = await makeActivity(1);

    await runScheduledDailyCleanup();

    const remaining = await db
      .select({ id: posts.id })
      .from(posts)
      .where(inArray(posts.id, [oldPost.id, recentPost.id, livePost.id]));
    expect(remaining.map((r) => r.id).sort()).toEqual(
      [recentPost.id, livePost.id].sort()
    );

    const activityRemaining = await db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(inArray(activityLog.id, [oldActivity.id, recentActivity.id]));
    expect(activityRemaining.map((r) => r.id)).toEqual([recentActivity.id]);
  });

  it("batches: batchLimit 1 still purges every eligible row", async () => {
    const a = await makePost(500);
    const b = await makePost(500);
    const result = await purgeSoftDeletedRecords(365, { batchLimit: 1 });
    expect(result.perTable.posts).toBeGreaterThanOrEqual(2);
    const remaining = await db
      .select({ id: posts.id })
      .from(posts)
      .where(inArray(posts.id, [a.id, b.id]));
    expect(remaining).toHaveLength(0);
  });

  it("never anonymizes: scheduled path + weekly bundle leave inactive clients untouched", async () => {
    const client = await makeOldClient();

    await runScheduledDailyCleanup();
    const weekly = await runWeeklyCleanup();
    expect(weekly.clientsAnonymized).toBe(0);

    const after = await db
      .select()
      .from(clients)
      .where(eq(clients.id, client.id))
      .limit(1);
    expect(after[0].fullName).toBe(client.fullName);
    expect(after[0].email).toBe(client.email);
    expect(after[0].isAnonymized).toBe(false);
  });
});
