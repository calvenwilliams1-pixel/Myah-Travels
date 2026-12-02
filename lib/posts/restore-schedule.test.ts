// Risky fix #14 (bug-hunt pass1-booking R3): the publish job left a
// past scheduledAt on published posts, /m unpublish left it too, and
// restoring a deleted scheduled post after its time had passed
// re-armed the per-minute job — the post went live within a minute
// with no warning. These tests pin the safe behaviour through the
// real composites and the real job function.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, sqlite } from "@/lib/db";
import { posts, postVersions, postTags } from "@/drizzle/schema";
import { publishScheduledPosts } from "@/lib/jobs";
import { restoreDeletedPost } from "@/lib/posts/restore";
import {
  createPostComposite,
  deletePostComposite,
  parseCreatePost,
  parsePatchPost,
  parseRevisionInput,
  parseSchedulePost,
  patchPostComposite,
  publishPostComposite,
  restorePostComposite,
  schedulePostComposite,
  unpublishPostComposite,
} from "@/lib/mobile-api/posts";

const createdIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PAST = "2020-01-01T00:00:00.000Z";
const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function docWithText(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function makePost(title = `R3 post ${uniq()}`) {
  const res = tx((t) => createPostComposite(t, parseCreatePost({ title })));
  const payload = res.payload as {
    post: { id: number; slug: string; revision: number };
  };
  createdIds.push(payload.post.id);
  return payload.post;
}

/** A draft with real words, at revision 2. */
function makeWritablePost() {
  const post = makePost();
  tx((t) =>
    patchPostComposite(
      t,
      post.id,
      parsePatchPost({ expectedRevision: 1, doc: docWithText("words") })
    )
  );
  return { ...post, revision: 2 };
}

async function rowOf(id: number) {
  const [row] = await db.select().from(posts).where(eq(posts.id, id));
  return row;
}

function searchCount(postId: number): number {
  const row = sqlite
    .prepare(
      "SELECT count(*) AS n FROM search_index WHERE content_type = 'post' AND content_id = ?"
    )
    .get(postId) as { n: number };
  return row.n;
}

afterAll(async () => {
  if (createdIds.length > 0) {
    await db.delete(postVersions).where(inArray(postVersions.postId, createdIds));
    await db.delete(postTags).where(inArray(postTags.postId, createdIds));
    await db.delete(posts).where(inArray(posts.id, createdIds));
  }
});

describe("publishScheduledPosts clears scheduledAt (R3)", () => {
  it("publishes a due post once, clears its schedule, indexes it", async () => {
    // A real post with words (the job re-validates readiness since
    // R4 — an empty fixture would now be skipped, by design),
    // parked due at revision 3.
    const post = makeWritablePost();
    const slug = post.slug;
    await db
      .update(posts)
      .set({ status: "scheduled", scheduledAt: PAST, revision: 3 })
      .where(eq(posts.id, post.id));
    const row = await rowOf(post.id);
    expect(searchCount(row.id)).toBe(0);

    const first = await publishScheduledPosts();
    expect(first.postSlugs).toContain(slug);

    const after = await rowOf(row.id);
    expect(after.status).toBe("published");
    expect(after.publishedAt).toBeTruthy();
    expect(after.scheduledAt).toBeNull();
    expect(after.revision).toBe(4);
    // The status flip still fires the FTS trigger.
    expect(searchCount(row.id)).toBe(1);

    // A second tick must not re-publish or bump again.
    const second = await publishScheduledPosts();
    expect(second.postSlugs).not.toContain(slug);
    const again = await rowOf(row.id);
    expect(again.revision).toBe(4);
    expect(again.publishedAt).toBe(after.publishedAt);
  });
});

describe("unpublish clears scheduledAt (R3)", () => {
  it("drops a stale schedule left on a published post", async () => {
    const post = makeWritablePost();
    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    // Simulate pre-fix stale data: a published post still carrying
    // its old schedule time (the job used to leave it behind).
    await db
      .update(posts)
      .set({ scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    const res = tx((t) =>
      unpublishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    expect((res.payload as any).status).toBe("draft");

    const after = await rowOf(post.id);
    expect(after.status).toBe("draft");
    expect(after.scheduledAt).toBeNull();
  });
});

describe("restore of a deleted scheduled post (R3)", () => {
  it("lapsed schedule comes back as a draft and the job leaves it alone", async () => {
    const post = makeWritablePost();
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({ expectedRevision: 2, scheduledAt: futureIso() })
      )
    );
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    // The scheduled time passes while the post sits deleted.
    await db
      .update(posts)
      .set({ scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    tx((t) => restorePostComposite(t, post.id));

    const after = await rowOf(post.id);
    expect(after.deletedAt).toBeNull();
    expect(after.status).toBe("draft");
    expect(after.scheduledAt).toBeNull();

    // The next cron tick must not publish it.
    const result = await publishScheduledPosts();
    expect(result.postSlugs).not.toContain(post.slug);
    const still = await rowOf(post.id);
    expect(still.status).toBe("draft");
    expect(still.publishedAt).toBeNull();
  });

  it("future schedule restores verbatim and stays scheduled", async () => {
    const post = makeWritablePost();
    const when = futureIso();
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({ expectedRevision: 2, scheduledAt: when })
      )
    );
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );

    tx((t) => restorePostComposite(t, post.id));

    const after = await rowOf(post.id);
    expect(after.deletedAt).toBeNull();
    expect(after.status).toBe("scheduled");
    expect(after.scheduledAt).toBe(when);
  });

  it("published and draft posts restore verbatim", async () => {
    const published = makeWritablePost();
    tx((t) =>
      publishPostComposite(
        t,
        published.id,
        parseRevisionInput({ expectedRevision: 2 })
      )
    );
    const liveRow = await rowOf(published.id);
    tx((t) =>
      deletePostComposite(
        t,
        published.id,
        parseRevisionInput({ expectedRevision: 3 })
      )
    );
    tx((t) => restorePostComposite(t, published.id));
    const restoredLive = await rowOf(published.id);
    expect(restoredLive.status).toBe("published");
    expect(restoredLive.publishedAt).toBe(liveRow.publishedAt);
    expect(restoredLive.deletedAt).toBeNull();

    const draft = makePost();
    tx((t) =>
      deletePostComposite(t, draft.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    tx((t) => restorePostComposite(t, draft.id));
    const restoredDraft = await rowOf(draft.id);
    expect(restoredDraft.status).toBe("draft");
    expect(restoredDraft.deletedAt).toBeNull();
  });
});

describe("restoreDeletedPost helper (desktop executor path)", () => {
  // The desktop Deleted-tab action calls the helper with the plain
  // db executor; the /m composite calls it with a tx. Same logic,
  // both pinned here and above.
  it("lapsed schedule via db executor comes back as a draft", async () => {
    const post = makeWritablePost();
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({ expectedRevision: 2, scheduledAt: futureIso() })
      )
    );
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    await db
      .update(posts)
      .set({ scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    const result = restoreDeletedPost(db, post.id);
    expect(result).toEqual({
      outcome: "restored",
      revision: 5,
      scheduleLapsed: true,
    });

    const after = await rowOf(post.id);
    expect(after.status).toBe("draft");
    expect(after.scheduledAt).toBeNull();
    expect(after.deletedAt).toBeNull();
    expect(after.revision).toBe(5);
  });

  it("future schedule via db executor restores verbatim", async () => {
    const post = makeWritablePost();
    const when = futureIso();
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({ expectedRevision: 2, scheduledAt: when })
      )
    );
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );

    const result = restoreDeletedPost(db, post.id);
    expect(result.outcome).toBe("restored");
    if (result.outcome === "restored") {
      expect(result.scheduleLapsed).toBe(false);
    }

    const after = await rowOf(post.id);
    expect(after.status).toBe("scheduled");
    expect(after.scheduledAt).toBe(when);
  });

  it("a scheduled post with no time at all counts as lapsed", async () => {
    const post = makeWritablePost();
    await db
      .update(posts)
      .set({
        status: "scheduled",
        scheduledAt: null,
        deletedAt: new Date().toISOString(),
      })
      .where(eq(posts.id, post.id));

    const result = restoreDeletedPost(db, post.id);
    expect(result.outcome).toBe("restored");
    if (result.outcome === "restored") {
      expect(result.scheduleLapsed).toBe(true);
    }
    const after = await rowOf(post.id);
    expect(after.status).toBe("draft");
    expect(after.scheduledAt).toBeNull();
  });

  it("missing and not-deleted posts are no-ops", async () => {
    expect(restoreDeletedPost(db, 999_999_999)).toEqual({
      outcome: "missing",
    });

    const post = makePost();
    const before = await rowOf(post.id);
    expect(restoreDeletedPost(db, post.id)).toEqual({
      outcome: "not_deleted",
      revision: before.revision,
    });
    const after = await rowOf(post.id);
    expect(after.revision).toBe(before.revision);
    expect(after.updatedAt).toBe(before.updatedAt);
  });
});
