// Risky fix #15 (bug-hunt pass1-booking R4): a scheduled post could
// be emptied after scheduling and the publish job would still flip
// it live. Scheduling validated title + words at schedule time, but
// the /m edit path (patchPostComposite) had no readiness re-check
// and publishScheduledPosts published whatever was due. These tests
// pin both layers: the job re-validates before publishing, and the
// phone edit refuses to empty a scheduled post.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions, postTags } from "@/drizzle/schema";
import { publishScheduledPosts } from "@/lib/jobs";
import { MobileApiError } from "@/lib/mobile-api";
import { createMobilePostContent } from "@/lib/posts/mobile-content";
import {
  createPostComposite,
  parseCreatePost,
  parsePatchPost,
  parseSchedulePost,
  patchPostComposite,
  schedulePostComposite,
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

const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] };

function makePost(title = `R4 post ${uniq()}`) {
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

/** A scheduled post with real words, at revision 3. */
function makeScheduledPost() {
  const post = makeWritablePost();
  tx((t) =>
    schedulePostComposite(
      t,
      post.id,
      parseSchedulePost({ expectedRevision: 2, scheduledAt: futureIso() })
    )
  );
  return { ...post, revision: 3 };
}

async function rowOf(id: number) {
  const [row] = await db.select().from(posts).where(eq(posts.id, id));
  return row;
}

afterAll(async () => {
  if (createdIds.length > 0) {
    await db.delete(postVersions).where(inArray(postVersions.postId, createdIds));
    await db.delete(postTags).where(inArray(postTags.postId, createdIds));
    await db.delete(posts).where(inArray(posts.id, createdIds));
  }
});

describe("publishScheduledPosts re-validates readiness (R4)", () => {
  it("does not publish a due post whose words were removed", async () => {
    const post = makeScheduledPost();
    // Simulate the pre-fix phone edit: words deleted after
    // scheduling, then the scheduled time arrives.
    await db
      .update(posts)
      .set({ content: createMobilePostContent("Emptied"), scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    const result = await publishScheduledPosts();
    expect(result.postSlugs).not.toContain(post.slug);

    const after = await rowOf(post.id);
    expect(after.status).toBe("scheduled");
    expect(after.scheduledAt).toBe(PAST);
    expect(after.publishedAt).toBeNull();
    expect(after.revision).toBe(3);
  });

  it("publishes on a later tick once the words are back", async () => {
    const post = makeScheduledPost();
    await db
      .update(posts)
      .set({ content: createMobilePostContent("Emptied"), scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    const skipped = await publishScheduledPosts();
    expect(skipped.postSlugs).not.toContain(post.slug);

    // Myah puts the words back from the phone.
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, doc: docWithText("words again") })
      )
    );

    const published = await publishScheduledPosts();
    expect(published.postSlugs).toContain(post.slug);

    const after = await rowOf(post.id);
    expect(after.status).toBe("published");
    expect(after.scheduledAt).toBeNull();
    expect(after.publishedAt).toBeTruthy();
  });

  it("does not publish a due post with no title", async () => {
    const post = makeScheduledPost();
    await db
      .update(posts)
      .set({ title: "", scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    const result = await publishScheduledPosts();
    expect(result.postSlugs).not.toContain(post.slug);

    const after = await rowOf(post.id);
    expect(after.status).toBe("scheduled");
    expect(after.publishedAt).toBeNull();
  });

  it("still publishes a valid due post", async () => {
    const post = makeScheduledPost();
    await db
      .update(posts)
      .set({ scheduledAt: PAST })
      .where(eq(posts.id, post.id));

    const result = await publishScheduledPosts();
    expect(result.postSlugs).toContain(post.slug);

    const after = await rowOf(post.id);
    expect(after.status).toBe("published");
    expect(after.scheduledAt).toBeNull();
  });
});

describe("/m edit guard on scheduled posts (R4)", () => {
  it("refuses an edit that empties a scheduled post and writes nothing", async () => {
    const post = makeScheduledPost();
    const before = await rowOf(post.id);

    let thrown: unknown;
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({ expectedRevision: 3, doc: EMPTY_DOC })
        )
      );
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(MobileApiError);
    expect((thrown as MobileApiError).status).toBe(422);
    expect((thrown as MobileApiError).message).toContain("scheduled");

    const after = await rowOf(post.id);
    expect(after.status).toBe("scheduled");
    expect(after.revision).toBe(before.revision);
    expect(after.content).toBe(before.content);
    expect(after.scheduledAt).toBe(before.scheduledAt);
  });

  it("still allows emptying a draft", async () => {
    const post = makeWritablePost();
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 2, doc: EMPTY_DOC })
      )
    );
    expect(res.status).toBe(200);
    const after = await rowOf(post.id);
    expect(after.status).toBe("draft");
    expect(after.revision).toBe(3);
  });

  it("still allows editing the words of a scheduled post", async () => {
    const post = makeScheduledPost();
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, doc: docWithText("new words") })
      )
    );
    expect(res.status).toBe(200);
    const after = await rowOf(post.id);
    expect(after.status).toBe("scheduled");
    expect(after.revision).toBe(4);
  });

  it("still allows a meta-only edit on a scheduled post", async () => {
    const post = makeScheduledPost();
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, excerpt: "A short summary." })
      )
    );
    expect(res.status).toBe(200);
    const after = await rowOf(post.id);
    expect(after.status).toBe("scheduled");
    expect(after.excerpt).toBe("A short summary.");
  });
});
