// restoreBlocks hardening (bug-hunt pass1-itinerary R4): the undo
// path must enforce everything the add path enforces — body cap,
// singleton + total caps, body-doc sanitization, per-type schemas —
// and unknown-type / locked blocks may only come back when this
// post's own saved versions prove they were really there (genuine
// undo), never as fresh injections.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions, revisions } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  createPostComposite,
  getPostForMobile,
  parseCreatePost,
  parsePatchPost,
  patchPostComposite,
} from "@/lib/mobile-api/posts";
import { serializeBodyContent, deserializeBodyContent } from "@/lib/editor/body-content";
import { isRoundTripStable, type TipTapDoc } from "@/lib/posts/mobile-content";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";
import type { BlockData } from "@/types/blocks";

const postIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function docWithText(text: string): TipTapDoc {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function bodyBlock(id: string, text: string): BlockData {
  return {
    id,
    type: "body",
    data: { tiptapJson: serializeBodyContent(JSON.stringify(docWithText(text))) },
  };
}

/** A body whose doc uses a node the shared schema doesn't know (locked). */
function lockedBodyBlock(id: string, text: string): BlockData {
  const doc = {
    type: "doc",
    content: [
      { type: "futureNode", content: [{ type: "text", text }] },
    ],
  };
  return {
    id,
    type: "body",
    data: { tiptapJson: serializeBodyContent(JSON.stringify(doc)) },
  };
}

function titleBlock(): BlockData {
  return { id: "t1", type: "title", data: { text: "Restore test", level: 1 } };
}

function contentOf(blocks: BlockData[]): string {
  return JSON.stringify({ blocks, templateId: "story" });
}

function blocksOf(content: string): BlockData[] {
  return (JSON.parse(content) as { blocks: BlockData[] }).blocks;
}

function makePost(blocks: BlockData[]) {
  const res = tx((t) =>
    createPostComposite(
      t,
      parseCreatePost({ title: `Restore ${uniq()}` }),
      contentOf(blocks)
    )
  );
  const payload = res.payload as { post: { id: number; revision: number } };
  postIds.push(payload.post.id);
  return payload.post;
}

function patch(postId: number, body: Record<string, unknown>) {
  return tx((t) => patchPostComposite(t, postId, parsePatchPost(body)));
}

function expectApiError(fn: () => unknown, status: number, code: string) {
  try {
    fn();
    throw new Error(`expected ${status} ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(MobileApiError);
    expect((err as MobileApiError).status).toBe(status);
    expect((err as MobileApiError).code).toBe(code);
  }
}

async function currentRevision(postId: number): Promise<number> {
  return (await getPostForMobile(postId)).post.revision;
}

async function currentBlocks(postId: number): Promise<BlockData[]> {
  return blocksOf((await getPostForMobile(postId)).post.content);
}

function snapshotVersion(postId: number, content: string) {
  tx((t) =>
    t
      .insert(postVersions)
      .values({
        postId,
        title: "Restore test",
        content,
        createdAt: new Date().toISOString(),
      })
      .run()
  );
}

function snapshotRevision(postId: number, content: string) {
  tx((t) =>
    t
      .insert(revisions)
      .values({
        contentType: "post",
        contentId: postId,
        revisionData: JSON.stringify({ title: "Restore test", content }),
      })
      .run()
  );
}

afterAll(async () => {
  if (postIds.length > 0) {
    await db.delete(postVersions).where(inArray(postVersions.postId, postIds));
    await db
      .delete(revisions)
      .where(
        inArray(revisions.contentId, postIds)
      );
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
});

describe("patchPostComposite restoreBlocks — legit undo still works", () => {
  it("remove → undo a 2nd body (draft, no saved versions)", async () => {
    const post = makePost([
      titleBlock(),
      bodyBlock("b1", "First body words."),
      bodyBlock("b2", "Second body words."),
    ]);
    const removed = patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["b2"],
    });
    const removedBlocks = (
      removed.payload as { removedBlocks: { block: BlockData; index: number }[] }
    ).removedBlocks;
    expect(removedBlocks).toHaveLength(1);
    expect((await currentBlocks(post.id)).map((b) => b.id)).toEqual(["t1", "b1"]);

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [removedBlocks[0]],
    });
    const after = await currentBlocks(post.id);
    expect(after.map((b) => b.id)).toEqual(["t1", "b1", "b2"]);
    // Same words, stored in sanitized form (schema round-trip).
    const storedDoc = deserializeBodyContent(
      (after[2].data as { tiptapJson: string }).tiptapJson
    );
    expect(isRoundTripStable(storedDoc)).toBe(true);
    expect(JSON.stringify(storedDoc)).toContain("Second body words.");
  });

  it("remove → undo an editable section (quickFacts)", async () => {
    const qf: BlockData = {
      id: "qf1",
      type: "quickFacts",
      data: { facts: [{ label: "When", value: "May" }] },
    };
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here."), qf]);
    const removed = patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["qf1"],
    });
    const removedBlocks = (
      removed.payload as { removedBlocks: { block: BlockData; index: number }[] }
    ).removedBlocks;
    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [removedBlocks[0]],
    });
    const after = await currentBlocks(post.id);
    expect(after.map((b) => b.id)).toEqual(["t1", "b1", "qf1"]);
    expect(JSON.stringify(after[2])).toBe(JSON.stringify(qf));
  });

  it("restore a hero into a hero-less post (stored-asset URL)", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    const hero: BlockData = {
      id: "h1",
      type: "hero",
      data: { imageUrl: "/api/uploads/itinerary-photos/a.webp", alt: "", size: "large" },
    };
    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [{ block: hero, index: 1 }],
    });
    const after = await currentBlocks(post.id);
    expect(after.map((b) => b.id)).toEqual(["t1", "h1", "b1"]);
  });

  it("remove → undo an unknown-type block proven by post_versions", async () => {
    const fw = {
      id: "fw1",
      type: "futureWidget",
      data: { payload: "desktop-only" },
    } as unknown as BlockData;
    const blocks = [titleBlock(), bodyBlock("b1", "Body words here."), fw];
    const post = makePost(blocks);
    snapshotVersion(post.id, contentOf(blocks));

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["fw1"],
    });
    expect((await currentBlocks(post.id)).map((b) => b.id)).toEqual(["t1", "b1"]);

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [{ block: fw, index: 2 }],
    });
    const after = await currentBlocks(post.id);
    expect(after.map((b) => b.id)).toEqual(["t1", "b1", "fw1"]);
    // Byte-identical: genuine undo preserves the desktop block as-is.
    expect(JSON.stringify(after[2])).toBe(JSON.stringify(fw));
  });

  it("remove → undo an unknown-type block proven by revisions", async () => {
    const fw = {
      id: "fw1",
      type: "futureWidget",
      data: { payload: "desktop-only" },
    } as unknown as BlockData;
    const blocks = [titleBlock(), bodyBlock("b1", "Body words here."), fw];
    const post = makePost(blocks);
    snapshotRevision(post.id, contentOf(blocks));

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["fw1"],
    });
    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [{ block: fw, index: 2 }],
    });
    const after = await currentBlocks(post.id);
    expect(JSON.stringify(after[2])).toBe(JSON.stringify(fw));
  });

  it("remove → undo a locked (non-round-tripping) body proven by history, verbatim", async () => {
    const locked = lockedBodyBlock("b2", "Locked words stay.");
    const blocks = [titleBlock(), bodyBlock("b1", "Body words here."), locked];
    const post = makePost(blocks);
    snapshotVersion(post.id, contentOf(blocks));

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["b2"],
    });
    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [{ block: locked, index: 2 }],
    });
    const after = await currentBlocks(post.id);
    // Verbatim: the phone must never rewrite a locked doc.
    expect(JSON.stringify(after[2])).toBe(JSON.stringify(locked));
  });

  it("over-cap genuine undo: 13-body post with history restores back to 13", async () => {
    const bodies = Array.from({ length: 13 }, (_, i) =>
      bodyBlock(`b${i + 1}`, `Body ${i + 1} words.`)
    );
    const blocks = [titleBlock(), ...bodies];
    const post = makePost(blocks);
    snapshotVersion(post.id, contentOf(blocks));

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["b13"],
    });
    expect((await currentBlocks(post.id)).filter((b) => b.type === "body")).toHaveLength(12);

    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      restoreBlocks: [{ block: bodies[12], index: 13 }],
    });
    expect((await currentBlocks(post.id)).filter((b) => b.type === "body")).toHaveLength(13);
  });
});

describe("patchPostComposite restoreBlocks — injection is closed", () => {
  it("13th body via restore on a 12-body post → 400, nothing written", async () => {
    const bodies = Array.from({ length: 12 }, (_, i) =>
      bodyBlock(`b${i + 1}`, `Body ${i + 1} words.`)
    );
    const post = makePost([titleBlock(), ...bodies]);
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: bodyBlock("injected", "Injected words."), index: 2 }],
        }),
      400,
      "invalid_block_removal"
    );
    expect((await currentBlocks(post.id)).filter((b) => b.type === "body")).toHaveLength(12);
  });

  it("body restore with an unsanitized (unknown-node) doc → 400", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: lockedBodyBlock("injected", "Nope."), index: 2 }],
        }),
      400,
      "invalid_block_removal"
    );
    expect((await currentBlocks(post.id)).map((b) => b.id)).toEqual(["t1", "b1"]);
  });

  it("body restore stores the sanitized envelope, not the raw client string", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    // Legacy bare-doc string (no envelope) — valid doc, non-canonical storage.
    const legacy: BlockData = {
      id: "b2",
      type: "body",
      data: { tiptapJson: JSON.stringify(docWithText("Legacy words.")) },
    };
    const res = patch(post.id, {
      expectedRevision: post.revision,
      restoreBlocks: [{ block: legacy, index: 2 }],
    });
    const after = await currentBlocks(post.id);
    const restored = after.find((b) => b.id === "b2")!;
    const raw = (restored.data as { tiptapJson: string }).tiptapJson;
    // Stored form is the versioned envelope around a round-trip-stable doc.
    expect(JSON.parse(raw)).toMatchObject({ version: 1 });
    expect(isRoundTripStable(deserializeBodyContent(raw))).toBe(true);
    // Payload echoes the server-stored form so the client adopts it.
    const payload = res.payload as {
      restoredBlocks?: { block: BlockData; index: number }[];
    };
    expect(payload.restoredBlocks).toHaveLength(1);
    expect(JSON.stringify(payload.restoredBlocks![0].block)).toBe(JSON.stringify(restored));
  });

  it("body restore with empty tiptapJson stores a serialized empty doc", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    const empty: BlockData = { id: "b2", type: "body", data: { tiptapJson: "" } };
    patch(post.id, {
      expectedRevision: post.revision,
      restoreBlocks: [{ block: empty, index: 2 }],
    });
    const after = await currentBlocks(post.id);
    const restored = after.find((b) => b.id === "b2")!;
    const raw = (restored.data as { tiptapJson: string }).tiptapJson;
    expect(JSON.parse(raw)).toMatchObject({ version: 1 });
    expect(isRoundTripStable(deserializeBodyContent(raw))).toBe(true);
  });

  it("oversized restored body doc → 400", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    const big = bodyBlock("injected", "x".repeat(BLOCK_LIMITS.blockBytes));
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: big, index: 2 }],
        }),
      400,
      "invalid_block_removal"
    );
  });

  it("never-existed unknown-type block → 400 (no history proof)", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    const fw = {
      id: "fw-new",
      type: "futureWidget",
      data: { payload: "injected" },
    } as unknown as BlockData;
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: fw, index: 2 }],
        }),
      400,
      "invalid_block_removal"
    );
    expect((await currentBlocks(post.id)).map((b) => b.id)).toEqual(["t1", "b1"]);
  });

  it("unknown-type restore with tampered data (id in history, data differs) → 400", async () => {
    const fw = {
      id: "fw1",
      type: "futureWidget",
      data: { payload: "original" },
    } as unknown as BlockData;
    const blocks = [titleBlock(), bodyBlock("b1", "Body words here."), fw];
    const post = makePost(blocks);
    snapshotVersion(post.id, contentOf(blocks));
    patch(post.id, {
      expectedRevision: await currentRevision(post.id),
      removeBlockIds: ["fw1"],
    });
    const tampered = {
      id: "fw1",
      type: "futureWidget",
      data: { payload: "tampered" },
    } as unknown as BlockData;
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision + 1,
          restoreBlocks: [{ block: tampered, index: 2 }],
        }),
      400,
      "invalid_block_removal"
    );
  });

  it("singleton duplication via restore (2nd verdict) → 400", async () => {
    const verdict: BlockData = {
      id: "v1",
      type: "verdict",
      data: { text: "Great", rating: 5 },
    };
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here."), verdict]);
    const second: BlockData = {
      id: "v2",
      type: "verdict",
      data: { text: "Also great", rating: 4 },
    };
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: second, index: 3 }],
        }),
      400,
      "invalid_block_removal"
    );
    expect((await currentBlocks(post.id)).filter((b) => b.type === "verdict")).toHaveLength(1);
  });

  it("total-block cap via restore (61st block) → 400", async () => {
    const quotes: BlockData[] = Array.from({ length: 58 }, (_, i) => ({
      id: `q${i + 1}`,
      type: "quote",
      data: { text: `Quote ${i + 1}`, author: "A" },
    }));
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here."), ...quotes]);
    const extra: BlockData = {
      id: "q59",
      type: "quote",
      data: { text: "One too many", author: "A" },
    };
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: extra, index: 60 }],
        }),
      400,
      "invalid_block_removal"
    );
    expect(await currentBlocks(post.id)).toHaveLength(60);
  });

  it("editable restore is normalized before storage (padded text trimmed)", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    const quote: BlockData = {
      id: "q1",
      type: "quote",
      data: { text: "  padded words  ", author: "  A  " },
    };
    const res = patch(post.id, {
      expectedRevision: post.revision,
      restoreBlocks: [{ block: quote, index: 2 }],
    });
    const after = await currentBlocks(post.id);
    const stored = after.find((b) => b.id === "q1")!;
    expect((stored.data as { text: string }).text).toBe("padded words");
    const payload = res.payload as {
      restoredBlocks?: { block: BlockData; index: number }[];
    };
    expect(
      (payload.restoredBlocks![0].block.data as { text: string }).text
    ).toBe("padded words");
  });

  it("hero restore with an external URL → 400; second hero → 400", async () => {
    const post = makePost([titleBlock(), bodyBlock("b1", "Body words here.")]);
    const external: BlockData = {
      id: "h1",
      type: "hero",
      data: { imageUrl: "https://evil.example/x.jpg", alt: "", size: "large" },
    };
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision,
          restoreBlocks: [{ block: external, index: 1 }],
        }),
      400,
      "invalid_block_removal"
    );

    const withHero = makePost([
      titleBlock(),
      {
        id: "h1",
        type: "hero",
        data: { imageUrl: "/api/uploads/itinerary-photos/a.webp", alt: "", size: "large" },
      },
      bodyBlock("b1", "Body words here."),
    ]);
    const second: BlockData = {
      id: "h2",
      type: "hero",
      data: { imageUrl: "/api/uploads/itinerary-photos/b.webp", alt: "", size: "large" },
    };
    expectApiError(
      () =>
        patch(withHero.id, {
          expectedRevision: withHero.revision,
          restoreBlocks: [{ block: second, index: 1 }],
        }),
      400,
      "invalid_block_removal"
    );
  });

  it("over-cap undo without any saved version → 400 (documented edge)", async () => {
    // A >12-body post only exists from the desktop, which writes
    // revisions on save — history normally proves the undo (test
    // above). Since fix #50 (pass4-seams R7) the phone removal
    // itself snapshots, so the undo is proven by that snapshot;
    // with no saved version at all, the cap still wins.
    const bodies = Array.from({ length: 13 }, (_, i) =>
      bodyBlock(`b${i + 1}`, `Body ${i + 1} words.`)
    );
    const post = makePost([titleBlock(), ...bodies]);
    patch(post.id, {
      expectedRevision: post.revision,
      removeBlockIds: ["b13"],
    });
    // The removal snapshotted the 13-body state (R7): undo works.
    patch(post.id, {
      expectedRevision: post.revision + 1,
      restoreBlocks: [{ block: bodies[12], index: 13 }],
    });
    // Remove again, then clear every saved version: cap wins.
    patch(post.id, {
      expectedRevision: post.revision + 2,
      removeBlockIds: ["b13"],
    });
    await db.delete(postVersions).where(eq(postVersions.postId, post.id));
    await db
      .delete(revisions)
      .where(eq(revisions.contentId, post.id));
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: post.revision + 3,
          restoreBlocks: [{ block: bodies[12], index: 13 }],
        }),
      400,
      "invalid_block_removal"
    );
  });
});
