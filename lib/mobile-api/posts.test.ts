// Mobile post builder API tests (migration 0042).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db, sqlite } from "@/lib/db";
import { posts, postVersions, postTags } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  createPostComposite,
  deletePostComposite,
  getPostForMobile,
  listPostsForMobile,
  parseCreatePost,
  parsePatchPost,
  parseRevisionInput,
  patchPostComposite,
  publishPostComposite,
  restorePostComposite,
  unpublishPostComposite,
} from "./posts";
import {
  buildMobilePostContent,
  createMobilePostContent,
  emptyDoc,
  parseMobilePostContent,
} from "@/lib/posts/mobile-content";

const createdIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function makePost(title = `Test post ${uniq()}`) {
  const res = tx((t) => createPostComposite(t, parseCreatePost({ title })));
  const payload = res.payload as { post: { id: number; slug: string; revision: number } };
  createdIds.push(payload.post.id);
  return payload.post;
}

function docWithText(text: string) {
  return {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text }] },
    ],
  };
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
  for (const id of createdIds) {
    await db.delete(postVersions).where(eq(postVersions.postId, id));
    await db.delete(postTags).where(eq(postTags.postId, id));
    await db.delete(posts).where(eq(posts.id, id));
  }
});

describe("createPostComposite", () => {
  it("creates a draft with story content and revision 1", () => {
    const post = makePost();
    expect(post.revision).toBe(1);
    expect(post.slug.length).toBeGreaterThan(0);
  });

  it("suffixes slug collisions, including soft-deleted rows", () => {
    const title = `Collision ${uniq()}`;
    const first = makePost(title);
    const second = makePost(title);
    expect(second.slug).toBe(`${first.slug}-2`);

    // Soft-delete the first; a third with the same title must still
    // skip both slugs (the unique index covers deleted rows).
    tx((t) =>
      deletePostComposite(t, first.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    const third = makePost(title);
    expect(third.slug).toBe(`${first.slug}-3`);
  });
});

describe("patchPostComposite", () => {
  it("bumps revision and stores the doc in the block envelope", async () => {
    const post = makePost();
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          doc: docWithText("Written on the phone."),
        })
      )
    );
    expect((res.payload as any).revision).toBe(2);

    const detail = await getPostForMobile(post.id);
    expect(detail.editable).toBe(true);
    expect(JSON.stringify(detail.doc)).toContain("Written on the phone.");
  });

  it("rejects a stale revision with 409 + current fields", () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("v2") })
      )
    );
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({ expectedRevision: 1, doc: docWithText("stale") })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(MobileApiError);
      const e = err as MobileApiError;
      expect(e.status).toBe(409);
      expect(e.code).toBe("stale_edit");
      expect(e.fields?.currentRevision).toBe("2");
    }
  });

  it("404s on a deleted post", () => {
    const post = makePost();
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    expect(() =>
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({ expectedRevision: 2, doc: docWithText("x") })
        )
      )
    ).toThrow(MobileApiError);
  });

  it("rejects docs with unknown nodes (sanitization)", () => {
    const post = makePost();
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: 1,
            doc: { type: "doc", content: [{ type: "mysteryWidget" }] },
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(422);
    }
  });

  it("refuses doc edits on desktop-layout posts but allows title edits", async () => {
    const post = makePost();
    // Rewrite content into a desktop-layout shape (gallery block).
    const desktopContent = JSON.stringify({
      blocks: [
        { id: "a", type: "title", data: { text: "T", level: 1 } },
        {
          id: "b",
          type: "gallery",
          data: { images: [{ url: "/api/uploads/x.webp", caption: "" }] },
        },
        {
          id: "c",
          type: "body",
          data: { tiptapJson: JSON.stringify({ version: 1, content: docWithText("body") }) },
        },
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: desktopContent }).where(eq(posts.id, post.id));

    const detail = await getPostForMobile(post.id);
    expect(detail.editable).toBe(false);
    expect(detail.guardReason).toBe("desktop-layout");

    expect(() =>
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({ expectedRevision: 1, doc: docWithText("nope") })
        )
      )
    ).toThrow(MobileApiError);

    // Title-only patch still works and leaves content untouched.
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, title: "Renamed on phone" })
      )
    );
    expect((res.payload as any).revision).toBe(2);
    const after = await getPostForMobile(post.id);
    expect(after.post.content).toBe(desktopContent);
    expect(after.post.title).toBe("Renamed on phone");
  });
});

describe("publish / unpublish", () => {
  it("publishes with first-publish date kept across re-publish", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          doc: docWithText("A lovely long walk along the river at dawn."),
        })
      )
    );
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    expect((pub.payload as any).status).toBe("published");

    const row1 = await db.select().from(posts).where(eq(posts.id, post.id)).limit(1);
    expect(row1[0].publishedAt).toBeTruthy();
    expect(row1[0].excerpt).toContain("lovely long walk");

    tx((t) =>
      unpublishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 4 }))
    );
    const row2 = await db.select().from(posts).where(eq(posts.id, post.id)).limit(1);
    expect(row2[0].publishedAt).toBe(row1[0].publishedAt);
  });

  it("refuses to publish an empty post", () => {
    const post = makePost();
    try {
      tx((t) =>
        publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(422);
    }
  });

  it("refuses to publish a scheduled post", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("later") })
      )
    );
    await db
      .update(posts)
      .set({ status: "scheduled", scheduledAt: "2099-01-01T00:00:00.000Z" })
      .where(eq(posts.id, post.id));
    try {
      tx((t) =>
        publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).code).toBe("scheduled");
    }
  });
});

describe("search index (0042 triggers)", () => {
  it("draft not searchable → publish searchable → unpublish removed", () => {
    const post = makePost();
    expect(searchCount(post.id)).toBe(0);

    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("searchable words") })
      )
    );
    expect(searchCount(post.id)).toBe(0);

    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    expect(searchCount(post.id)).toBe(1);

    tx((t) =>
      unpublishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    expect(searchCount(post.id)).toBe(0);
  });

  it("soft-delete removes a published post from the index", () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("gone soon") })
      )
    );
    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    expect(searchCount(post.id)).toBe(1);
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 3 }))
    );
    expect(searchCount(post.id)).toBe(0);
  });
});

describe("post_versions snapshots", () => {
  it("snapshots before content writes to published posts, throttled", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("first version") })
      )
    );
    // Draft write: no snapshot.
    let versions = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, post.id));
    expect(versions).toHaveLength(0);

    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, doc: docWithText("second version") })
      )
    );
    versions = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, post.id));
    expect(versions).toHaveLength(1);
    expect(versions[0].content).toContain("first version");

    // Immediate second write: throttled, no new snapshot.
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 4, doc: docWithText("third version") })
      )
    );
    versions = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, post.id));
    expect(versions).toHaveLength(1);
  });
});

describe("delete / restore", () => {
  it("round-trips", async () => {
    const post = makePost();
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    await expect(getPostForMobile(post.id)).rejects.toThrow(MobileApiError);
    tx((t) => restorePostComposite(t, post.id));
    const detail = await getPostForMobile(post.id);
    expect(detail.post.id).toBe(post.id);
  });
});

describe("list", () => {
  it("returns counts and filters by tab + search", async () => {
    const marker = `Listmark ${uniq()}`;
    const a = makePost(marker);
    makePost(`Other ${uniq()}`);
    const drafts = await listPostsForMobile({ status: "draft", q: marker });
    expect(drafts.items.map((i) => i.id)).toContain(a.id);
    expect(drafts.counts.draft).toBeGreaterThanOrEqual(2);

    const published = await listPostsForMobile({ status: "published", q: marker });
    expect(published.items.map((i) => i.id)).not.toContain(a.id);
  });
});

describe("content shape helpers", () => {
  it("createMobilePostContent parses back as editable blocks", () => {
    const content = createMobilePostContent("Hello");
    const parsed = parseMobilePostContent(content);
    expect(parsed.kind).toBe("blocks");
    if (parsed.kind === "blocks") {
      expect(parsed.blocks.map((b) => b.type)).toEqual(["title", "body"]);
    }
  });

  it("buildMobilePostContent syncs title + hero blocks", () => {
    const parsed = parseMobilePostContent(createMobilePostContent("Old"));
    if (parsed.kind !== "blocks") throw new Error("expected blocks");
    const built = buildMobilePostContent(parsed, {
      title: "New title",
      doc: docWithText("words") as any,
      featuredImageUrl: "/api/uploads/itinerary-photos/abcdefghijklmnop.webp",
    });
    const reparsed = parseMobilePostContent(built);
    if (reparsed.kind !== "blocks") throw new Error("expected blocks");
    expect(reparsed.blocks.map((b) => b.type)).toEqual(["title", "hero", "body"]);
    const titleBlock = reparsed.blocks[0];
    expect(titleBlock.type === "title" && titleBlock.data.text).toBe("New title");

    // Clearing the featured image removes the hero block.
    const cleared = buildMobilePostContent(reparsed, {
      title: "New title",
      doc: emptyDoc(),
      featuredImageUrl: null,
    });
    const recleared = parseMobilePostContent(cleared);
    if (recleared.kind !== "blocks") throw new Error("expected blocks");
    expect(recleared.blocks.map((b) => b.type)).toEqual(["title", "body"]);
  });

  it("legacy bare docs stay legacy", () => {
    const legacy = JSON.stringify(docWithText("old post"));
    const parsed = parseMobilePostContent(legacy);
    expect(parsed.kind).toBe("legacy-doc");
  });
});
