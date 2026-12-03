// Block removal from the phone (2026-11-30). Myah can remove
// locked sections she won't use; everything else must survive
// byte-identical, the title/first body/hero can never be removed,
// and undo restores at the original index.

import { describe, it, expect, afterAll } from "vitest";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions } from "@/drizzle/schema";
import {
  applyPhonePatch,
  assertPreserved,
  classifyForPhone,
  validateBlockRemoval,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import { serializeBodyContent } from "@/lib/editor/body-content";
import { MobileApiError } from "@/lib/mobile-api";
import {
  createPostComposite,
  getPostForMobile,
  parseCreatePost,
  parsePatchPost,
  patchPostComposite,
} from "@/lib/mobile-api/posts";
import { prepareTemplatePostContent } from "@/lib/mobile-api/templates";
import type { BlockData } from "@/types/blocks";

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

function richBlocks(): BlockData[] {
  return [
    { id: "t1", type: "title", data: { text: "Rich", level: 1 } },
    {
      id: "h1",
      type: "hero",
      data: { imageUrl: "/api/uploads/itinerary-photos/a.webp", alt: "", size: "large" },
    },
    {
      id: "qf1",
      type: "quickFacts",
      data: { facts: [{ label: "When", value: "May" }] },
    },
    bodyBlock("b1", "First body"),
    {
      id: "g1",
      type: "gallery",
      data: { images: [{ url: "/x.jpg", caption: "c" }], style: "grid", columns: 2 },
    } as unknown as BlockData,
    bodyBlock("b2", "Second body"),
    { id: "v1", type: "verdict", data: { text: "Great", rating: 5 } },
  ];
}

function richContent(): string {
  return JSON.stringify({ blocks: richBlocks(), templateId: "review" });
}

function blocksOf(content: string): BlockData[] {
  return (JSON.parse(content) as { blocks: BlockData[] }).blocks;
}

describe("validateBlockRemoval", () => {
  const blocks = richBlocks();
  const bodyIndex = 3;

  it("accepts removing a locked section", () => {
    expect(validateBlockRemoval(blocks, bodyIndex, ["qf1"], undefined)).toBeNull();
    expect(validateBlockRemoval(blocks, bodyIndex, ["b2"], undefined)).toBeNull();
  });

  it("rejects title, first body, hero, and unknown ids", () => {
    expect(validateBlockRemoval(blocks, bodyIndex, ["t1"], undefined)).toMatch(/title/);
    expect(validateBlockRemoval(blocks, bodyIndex, ["b1"], undefined)).toMatch(/writing/);
    expect(validateBlockRemoval(blocks, bodyIndex, ["h1"], undefined)).toMatch(/cover/);
    expect(validateBlockRemoval(blocks, bodyIndex, ["nope"], undefined)).toMatch(/isn't in this post/);
  });

  it("rejects bad restores", () => {
    const title = blocks[0];
    expect(
      validateBlockRemoval(blocks, bodyIndex, undefined, [{ block: title, index: 0 }])
    ).toMatch(/title/);
    const dup = blocks[2];
    expect(
      validateBlockRemoval(blocks, bodyIndex, undefined, [{ block: dup, index: 2 }])
    ).toMatch(/already in this post/);
    const hero = blocks[1];
    expect(
      validateBlockRemoval(blocks, bodyIndex, undefined, [
        { block: { ...hero, id: "h2" }, index: 1 },
      ])
    ).toMatch(/cover/);
  });
});

describe("applyPhonePatch removal", () => {
  it("removes one block and preserves the rest byte-identical", () => {
    const applied = applyPhonePatch(richContent(), { removeBlockIds: ["qf1"] });
    expect(applied.removedIds).toEqual(["qf1"]);
    const after = blocksOf(applied.content);
    expect(after.map((b) => b.id)).toEqual(["t1", "h1", "b1", "g1", "b2", "v1"]);
    // Byte-identical survivors (canonical JSON per block).
    const beforeById = new Map(richBlocks().map((b) => [b.id, JSON.stringify(b)]));
    for (const b of after) {
      expect(JSON.stringify(b)).toBe(beforeById.get(b.id));
    }
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds
      )
    ).not.toThrow();
  });

  it("removal combined with a body edit keeps locked blocks intact", () => {
    const applied = applyPhonePatch(richContent(), {
      bodyDoc: docWithText("Edited first body"),
      removeBlockIds: ["g1", "v1"],
    });
    const after = blocksOf(applied.content);
    expect(after.map((b) => b.id)).toEqual(["t1", "h1", "qf1", "b1", "b2"]);
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds
      )
    ).not.toThrow();
  });

  it("undo restores the block at its original index", () => {
    const removed = applyPhonePatch(richContent(), { removeBlockIds: ["g1"] });
    const gallery = richBlocks()[4];
    const restored = applyPhonePatch(removed.content, {
      restoreBlocks: [{ block: gallery, index: 4 }],
    });
    expect(restored.restoredIds).toEqual(["g1"]);
    expect(blocksOf(restored.content).map((b) => b.id)).toEqual([
      "t1",
      "h1",
      "qf1",
      "b1",
      "g1",
      "b2",
      "v1",
    ]);
    expect(() =>
      assertPreserved(
        restored.before,
        restored.after,
        restored.editedIndices,
        restored.insertedIndex,
        restored.removedIds,
        restored.restoredIds
      )
    ).not.toThrow();
  });

  it("assertPreserved catches an unrequested removal", () => {
    const before = richBlocks();
    const after = before.filter((b) => b.id !== "g1");
    expect(() => assertPreserved(before, after, [], null)).toThrow(/length|vanished/);
  });

  it("removing everything extra leaves a plain title+body post", () => {
    const applied = applyPhonePatch(richContent(), {
      removeBlockIds: ["qf1", "g1", "b2", "v1"],
      featuredImageUrl: null,
    });
    const shape = classifyForPhone(applied.content);
    expect(shape.editable).toBe(true);
    expect(shape.lockedBlockIds).toEqual([]);
  });
});

// ---------------------------------------------------------------------
// Composite level: revision/409 + lockedSections refresh
// ---------------------------------------------------------------------

const postIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function makeRichPost() {
  const content = await prepareTemplatePostContent("travel-guide", "Removal test");
  if (!content) throw new Error("travel-guide seed failed");
  const res = tx((t) =>
    createPostComposite(t, parseCreatePost({ title: `Removal ${uniq()}` }), content)
  );
  const payload = res.payload as { post: { id: number; revision: number } };
  postIds.push(payload.post.id);
  return payload.post;
}

afterAll(async () => {
  if (postIds.length > 0) {
    await db
      .delete(postVersions)
      .where(inArray(postVersions.postId, postIds));
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
});

describe("patchPostComposite removal", () => {
  it("removes a section, echoes it for undo, refreshes lockedSections", async () => {
    const post = await makeRichPost();
    const before = await getPostForMobile(post.id);
    const quickFacts = before.lockedSections.find((s) => s.type === "quickFacts");
    expect(quickFacts).toBeTruthy();
    expect(quickFacts!.removable).toBe(true);

    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: before.post.revision,
          removeBlockIds: [quickFacts!.id],
        })
      )
    );
    const payload = res.payload as {
      revision: number;
      lockedSections: { id: string }[];
      removedBlocks: { block: BlockData; index: number }[];
    };
    expect(payload.removedBlocks.length).toBe(1);
    expect(payload.removedBlocks[0].block.id).toBe(quickFacts!.id);
    expect(payload.lockedSections.some((s) => s.id === quickFacts!.id)).toBe(false);

    const after = await getPostForMobile(post.id);
    expect(after.lockedSections.some((s) => s.id === quickFacts!.id)).toBe(false);
  });

  it("rejects removing the title or first body with 400", async () => {
    const post = await makeRichPost();
    const detail = await getPostForMobile(post.id);
    const blocks = blocksOf(detail.post.content);
    const titleId = blocks.find((b) => b.type === "title")!.id;
    const bodyId = blocks.find((b) => b.type === "body")!.id;
    for (const id of [titleId, bodyId]) {
      try {
        tx((t) =>
          patchPostComposite(
            t,
            post.id,
            parsePatchPost({
              expectedRevision: detail.post.revision,
              removeBlockIds: [id],
            })
          )
        );
        throw new Error("expected 400");
      } catch (err) {
        expect(err).toBeInstanceOf(MobileApiError);
        expect((err as MobileApiError).status).toBe(400);
        expect((err as MobileApiError).code).toBe("invalid_block_removal");
      }
    }
  });

  it("concurrent edit wins: stale revision 409s, nothing removed", async () => {
    const post = await makeRichPost();
    const detail = await getPostForMobile(post.id);
    const target = detail.lockedSections[0];
    // Someone else saves first (revision moves).
    tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: detail.post.revision,
          title: "Someone else's title",
        })
      )
    );
    try {
      tx((t) =>
        patchPostComposite(
          t,
          post.id,
          parsePatchPost({
            expectedRevision: detail.post.revision,
            removeBlockIds: [target.id],
          })
        )
      );
      throw new Error("expected 409");
    } catch (err) {
      expect(err).toBeInstanceOf(MobileApiError);
      expect((err as MobileApiError).status).toBe(409);
    }
    const after = await getPostForMobile(post.id);
    expect(after.lockedSections.some((s) => s.id === target.id)).toBe(true);
  });

  it("removing every extra section leaves no locked sections (no quiet row, no nudge)", async () => {
    const post = await makeRichPost();
    let detail = await getPostForMobile(post.id);
    expect(detail.lockedSections.length).toBeGreaterThan(0);
    const res = tx((t) =>
      patchPostComposite(
        t,
        post.id,
        parsePatchPost({
          expectedRevision: detail.post.revision,
          removeBlockIds: detail.lockedSections.map((s) => s.id),
        })
      )
    );
    const payload = res.payload as { lockedSections: unknown[] };
    expect(payload.lockedSections).toEqual([]);
    detail = await getPostForMobile(post.id);
    expect(detail.lockedSections).toEqual([]);
    expect(detail.editable).toBe(true);
  });
});
