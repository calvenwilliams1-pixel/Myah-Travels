// Multi-body editing on phone (multi-body plan, 2026-12-01).
//
// Slice 0 (dark): per-body roles + round-trip fidelity gate,
// body whole-data patches (baseHash + sanitize, one writer per
// block), body adds (cap 12 + first-body clamp), preservation
// property test with unknown blocks interleaved.
//
// Composite tests run against the clone DB like the other
// mobile-content suites; every created post is deleted in
// afterAll.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions } from "@/drizzle/schema";
import { MobileApiError } from "@/lib/mobile-api";
import {
  createPostComposite,
  getPostForMobile,
  parseCreatePost,
  parsePatchPost,
  parseRevisionInput,
  patchPostComposite,
  publishPostComposite,
} from "@/lib/mobile-api/posts";
import {
  applyPhonePatch,
  assertPreserved,
  classifyBodyRoles,
  classifyForPhone,
  isRoundTripStable,
  sanitizeDoc,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import {
  deserializeBodyContent,
  serializeBodyContent,
} from "@/lib/editor/body-content";
import {
  prepareBlockAdds,
  prepareBlockPatches,
} from "@/lib/blocks/schemas";
import { hashBlockData } from "@/lib/blocks/block-hash";
import { isBlockDataEmpty } from "@/lib/blocks/registry";
import { MAX_PHONE_BODY_BLOCKS } from "@/lib/blocks/limits";
import type { BlockData } from "@/types/blocks";

// ---------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------

function docWithText(text: string): TipTapDoc {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: text ? [{ type: "text", text }] : [],
      },
    ],
  };
}

function bodyBlock(id: string, text: string): BlockData {
  return {
    id,
    type: "body",
    data: { tiptapJson: serializeBodyContent(JSON.stringify(docWithText(text))) },
  };
}

/** A body whose doc uses a node the shared schema doesn't know. */
function lockedBodyBlock(id: string): BlockData {
  const doc = {
    type: "doc",
    content: [{ type: "table", content: [] }],
  };
  return {
    id,
    type: "body",
    data: { tiptapJson: serializeBodyContent(JSON.stringify(doc)) },
  };
}

function unknownBlock(id: string): BlockData {
  return {
    id,
    type: "futureWidget",
    data: { anything: [1, 2, { nested: true }], label: "keep me" },
  } as unknown as BlockData;
}

function baseBlocks(): BlockData[] {
  return [
    { id: "t1", type: "title", data: { text: "Multi", level: 1 } },
    {
      id: "h1",
      type: "hero",
      data: { imageUrl: "/api/uploads/itinerary-photos/a.webp", alt: "", size: "large" },
    },
    bodyBlock("b1", "First body"),
    bodyBlock("b2", "Second body"),
    lockedBodyBlock("b3"),
    unknownBlock("u1"),
    bodyBlock("b4", "Fourth body"),
  ];
}

function contentOf(blocks: BlockData[]): string {
  return JSON.stringify({ blocks, templateId: "story" });
}

function bodyPatchData(text: string): Record<string, unknown> {
  return {
    tiptapJson: serializeBodyContent(JSON.stringify(docWithText(text))),
  };
}

// ---------------------------------------------------------------------
// Gate + classification (pure)
// ---------------------------------------------------------------------

describe("multi-body gate + classification", () => {
  it("round-trip corpus: known docs pass, foreign nodes/marks fail", () => {
    expect(isRoundTripStable(docWithText("hello"))).toBe(true);
    expect(isRoundTripStable({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true);
    // Table node — not in the shared schema.
    expect(
      isRoundTripStable({ type: "doc", content: [{ type: "table", content: [] }] })
    ).toBe(false);
    // Unknown mark.
    expect(
      isRoundTripStable({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "x", marks: [{ type: "sparkle" }] }],
          },
        ],
      })
    ).toBe(false);
    // Unknown node type nested in a list.
    expect(
      isRoundTripStable({
        type: "doc",
        content: [{ type: "embedThing", attrs: { id: "1" } }],
      })
    ).toBe(false);
    // sanitizeDoc agrees (null = unparseable by the schema).
    expect(sanitizeDoc({ type: "doc", content: [{ type: "table" }] })).toBeNull();
  });

  it("classifyBodyRoles: inline / sheet / locked in document order", () => {
    const roles = classifyBodyRoles(baseBlocks());
    expect(roles).toEqual([
      { id: "b1", role: "inline" },
      { id: "b2", role: "sheet" },
      { id: "b3", role: "locked" },
      { id: "b4", role: "sheet" },
    ]);
  });

  it("classifyForPhone carries bodyRoles; fresh content is one inline body", () => {
    const shape = classifyForPhone(contentOf(baseBlocks()));
    expect(shape.editable).toBe(true);
    expect(shape.bodyRoles.map((r) => r.role)).toEqual([
      "inline",
      "sheet",
      "locked",
      "sheet",
    ]);
    const fresh = classifyForPhone("");
    expect(fresh.bodyRoles).toHaveLength(1);
    expect(fresh.bodyRoles[0].role).toBe("inline");
  });

  it("empty-body shapes: isEmpty true for blank, false for text", () => {
    const empty = (data: Record<string, unknown>) =>
      isBlockDataEmpty({ id: "x", type: "body", data } as unknown as BlockData);
    expect(empty({ tiptapJson: "" })).toBe(true);
    expect(
      empty({
        tiptapJson: serializeBodyContent(
          JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })
        ),
      })
    ).toBe(true);
    expect(
      empty({
        tiptapJson: serializeBodyContent(JSON.stringify(docWithText("   "))),
      })
    ).toBe(true);
    expect(
      empty({
        tiptapJson: serializeBodyContent(JSON.stringify(docWithText("Words"))),
      })
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------
// prepareBlockPatches — body (pure)
// ---------------------------------------------------------------------

describe("prepareBlockPatches body", () => {
  const blocks = baseBlocks();
  const bodyIndex = 2;

  it("happy path: sanitized tiptapJson, hash of merged data", () => {
    const b2 = blocks[3];
    const res = prepareBlockPatches(blocks, bodyIndex, [
      { id: "b2", baseHash: hashBlockData(b2.data), data: bodyPatchData("Edited") },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      const doc = deserializeBodyContent(
        res.patches[0].data.tiptapJson as string
      ) as TipTapDoc;
      expect(JSON.stringify(doc)).toContain("Edited");
      expect(res.patches[0].hash).toBe(hashBlockData(res.patches[0].data));
    }
  });

  it("unknown keys in stored body data survive the merge", () => {
    const withExtra = blocks.map((b) =>
      b.id === "b2"
        ? ({ ...b, data: { ...b.data, desktopMeta: { keep: true } } } as unknown as BlockData)
        : b
    );
    const b2 = withExtra[3];
    const res = prepareBlockPatches(withExtra, bodyIndex, [
      { id: "b2", baseHash: hashBlockData(b2.data), data: bodyPatchData("Edited") },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.patches[0].data.desktopMeta).toEqual({ keep: true });
    }
  });

  it("locked body (stored doc doesn't round-trip) → 422 block_not_editable", () => {
    const b3 = blocks[4];
    const res = prepareBlockPatches(blocks, bodyIndex, [
      { id: "b3", baseHash: hashBlockData(b3.data), data: bodyPatchData("Nope") },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(422);
      expect(res.code).toBe("block_not_editable");
    }
  });

  it("first body patch → 422 first_body_uses_body_doc (one writer per block)", () => {
    const b1 = blocks[2];
    const res = prepareBlockPatches(blocks, bodyIndex, [
      { id: "b1", baseHash: hashBlockData(b1.data), data: bodyPatchData("Nope") },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("first_body_uses_body_doc");
  });

  it("unknown-type patch → 422 block_not_editable", () => {
    const u1 = blocks[5];
    const res = prepareBlockPatches(blocks, bodyIndex, [
      { id: "u1", baseHash: hashBlockData(u1.data), data: { anything: [] } },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("block_not_editable");
  });

  it("patch carrying a foreign-node doc → 422 invalid_block_data", () => {
    const b2 = blocks[3];
    const res = prepareBlockPatches(blocks, bodyIndex, [
      {
        id: "b2",
        baseHash: hashBlockData(b2.data),
        data: {
          tiptapJson: serializeBodyContent(
            JSON.stringify({ type: "doc", content: [{ type: "table" }] })
          ),
        },
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("invalid_block_data");
  });

  it("stale baseHash → 409 stale_block_edit", () => {
    const res = prepareBlockPatches(blocks, bodyIndex, [
      { id: "b2", baseHash: "deadbeef", data: bodyPatchData("Edited") },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.code).toBe("stale_block_edit");
    }
  });
});

// ---------------------------------------------------------------------
// prepareBlockAdds — body cap + clamp (pure)
// ---------------------------------------------------------------------

describe("prepareBlockAdds body", () => {
  it("body add allowed; default block is empty", () => {
    const res = prepareBlockAdds(baseBlocks(), [{ id: "new1", type: "body" }]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.adds[0].block.type).toBe("body");
      expect(isBlockDataEmpty(res.adds[0].block)).toBe(true);
      expect(res.adds[0].afterId).toBeNull();
      expect(res.adds[0].noop).toBe(false);
    }
  });

  it("clamp: anchor at/before first body lands immediately after it", () => {
    const blocks = baseBlocks();
    for (const anchor of ["h1", "t1", "b1"]) {
      const res = prepareBlockAdds(blocks, [
        { id: `new-${anchor}`, type: "body", afterId: anchor },
      ]);
      // t1 is inside the prefix (anchorIdx < prefixEnd) → rejected
      // before the clamp; h1 (== prefixEnd) and b1 clamp to b1.
      if (anchor === "t1") {
        expect(res.ok).toBe(false);
      } else {
        expect(res.ok).toBe(true);
        if (res.ok) expect(res.adds[0].afterId).toBe("b1");
      }
    }
    const afterB2 = prepareBlockAdds(blocks, [
      { id: "new-b2", type: "body", afterId: "b2" },
    ]);
    expect(afterB2.ok).toBe(true);
    if (afterB2.ok) expect(afterB2.adds[0].afterId).toBe("b2");
  });

  it("cap: 12 bodies blocks the 13th add; 11 allows it", () => {
    const many = (n: number): BlockData[] => [
      { id: "t1", type: "title", data: { text: "T", level: 1 } },
      ...Array.from({ length: n }, (_, i) => bodyBlock(`mb${i}`, `B${i}`)),
    ];
    const atCap = prepareBlockAdds(many(MAX_PHONE_BODY_BLOCKS), [
      { id: "over", type: "body" },
    ]);
    expect(atCap.ok).toBe(false);
    const underCap = prepareBlockAdds(many(MAX_PHONE_BODY_BLOCKS - 1), [
      { id: "fits", type: "body" },
    ]);
    expect(underCap.ok).toBe(true);
    // Two adds in one request count against each other.
    const two = prepareBlockAdds(many(MAX_PHONE_BODY_BLOCKS - 1), [
      { id: "one", type: "body" },
      { id: "two", type: "body" },
    ]);
    expect(two.ok).toBe(false);
  });

  it("duplicate id retry is a no-op success", () => {
    const res = prepareBlockAdds(baseBlocks(), [{ id: "b2", type: "body" }]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.adds[0].noop).toBe(true);
  });
});

// ---------------------------------------------------------------------
// Preservation property test (pure): random ops, unknown blocks
// must survive byte-for-byte, invariant holds after every op.
// ---------------------------------------------------------------------

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("preservation property test (multi-body)", () => {
  it("random add/move/remove/patch ops never mutate unknown blocks", () => {
    const rand = mulberry32(20261201);
    let content = contentOf(baseBlocks());
    const unknownBefore = JSON.stringify(
      (JSON.parse(content) as { blocks: BlockData[] }).blocks.find(
        (b) => b.id === "u1"
      )
    );
    let addSeq = 0;

    for (let step = 0; step < 40; step++) {
      const blocks = (JSON.parse(content) as { blocks: BlockData[] }).blocks;
      const bodyIndex = blocks.findIndex((b) => b.type === "body");
      const sheetBodies = blocks.filter(
        (b, i) => b.type === "body" && i !== bodyIndex
      );
      const removable = blocks.filter(
        (b, i) =>
          typeof b.id === "string" &&
          b.type !== "title" &&
          b.type !== "hero" &&
          i !== bodyIndex
      );
      const op = Math.floor(rand() * 4);
      try {
        if (op === 0) {
          // Add a body (through the real prepare path).
          const prep = prepareBlockAdds(blocks, [
            { id: `prop-${addSeq++}`, type: "body" },
          ]);
          if (!prep.ok) continue;
          const applied = applyPhonePatch(content, {
            addBlocks: prep.adds
              .filter((a) => !a.noop)
              .map((a) => ({ block: a.block, afterId: a.afterId })),
          });
          assertPreserved(
            applied.before,
            applied.after,
            applied.editedIndices,
            applied.insertedIndex,
            applied.removedIds,
            applied.restoredIds,
            {
              addedIds: applied.addedIds,
              expectedAdded: applied.expectedAdded,
              addedPlacement: applied.addedPlacement,
              movedId: applied.movedId,
            }
          );
          content = applied.content;
        } else if (op === 1 && sheetBodies.length > 0) {
          // Patch a sheet body (skip locked ones — prepare rejects).
          const target = sheetBodies[Math.floor(rand() * sheetBodies.length)];
          const prep = prepareBlockPatches(blocks, bodyIndex, [
            {
              id: target.id as string,
              baseHash: hashBlockData(target.data),
              data: bodyPatchData(`Step ${step}`),
            },
          ]);
          if (!prep.ok) continue;
          const applied = applyPhonePatch(content, {
            blockPatches: prep.patches.map((p) => ({ id: p.id, data: p.data })),
          });
          assertPreserved(
            applied.before,
            applied.after,
            applied.editedIndices,
            applied.insertedIndex,
            applied.removedIds,
            applied.restoredIds,
            {
              addedIds: applied.addedIds,
              expectedAdded: applied.expectedAdded,
              addedPlacement: applied.addedPlacement,
              movedId: applied.movedId,
            }
          );
          content = applied.content;
        } else if (op === 2 && removable.length > 0) {
          const target = removable[Math.floor(rand() * removable.length)];
          if (target.id === "u1") continue; // keep the witness block
          const applied = applyPhonePatch(content, {
            removeBlockIds: [target.id as string],
          });
          assertPreserved(
            applied.before,
            applied.after,
            applied.editedIndices,
            applied.insertedIndex,
            applied.removedIds,
            applied.restoredIds,
            {
              addedIds: applied.addedIds,
              expectedAdded: applied.expectedAdded,
              addedPlacement: applied.addedPlacement,
              movedId: applied.movedId,
            }
          );
          content = applied.content;
        } else if (op === 3 && sheetBodies.length > 0) {
          // Move a sheet body down one (anchor = next block).
          const target = sheetBodies[Math.floor(rand() * sheetBodies.length)];
          const idx = blocks.findIndex((b) => b.id === target.id);
          const anchor = blocks[idx + 1];
          if (!anchor || typeof anchor.id !== "string") continue;
          const applied = applyPhonePatch(content, {
            moveBlock: { id: target.id as string, afterId: anchor.id },
          });
          assertPreserved(
            applied.before,
            applied.after,
            applied.editedIndices,
            applied.insertedIndex,
            applied.removedIds,
            applied.restoredIds,
            {
              addedIds: applied.addedIds,
              expectedAdded: applied.expectedAdded,
              addedPlacement: applied.addedPlacement,
              movedId: applied.movedId,
            }
          );
          content = applied.content;
        }
      } catch (err) {
        throw new Error(`step ${step} op ${op} failed: ${String(err)}`);
      }
      // First body identity never changes.
      const now = (JSON.parse(content) as { blocks: BlockData[] }).blocks;
      expect(now.find((b) => b.type === "body")?.id).toBe("b1");
    }

    const finalBlocks = (JSON.parse(content) as { blocks: BlockData[] }).blocks;
    const unknownAfter = JSON.stringify(finalBlocks.find((b) => b.id === "u1"));
    expect(unknownAfter).toBe(unknownBefore);
  });

  it("a text section may move past another text section (order-minus-moved)", () => {
    const content = contentOf(baseBlocks());
    // b2 sits above b3; move b2 to after b3.
    const applied = applyPhonePatch(content, {
      moveBlock: { id: "b2", afterId: "b3" },
    });
    expect(() =>
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      )
    ).not.toThrow();
    const ids = applied.after.map((b) => b.id);
    expect(ids.indexOf("b2")).toBe(ids.indexOf("b3") + 1);
    expect(applied.after.find((b) => b.type === "body")?.id).toBe("b1");
  });

  it("moving a text section above the first body is rejected", () => {
    const content = contentOf(baseBlocks());
    // validateBlockMove (inside applyPhonePatch) refuses: a body
    // may never land above the pinned first body.
    expect(() =>
      applyPhonePatch(content, { moveBlock: { id: "b2", afterId: "h1" } })
    ).toThrow();
  });
});

// ---------------------------------------------------------------------
// Composite (DB) tests
// ---------------------------------------------------------------------

const postIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function blocksOf(content: string): BlockData[] {
  return (JSON.parse(content) as { blocks: BlockData[] }).blocks;
}

function makePost(blocks: BlockData[]) {
  const res = tx((t) =>
    createPostComposite(
      t,
      parseCreatePost({ title: `Multi ${uniq()}` }),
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

function versionCount(postId: number): number {
  return db
    .select()
    .from(postVersions)
    .where(eq(postVersions.postId, postId))
    .all().length;
}

afterAll(async () => {
  if (postIds.length > 0) {
    await db.delete(postVersions).where(inArray(postVersions.postId, postIds));
    await db.delete(posts).where(inArray(posts.id, postIds));
  }
});

describe("patchPostComposite multi-body", () => {
  it("detail: body 2 editable, locked body not, first body inline", async () => {
    const post = makePost(baseBlocks());
    const detail = await getPostForMobile(post.id);
    const byId = new Map(detail.lockedSections.map((s) => [s.id, s]));
    expect(byId.get("b2")?.editable).toBe(true);
    expect(byId.get("b3")?.editable).toBe(false);
    expect(byId.get("b4")?.editable).toBe(true);
    expect(byId.has("b1")).toBe(false); // first body is the inline editor
  });

  it("patches body 2: siblings byte-identical, hashes + revision returned", async () => {
    const post = makePost(baseBlocks());
    const before = await getPostForMobile(post.id);
    const beforeBlocks = blocksOf(before.post.content);
    const b2 = beforeBlocks.find((b) => b.id === "b2")!;

    const res = patch(post.id, {
      expectedRevision: before.post.revision,
      blockPatches: [
        { id: "b2", baseHash: hashBlockData(b2.data), data: bodyPatchData("Second, edited") },
      ],
    });
    const payload = res.payload as {
      revision: number;
      blockHashes: Record<string, string>;
    };
    expect(payload.revision).toBe(before.post.revision + 1);
    expect(payload.blockHashes.b2).toBeTruthy();

    const after = await getPostForMobile(post.id);
    const afterBlocks = blocksOf(after.post.content);
    for (const b of beforeBlocks) {
      const now = afterBlocks.find((x) => x.id === b.id)!;
      if (b.id === "b2") {
        expect(JSON.stringify(now.data)).toContain("Second, edited");
        expect(hashBlockData(now.data)).toBe(payload.blockHashes.b2);
      } else {
        expect(JSON.stringify(now)).toBe(JSON.stringify(b));
      }
    }
  });

  it("stale baseHash on body 2 → 409, stored content untouched", async () => {
    const post = makePost(baseBlocks());
    const before = await getPostForMobile(post.id);
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [
            { id: "b2", baseHash: "deadbeef", data: bodyPatchData("Nope") },
          ],
        }),
      409,
      "stale_block_edit"
    );
    const after = await getPostForMobile(post.id);
    expect(after.post.content).toBe(before.post.content);
    expect(after.post.revision).toBe(before.post.revision);
  });

  it("locked body patch → 422; first body patch → 422; unknown → 422", async () => {
    const post = makePost(baseBlocks());
    const before = await getPostForMobile(post.id);
    const blocks = blocksOf(before.post.content);
    const hashOf = (id: string) =>
      hashBlockData(blocks.find((b) => b.id === id)!.data);
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [
            { id: "b3", baseHash: hashOf("b3"), data: bodyPatchData("Nope") },
          ],
        }),
      422,
      "block_not_editable"
    );
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [
            { id: "b1", baseHash: hashOf("b1"), data: bodyPatchData("Nope") },
          ],
        }),
      422,
      "first_body_uses_body_doc"
    );
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [
            { id: "u1", baseHash: hashOf("u1"), data: { anything: [] } },
          ],
        }),
      422,
      "block_not_editable"
    );
    const after = await getPostForMobile(post.id);
    expect(after.post.content).toBe(before.post.content);
  });

  it("adds a body at the end with server default + hash; publish-safe", async () => {
    const post = makePost(baseBlocks());
    const before = await getPostForMobile(post.id);
    const res = patch(post.id, {
      expectedRevision: before.post.revision,
      addBlocks: [{ id: "added-body-1", type: "body" }],
    });
    const payload = res.payload as {
      addedBlocks: { block: BlockData; hash: string }[];
    };
    expect(payload.addedBlocks).toHaveLength(1);
    expect(payload.addedBlocks[0].block.type).toBe("body");
    expect(isBlockDataEmpty(payload.addedBlocks[0].block)).toBe(true);
    expect(payload.addedBlocks[0].hash).toBe(
      hashBlockData(payload.addedBlocks[0].block.data)
    );
    const after = await getPostForMobile(post.id);
    const afterBlocks = blocksOf(after.post.content);
    expect(afterBlocks[afterBlocks.length - 1].id).toBe("added-body-1");
  });

  it("clamped add: afterId=hero lands after first body, never above it", async () => {
    const post = makePost(baseBlocks());
    const before = await getPostForMobile(post.id);
    patch(post.id, {
      expectedRevision: before.post.revision,
      addBlocks: [{ id: "clamped-1", type: "body", afterId: "h1" }],
    });
    const after = await getPostForMobile(post.id);
    const afterBlocks = blocksOf(after.post.content);
    const ids = afterBlocks.map((b) => b.id);
    expect(ids.indexOf("clamped-1")).toBe(ids.indexOf("b1") + 1);
    expect(afterBlocks.find((b) => b.type === "body")?.id).toBe("b1");
  });

  it("published: body patch snapshots; body add does not", async () => {
    const post = makePost(baseBlocks());
    const created = await getPostForMobile(post.id);
    tx((t) =>
      publishPostComposite(
        t,
        post.id,
        parseRevisionInput({ expectedRevision: created.post.revision })
      )
    );
    const published = await getPostForMobile(post.id);
    expect(published.post.status).toBe("published");
    const v0 = versionCount(post.id);

    // Add: no snapshot (empty sections lose nothing).
    const addRes = patch(post.id, {
      expectedRevision: published.post.revision,
      addBlocks: [{ id: "pub-add-1", type: "body" }],
    });
    expect(versionCount(post.id)).toBe(v0);

    // Patch body 2: exactly one snapshot.
    const rev = (addRes.payload as { revision: number }).revision;
    const now = await getPostForMobile(post.id);
    const b2 = blocksOf(now.post.content).find((b) => b.id === "b2")!;
    patch(post.id, {
      expectedRevision: rev,
      blockPatches: [
        { id: "b2", baseHash: hashBlockData(b2.data), data: bodyPatchData("Live edit") },
      ],
    });
    expect(versionCount(post.id)).toBe(v0 + 1);
  });
});
