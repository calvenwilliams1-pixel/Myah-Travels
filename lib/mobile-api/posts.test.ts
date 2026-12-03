// Mobile post builder API tests (migration 0042).
// Runs against the clone's real site.db like the other mobile-api
// suites; fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { and, asc, eq, like } from "drizzle-orm";
import { db, sqlite } from "@/lib/db";
import { activityLog, posts, postVersions, postTags, tags } from "@/drizzle/schema";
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
  parseSchedulePost,
  schedulePostComposite,
  unschedulePostComposite,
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
    await db
      .delete(activityLog)
      .where(
        and(eq(activityLog.entityType, "post"), eq(activityLog.entityId, id))
      );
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

  it("rich posts edit on the phone with locked sections preserved", async () => {
    const post = makePost();
    // Rewrite content into a rich shape (gallery + second body).
    const richContent = JSON.stringify({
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
        {
          id: "d",
          type: "body",
          data: { tiptapJson: JSON.stringify({ version: 1, content: docWithText("later") }) },
        },
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: richContent }).where(eq(posts.id, post.id));

    const detail = await getPostForMobile(post.id);
    expect(detail.editable).toBe(true);
    expect(detail.guardReason).toBeNull();
    expect(detail.lockedSections).toEqual([
      { id: "b", type: "gallery", label: "Gallery", empty: false, removable: true, editable: true },
      // Multi-body plan: a later body whose doc round-trips is sheet-editable.
      { id: "d", type: "body", label: "Writing section", empty: false, removable: true, editable: true },
    ]);

    // Doc edit lands in the FIRST body; gallery + second body untouched.
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("phone words") })
      )
    );
    const afterDoc = await getPostForMobile(post.id);
    const parsedAfter = parseMobilePostContent(afterDoc.post.content);
    if (parsedAfter.kind !== "blocks") throw new Error("expected blocks");
    const gallery = parsedAfter.blocks.find((b) => b.id === "b");
    expect(gallery).toEqual({
      id: "b",
      type: "gallery",
      data: { images: [{ url: "/api/uploads/x.webp", caption: "" }] },
    });
    const secondBody = parsedAfter.blocks.find((b) => b.id === "d");
    expect(secondBody?.type === "body" && secondBody.data.tiptapJson).toContain(
      "later"
    );
    expect(afterDoc.post.content).toContain("phone words");

    // Title-only patch syncs the title block without touching bodies.
    const beforeTitle = afterDoc.post.content;
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 2, title: "Renamed on phone" })
      )
    );
    expect((res.payload as any).revision).toBe(3);
    const after = await getPostForMobile(post.id);
    expect(after.post.title).toBe("Renamed on phone");
    const parsedFinal = parseMobilePostContent(after.post.content);
    if (parsedFinal.kind !== "blocks") throw new Error("expected blocks");
    const titleBlock = parsedFinal.blocks.find((b) => b.id === "a");
    expect(titleBlock?.type === "title" && titleBlock.data.text).toBe(
      "Renamed on phone"
    );
    const firstBody = parsedFinal.blocks.find((b) => b.id === "c");
    const beforeFirstBody = (
      JSON.parse(beforeTitle) as { blocks: { id: string }[] }
    ).blocks.find((b) => b.id === "c");
    expect(firstBody).toEqual(beforeFirstBody);
  });

  it("refused shapes stay read-only but title edits still land", async () => {
    const post = makePost();
    // No body block — refused shape.
    const noBody = JSON.stringify({
      blocks: [
        { id: "a", type: "title", data: { text: "T", level: 1 } },
        { id: "b", type: "gallery", data: { images: [] } },
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: noBody }).where(eq(posts.id, post.id));

    const detail = await getPostForMobile(post.id);
    expect(detail.editable).toBe(false);
    expect(detail.guardReason).toBe("no_body");

    expect(() =>
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({ expectedRevision: 1, doc: docWithText("nope") })
        )
      )
    ).toThrow(MobileApiError);

    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, title: "Renamed on phone" })
      )
    );
    expect((res.payload as any).revision).toBe(2);
    const after = await getPostForMobile(post.id);
    expect(after.post.content).toBe(noBody);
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

  it("publishes a scheduled post immediately and clears the schedule", async () => {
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
    const res = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    expect((res.payload as any).status).toBe("published");
    const [row] = await db.select().from(posts).where(eq(posts.id, post.id));
    expect(row.status).toBe("published");
    expect(row.scheduledAt).toBeNull();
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
  // Risky fix #50 (pass4-seams R7, phone half): snapshots used to be
  // taken only for PUBLISHED posts, so a post created and edited
  // entirely on the phone while draft/scheduled had an empty
  // version list. Every status now snapshots under the phone's
  // established guards (changed content only, ≤1 per 10 min, last
  // 10 kept) — desktop snapshots every save into revisions.
  async function versionsOf(postId: number) {
    return db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, postId));
  }

  async function backdateSnapshots(postId: number) {
    await db
      .update(postVersions)
      .set({ createdAt: "2020-01-01T00:00:00.000Z" })
      .where(eq(postVersions.postId, postId));
  }

  it("snapshots before content writes on drafts too, throttled", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("first version") })
      )
    );
    // Draft write: the pre-edit (create-time) state is snapshotted.
    let versions = await versionsOf(post.id);
    expect(versions).toHaveLength(1);
    expect(versions[0].content).not.toContain("first version");

    // Immediate second write: throttled, no new snapshot.
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 2, doc: docWithText("second version") })
      )
    );
    versions = await versionsOf(post.id);
    expect(versions).toHaveLength(1);

    // Past the throttle window, the next write snapshots again.
    await backdateSnapshots(post.id);
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, doc: docWithText("third version") })
      )
    );
    versions = await versionsOf(post.id);
    expect(versions).toHaveLength(2);
    expect(
      versions.some((v) => v.content.includes("second version"))
    ).toBe(true);
  });

  it("snapshots before content writes on scheduled posts", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("scheduled words") })
      )
    );
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({
          expectedRevision: 2,
          scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        })
      )
    );
    await backdateSnapshots(post.id);
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, doc: docWithText("edited scheduled words") })
      )
    );
    const versions = await versionsOf(post.id);
    expect(versions).toHaveLength(2);
    expect(
      versions.some((v) => v.content.includes("scheduled words"))
    ).toBe(true);
  });

  it("still snapshots published posts, and never on a no-op save", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("first version") })
      )
    );
    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    await backdateSnapshots(post.id);
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 3, doc: docWithText("second version") })
      )
    );
    let versions = await versionsOf(post.id);
    expect(versions).toHaveLength(2);
    expect(
      versions.some((v) => v.content.includes("first version"))
    ).toBe(true);

    // Re-saving identical words writes nothing (no snapshot spam).
    await backdateSnapshots(post.id);
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 4, doc: docWithText("second version") })
      )
    );
    versions = await versionsOf(post.id);
    expect(versions).toHaveLength(2);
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

    // Clearing the featured image empties the hero but keeps the
    // block (phone saves never delete blocks; skip-empty hides it).
    const cleared = buildMobilePostContent(reparsed, {
      title: "New title",
      doc: emptyDoc(),
      featuredImageUrl: null,
    });
    const recleared = parseMobilePostContent(cleared);
    if (recleared.kind !== "blocks") throw new Error("expected blocks");
    expect(recleared.blocks.map((b) => b.type)).toEqual(["title", "hero", "body"]);
    const hero = recleared.blocks.find((b) => b.type === "hero");
    expect(hero?.type === "hero" && hero.data.imageUrl).toBe("");
  });

  it("legacy bare docs stay legacy", () => {
    const legacy = JSON.stringify(docWithText("old post"));
    const parsed = parseMobilePostContent(legacy);
    expect(parsed.kind).toBe("legacy-doc");
  });
});

// ---------------------------------------------------------------------
// Add-section (add-section plan, Slice 1)
// ---------------------------------------------------------------------

describe("patchPostComposite addBlocks", () => {
  const addId = () => `add-${uniq()}`;

  it("adds a section at the end and returns block + hash", async () => {
    const post = makePost();
    const id = addId();
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          addBlocks: [{ id, type: "callout" }],
        })
      )
    );
    const payload = res.payload as {
      revision: number;
      addedBlocks: { block: { id: string; type: string; data: unknown }; hash: string }[];
      lockedSections: { id: string; type: string; empty: boolean }[];
    };
    expect(payload.revision).toBe(2);
    expect(payload.addedBlocks).toHaveLength(1);
    expect(payload.addedBlocks[0].block.id).toBe(id);
    expect(payload.addedBlocks[0].block.type).toBe("callout");
    expect(payload.addedBlocks[0].hash).toMatch(/^[0-9a-f]{8}$/);
    expect(
      payload.lockedSections.some((s) => s.id === id && s.empty)
    ).toBe(true);

    const detail = await getPostForMobile(post.id);
    const blocks = JSON.parse(detail.post.content).blocks;
    expect(blocks.map((b: { id: string }) => b.id)).toContain(id);
    expect(blocks[blocks.length - 1].id).toBe(id);
  });

  it("rejects non-addable types (title/hero/unknown)", () => {
    const post = makePost();
    // body is addable since the multi-body plan (2026-12-01).
    for (const type of ["title", "hero", "mystery"]) {
      try {
        tx((t) =>
          patchPostComposite(
            t,
            post.id,
            parsePatchPost({
              expectedRevision: 1,
              addBlocks: [{ id: addId(), type }],
            })
          )
        );
        expect.unreachable(`should have thrown for ${type}`);
      } catch (err) {
        expect((err as MobileApiError).status).toBe(400);
        expect((err as MobileApiError).code).toBe("invalid_block_add");
      }
    }
  });

  it("enforces singleton caps; grandfathered over-cap posts still add other types + remove", async () => {
    const post = makePost();
    // Seed one quickFacts via add.
    const qf1 = addId();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          addBlocks: [{ id: qf1, type: "quickFacts" }],
        })
      )
    );
    // Second quickFacts via the phone → 400.
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: 2,
            addBlocks: [{ id: addId(), type: "quickFacts" }],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(400);
      expect((err as MobileApiError).message).toMatch(/already has/);
    }
    // Desktop-style over-cap: inject a second quickFacts by SQL.
    const detail = await getPostForMobile(post.id);
    const parsed = JSON.parse(detail.post.content);
    parsed.blocks.push({
      id: "qf-desktop",
      type: "quickFacts",
      data: { facts: [{ label: "X", value: "Y" }] },
    });
    await db
      .update(posts)
      .set({ content: JSON.stringify(parsed) })
      .where(eq(posts.id, post.id));
    const rev = (await getPostForMobile(post.id)).post.revision;
    // Add callout still works on the over-cap post…
    const okRes = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: rev,
          addBlocks: [{ id: addId(), type: "callout" }],
        })
      )
    );
    expect((okRes.payload as { revision: number }).revision).toBe(rev + 1);
    // …and removal still works.
    const rev2 = (await getPostForMobile(post.id)).post.revision;
    const rmRes = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: rev2,
          removeBlockIds: ["qf-desktop"],
        })
      )
    );
    expect((rmRes.payload as { revision: number }).revision).toBe(rev2 + 1);
  });

  it("duplicate id: same type is a no-op success, different type is 422", async () => {
    const post = makePost();
    const id = addId();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          addBlocks: [{ id, type: "quote" }],
        })
      )
    );
    const before = await getPostForMobile(post.id);
    const countBefore = JSON.parse(before.post.content).blocks.length;
    // Retry with a fresh key (lost response): success, no new block.
    const retry = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: before.post.revision,
          addBlocks: [{ id, type: "quote" }],
        })
      )
    );
    const payload = retry.payload as {
      addedBlocks: { block: { id: string } }[];
    };
    expect(payload.addedBlocks[0].block.id).toBe(id);
    const after = await getPostForMobile(post.id);
    expect(JSON.parse(after.post.content).blocks.length).toBe(countBefore);
    // Same id, different type → 422.
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: after.post.revision,
            addBlocks: [{ id, type: "callout" }],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(422);
      expect((err as MobileApiError).code).toBe("duplicate_block_id");
    }
  });

  it("stale revision 409s and writes nothing", async () => {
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
          parsePatchPost({
            expectedRevision: 1,
            addBlocks: [{ id: addId(), type: "callout" }],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(409);
    }
    const detail = await getPostForMobile(post.id);
    expect(detail.lockedSections).toEqual([]);
  });

  it("add is exclusive of blockPatches and removals", () => {
    const post = makePost();
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: 1,
            addBlocks: [{ id: addId(), type: "callout" }],
            blockPatches: [{ id: "x", baseHash: "abc", data: {} }],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(422);
      expect((err as MobileApiError).code).toBe("overlapping_block_ops");
    }
  });

  it("adding to a published post takes no snapshot", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 1, doc: docWithText("Live words.") })
      )
    );
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    const rev = (pub.payload as { revision: number }).revision;
    const versionsBefore = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, post.id));
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: rev,
          addBlocks: [{ id: addId(), type: "verdict" }],
        })
      )
    );
    const versionsAfter = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, post.id));
    expect(versionsAfter.length).toBe(versionsBefore.length);
  });

  it("rejects an afterId inside the title+hero prefix", async () => {
    const post = makePost();
    const detail = await getPostForMobile(post.id);
    const blocks = JSON.parse(detail.post.content).blocks;
    const titleId = blocks.find((b: { type: string }) => b.type === "title").id;
    // Give the post a hero so the prefix is [title, hero].
    const withHero = JSON.stringify({
      blocks: [
        blocks[0],
        { id: "hero-x", type: "hero", data: { imageUrl: "", alt: "" } },
        ...blocks.slice(1),
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: withHero }).where(eq(posts.id, post.id));
    const rev = (await getPostForMobile(post.id)).post.revision;
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: rev,
            addBlocks: [{ id: addId(), type: "callout", afterId: titleId }],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(400);
    }
    // afterId = hero (last prefix block) is fine — lands at region top.
    const okRes = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: rev,
          addBlocks: [{ id: addId(), type: "callout", afterId: "hero-x" }],
        })
      )
    );
    expect((okRes.payload as { revision: number }).revision).toBe(rev + 1);
  });
});

// ---------------------------------------------------------------------
// Reorder (add-section plan, Slice 2)
// ---------------------------------------------------------------------

describe("patchPostComposite moveBlock", () => {
  async function richPost() {
    const post = makePost();
    const richContent = JSON.stringify({
      blocks: [
        { id: "t", type: "title", data: { text: "T", level: 1 } },
        { id: "h", type: "hero", data: { imageUrl: "/api/uploads/rich-hero.jpg", alt: "" } },
        { id: "qf", type: "quickFacts", data: { facts: [{ label: "A", value: "B" }] } },
        {
          id: "b1",
          type: "body",
          data: { tiptapJson: JSON.stringify({ version: 1, content: docWithText("body") }) },
        },
        { id: "g", type: "gallery", data: { images: [{ url: "/x.jpg", caption: "" }] } },
        { id: "v", type: "verdict", data: { text: "Great", rating: 4 } },
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: richContent }).where(eq(posts.id, post.id));
    return post;
  }

  it("moves a section and refreshes lockedSections order", async () => {
    const post = await richPost();
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          moveBlock: { id: "v", afterId: "h" },
        })
      )
    );
    const payload = res.payload as {
      revision: number;
      lockedSections: { id: string }[];
    };
    expect(payload.revision).toBe(2);
    expect(payload.lockedSections.map((s) => s.id)).toEqual(["v", "qf", "g"]);
    const detail = await getPostForMobile(post.id);
    expect(JSON.parse(detail.post.content).blocks.map((b: { id: string }) => b.id)).toEqual([
      "t", "h", "v", "qf", "b1", "g",
    ]);
  });

  it("rejects title/hero/first-body subjects and prefix anchors with 400", async () => {
    const post = await richPost();
    for (const moveBlock of [
      { id: "t", afterId: "b1" },
      { id: "h", afterId: "b1" },
      { id: "b1", afterId: "g" },
      { id: "v", afterId: "t" },
    ]) {
      try {
        tx((t) =>
          patchPostComposite(t, post.id, parsePatchPost({ expectedRevision: 1, moveBlock }))
        );
        expect.unreachable(`should have thrown for ${JSON.stringify(moveBlock)}`);
      } catch (err) {
        expect((err as MobileApiError).status).toBe(400);
        expect((err as MobileApiError).code).toBe("invalid_block_move");
      }
    }
  });

  it("move is exclusive of addBlocks and blockPatches", async () => {
    const post = await richPost();
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: 1,
            moveBlock: { id: "v", afterId: "h" },
            addBlocks: [{ id: "x1", type: "callout" }],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(422);
      expect((err as MobileApiError).code).toBe("overlapping_block_ops");
    }
  });

  it("stale revision 409s and writes nothing", async () => {
    const post = await richPost();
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
          parsePatchPost({
            expectedRevision: 1,
            moveBlock: { id: "v", afterId: "h" },
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(409);
    }
    const detail = await getPostForMobile(post.id);
    expect(JSON.parse(detail.post.content).blocks.map((b: { id: string }) => b.id)).toEqual([
      "t", "h", "qf", "b1", "g", "v",
    ]);
  });

  it("sequential moves with adopted revisions never 409 (no self-conflict)", async () => {
    const post = await richPost();
    let rev = 1;
    for (const moveBlock of [
      { id: "v", afterId: "h" },
      { id: "v", afterId: "g" },
      { id: "qf", afterId: "v" },
    ]) {
      const res = tx((t) =>
        patchPostComposite(t, post.id, parsePatchPost({ expectedRevision: rev, moveBlock }))
      );
      rev = (res.payload as { revision: number }).revision;
    }
    const detail = await getPostForMobile(post.id);
    expect(JSON.parse(detail.post.content).blocks.map((b: { id: string }) => b.id)).toEqual([
      "t", "h", "b1", "g", "v", "qf",
    ]);
  });

  it("moving on a published post snapshots the previous version", async () => {
    const post = await richPost();
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    const rev = (pub.payload as { revision: number }).revision;
    const before = await db.select().from(postVersions).where(eq(postVersions.postId, post.id));
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: rev,
          moveBlock: { id: "v", afterId: "h" },
        })
      )
    );
    const after = await db.select().from(postVersions).where(eq(postVersions.postId, post.id));
    expect(after.length).toBe(before.length + 1);
  });
});

// ---------------------------------------------------------------------
// Staged removal on published posts (bug-hunt pass1-r1 R14): the
// phone editor stages a section removal and sends it in the same
// explicit-Save PATCH as the typing (doc) and any sheet edits
// (blockPatches). These pin that one PATCH applies all of it
// atomically — the editor fix depends on it.
// ---------------------------------------------------------------------

describe("patchPostComposite staged removal (R14)", () => {
  async function richPost() {
    const post = makePost();
    const richContent = JSON.stringify({
      blocks: [
        { id: "t", type: "title", data: { text: "T", level: 1 } },
        { id: "h", type: "hero", data: { imageUrl: "/api/uploads/rich-hero.jpg", alt: "" } },
        { id: "qf", type: "quickFacts", data: { facts: [{ label: "A", value: "B" }] } },
        {
          id: "b1",
          type: "body",
          data: { tiptapJson: JSON.stringify({ version: 1, content: docWithText("Old words") }) },
        },
        { id: "v", type: "verdict", data: { text: "Great", rating: 4 } },
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: richContent }).where(eq(posts.id, post.id));
    return post;
  }

  function bodyTextOf(content: string): string {
    const blocks = JSON.parse(content).blocks as { type: string; data: { tiptapJson?: string } }[];
    return blocks.find((b) => b.type === "body")?.data.tiptapJson ?? "";
  }

  it("one PATCH carries doc + blockPatches + removeBlockIds atomically", async () => {
    const post = await richPost();
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    const rev = (pub.payload as { revision: number }).revision;
    const { hashBlockData } = await import("@/lib/blocks/block-hash");
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: rev,
          doc: docWithText("New words from the explicit save"),
          blockPatches: [
            {
              id: "v",
              baseHash: hashBlockData({ text: "Great", rating: 4 }),
              data: { text: "Great", rating: 5 },
            },
          ],
          removeBlockIds: ["qf"],
        })
      )
    );
    const payload = res.payload as {
      revision: number;
      removedBlocks: { block: { id: string }; index: number }[];
    };
    // Exactly one revision bump for the whole staged save.
    expect(payload.revision).toBe(rev + 1);
    expect(payload.removedBlocks).toHaveLength(1);
    expect(payload.removedBlocks[0].block.id).toBe("qf");
    expect(payload.removedBlocks[0].index).toBe(2);

    const detail = await getPostForMobile(post.id);
    const blocks = JSON.parse(detail.post.content).blocks as {
      id: string;
      data: { rating?: number };
    }[];
    expect(blocks.map((b) => b.id)).toEqual(["t", "h", "b1", "v"]);
    expect(bodyTextOf(detail.post.content)).toContain(
      "New words from the explicit save"
    );
    expect(blocks.find((b) => b.id === "v")?.data.rating).toBe(5);
  });

  it("a stale combined PATCH writes nothing (no partial staged save)", async () => {
    const post = await richPost();
    const pub = tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );
    const rev = (pub.payload as { revision: number }).revision;
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: rev - 1,
            doc: docWithText("Should never land"),
            removeBlockIds: ["qf"],
          })
        )
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as MobileApiError).status).toBe(409);
    }
    const detail = await getPostForMobile(post.id);
    const blocks = JSON.parse(detail.post.content).blocks as { id: string }[];
    expect(blocks.map((b) => b.id)).toEqual(["t", "h", "qf", "b1", "v"]);
    expect(bodyTextOf(detail.post.content)).toContain("Old words");
    expect(detail.post.revision).toBe(rev);
  });
});

// ---------------------------------------------------------------------
// Parity slice B (2026-12-01): post meta, deleted list, scheduling.
// ---------------------------------------------------------------------

describe("post meta (excerpt / social links / tags)", () => {
  afterAll(async () => {
    await db.delete(tags).where(like(tags.slug, "sliceb-%"));
  });

  it("round-trips excerpt, links and tags; tags dedupe by slug", async () => {
    const post = makePost();
    const marker = `SliceB ${uniq()}`;
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          excerpt: "A short summary",
          instagramUrl: "https://www.instagram.com/p/ABC123/",
          youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          tagNames: [marker, `#${marker}`, "SliceB Food Tour"],
        })
      )
    );
    expect((res.payload as any).excerpt).toBe("A short summary");
    expect((res.payload as any).tags).toEqual([marker, "SliceB Food Tour"]);

    const detail = await getPostForMobile(post.id);
    expect(detail.post.excerpt).toBe("A short summary");
    expect(detail.post.instagramUrl).toBe("https://www.instagram.com/p/ABC123/");
    expect(detail.post.youtubeUrl).toBe(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    );
    expect(detail.post.tags).toEqual([marker, "SliceB Food Tour"]);
  });

  it("rejects a non-Instagram link and writes nothing", async () => {
    const post = makePost();
    expect(() =>
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: 1,
            instagramUrl: "https://example.com/not-instagram",
          })
        )
      )
    ).toThrow(MobileApiError);
    const detail = await getPostForMobile(post.id);
    expect(detail.post.revision).toBe(1);
    expect(detail.post.instagramUrl).toBeNull();
  });

  it("clears excerpt and links with empty values", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          excerpt: "set",
          instagramUrl: "https://www.instagram.com/p/XYZ/",
        })
      )
    );
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({ expectedRevision: 2, excerpt: "", instagramUrl: null })
      )
    );
    const detail = await getPostForMobile(post.id);
    expect(detail.post.excerpt).toBeNull();
    expect(detail.post.instagramUrl).toBeNull();
  });

  it("meta lands on refused (desktop-layout) posts too", async () => {
    const post = makePost();
    const noBody = JSON.stringify({
      blocks: [
        { id: "a", type: "title", data: { text: "T", level: 1 } },
        { id: "b", type: "gallery", data: { images: [] } },
      ],
      templateId: "story",
    });
    await db.update(posts).set({ content: noBody }).where(eq(posts.id, post.id));
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          excerpt: "Meta on a locked post",
          tagNames: [`SliceB Locked ${uniq()}`],
        })
      )
    );
    expect((res.payload as any).revision).toBe(2);
    const detail = await getPostForMobile(post.id);
    expect(detail.editable).toBe(false);
    expect(detail.post.excerpt).toBe("Meta on a locked post");
    expect(detail.post.tags.length).toBe(1);
    expect(detail.post.content).toBe(noBody);
  });
});

describe("deleted list (parity slice B)", () => {
  it("deleted posts leave the draft tab and appear under deleted; restore brings them back", async () => {
    const marker = `Delmark ${uniq()}`;
    const post = makePost(marker);
    tx((t) =>
      deletePostComposite(t, post.id, parseRevisionInput({ expectedRevision: 1 }))
    );

    const drafts = await listPostsForMobile({ status: "draft", q: marker });
    expect(drafts.items.map((i) => i.id)).not.toContain(post.id);

    const deleted = await listPostsForMobile({ status: "deleted", q: marker });
    expect(deleted.items.map((i) => i.id)).toContain(post.id);
    expect(deleted.items.find((i) => i.id === post.id)?.deletedAt).toBeTruthy();
    expect(deleted.counts.deleted).toBeGreaterThanOrEqual(1);

    tx((t) => restorePostComposite(t, post.id));
    const after = await listPostsForMobile({ status: "deleted", q: marker });
    expect(after.items.map((i) => i.id)).not.toContain(post.id);
    const draftsAfter = await listPostsForMobile({ status: "draft", q: marker });
    expect(draftsAfter.items.map((i) => i.id)).toContain(post.id);
  });
});

describe("scheduling (parity slice B)", () => {
  const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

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

  it("schedules a draft; it stays in the draft tab as scheduled", async () => {
    const post = makeWritablePost();
    const when = futureIso();
    const res = tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({ expectedRevision: post.revision, scheduledAt: when })
      )
    );
    expect((res.payload as any).status).toBe("scheduled");
    expect((res.payload as any).scheduledAt).toBe(when);

    const detail = await getPostForMobile(post.id);
    expect(detail.post.status).toBe("scheduled");
    expect(detail.post.scheduledAt).toBe(when);
    // Excerpt filled at schedule time like Publish does.
    expect(detail.post.excerpt).toBeTruthy();

    const drafts = await listPostsForMobile({ status: "draft" });
    const item = drafts.items.find((i) => i.id === post.id);
    expect(item?.status).toBe("scheduled");
    expect(item?.scheduledAt).toBe(when);
  });

  it("rejects past and invalid times", () => {
    const post = makeWritablePost();
    expect(() =>
      tx((t) =>
        schedulePostComposite(
          t,
          post.id,
          parseSchedulePost({
            expectedRevision: post.revision,
            scheduledAt: "2020-01-01T00:00:00.000Z",
          })
        )
      )
    ).toThrow(MobileApiError);
    expect(() =>
      tx((t) =>
        schedulePostComposite(
          t,
          post.id,
          parseSchedulePost({
            expectedRevision: post.revision,
            scheduledAt: "not-a-time",
          })
        )
      )
    ).toThrow(MobileApiError);
  });

  it("refuses to schedule a published or empty post", async () => {
    const published = makeWritablePost();
    tx((t) =>
      publishPostComposite(
        t,
        published.id,
        parseRevisionInput({ expectedRevision: published.revision })
      )
    );
    expect(() =>
      tx((t) =>
        schedulePostComposite(
          t,
          published.id,
          parseSchedulePost({
            expectedRevision: published.revision + 1,
            scheduledAt: futureIso(),
          })
        )
      )
    ).toThrow(MobileApiError);

    const empty = makePost();
    expect(() =>
      tx((t) =>
        schedulePostComposite(
          t,
          empty.id,
          parseSchedulePost({ expectedRevision: 1, scheduledAt: futureIso() })
        )
      )
    ).toThrow(MobileApiError);
  });

  it("unschedule returns to draft; re-schedule works", async () => {
    const post = makeWritablePost();
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({
          expectedRevision: post.revision,
          scheduledAt: futureIso(),
        })
      )
    );
    const res = tx((t) =>
      unschedulePostComposite(
        t,
        post.id,
        parseRevisionInput({ expectedRevision: post.revision + 1 })
      )
    );
    expect((res.payload as any).status).toBe("draft");
    expect((res.payload as any).scheduledAt).toBeNull();

    const again = futureIso();
    const res2 = tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({
          expectedRevision: post.revision + 2,
          scheduledAt: again,
        })
      )
    );
    expect((res2.payload as any).scheduledAt).toBe(again);
  });
});

// ---------------------------------------------------------------------
// Activity logging (Risky fix #47): lifecycle moves write one
// plain-words row each; no-op repeats stay silent.
// ---------------------------------------------------------------------

const postActor = { userId: 2, via: "m" as const };

async function postActivity(postId: number) {
  return db
    .select()
    .from(activityLog)
    .where(
      and(eq(activityLog.entityType, "post"), eq(activityLog.entityId, postId))
    )
    .orderBy(asc(activityLog.id));
}

describe("post lifecycle activity logging (Risky fix #47)", () => {
  it("logs publish/unpublish/schedule/unschedule once each", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          doc: docWithText("Words for the feed test post."),
        })
      )
    );

    tx((t) =>
      publishPostComposite(
        t,
        post.id,
        parseRevisionInput({ expectedRevision: 2 }),
        postActor
      )
    );
    let rows = await postActivity(post.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actionType).toBe("publish");
    expect(JSON.parse(rows[0].details ?? "{}")).toMatchObject({ via: "m" });

    // Publish again: already live, no second row.
    tx((t) =>
      publishPostComposite(
        t,
        post.id,
        parseRevisionInput({ expectedRevision: 3 }),
        postActor
      )
    );
    rows = await postActivity(post.id);
    expect(rows).toHaveLength(1);

    tx((t) =>
      unpublishPostComposite(
        t,
        post.id,
        parseRevisionInput({ expectedRevision: 3 }),
        postActor
      )
    );
    tx((t) =>
      schedulePostComposite(
        t,
        post.id,
        parseSchedulePost({
          expectedRevision: 4,
          scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
        postActor
      )
    );
    tx((t) =>
      unschedulePostComposite(
        t,
        post.id,
        parseRevisionInput({ expectedRevision: 5 }),
        postActor
      )
    );

    rows = await postActivity(post.id);
    expect(rows.map((r) => r.actionType)).toEqual([
      "publish",
      "unpublish",
      "schedule",
      "unschedule",
    ]);
  });

  it("writes nothing without an actor", async () => {
    const post = makePost();
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: 1,
          doc: docWithText("Silent publish words."),
        })
      )
    );
    tx((t) =>
      publishPostComposite(t, post.id, parseRevisionInput({ expectedRevision: 2 }))
    );
    expect(await postActivity(post.id)).toHaveLength(0);
  });
});
