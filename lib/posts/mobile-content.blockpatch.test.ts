// Phone block-content patches (blocks-editable plan, 2026-11-30):
// composite-level behaviour — per-type patches preserve siblings,
// baseHash/revision conflicts reject atomically, overlap and
// restore validation, idempotency replay.

import { describe, it, expect, afterAll } from "vitest";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "@/lib/mobile-api";
import {
  createPostComposite,
  getPostForMobile,
  parseCreatePost,
  parsePatchPost,
  patchPostComposite,
} from "@/lib/mobile-api/posts";
import { prepareTemplatePostContent } from "@/lib/mobile-api/templates";
import { hashBlockData } from "@/lib/blocks/block-hash";
import type { BlockData } from "@/types/blocks";

const postIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

function blocksOf(content: string): BlockData[] {
  return (JSON.parse(content) as { blocks: BlockData[] }).blocks;
}

async function makePost(template: string) {
  const content = await prepareTemplatePostContent(template, "Block patch test");
  if (!content) throw new Error(`${template} seed failed`);
  const res = tx((t) =>
    createPostComposite(t, parseCreatePost({ title: `Blocks ${uniq()}` }), content)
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

describe("patchPostComposite blockPatches", () => {
  it("edits quickFacts on a Travel Guide; siblings byte-identical; hashes returned", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    const beforeBlocks = blocksOf(before.post.content);
    const qf = beforeBlocks.find((b) => b.type === "quickFacts")!;
    expect(qf).toBeTruthy();

    const res = patch(post.id, {
      expectedRevision: before.post.revision,
      blockPatches: [
        {
          id: qf.id,
          baseHash: hashBlockData(qf.data),
          data: {
            facts: [
              { label: "Best time", value: "April" },
              { label: "Getting there", value: "Train" },
            ],
          },
        },
      ],
    });
    const payload = res.payload as {
      revision: number;
      blockHashes: Record<string, string>;
      lockedSections: { id: string; editable: boolean }[];
    };
    expect(payload.revision).toBe(before.post.revision + 1);
    expect(payload.blockHashes[qf.id]).toBeTruthy();
    expect(
      payload.lockedSections.find((s) => s.id === qf.id)?.editable
    ).toBe(true);

    const after = await getPostForMobile(post.id);
    const afterBlocks = blocksOf(after.post.content);
    const afterQf = afterBlocks.find((b) => b.id === qf.id)!;
    expect((afterQf.data as { facts: unknown[] }).facts).toHaveLength(2);
    expect(hashBlockData(afterQf.data)).toBe(payload.blockHashes[qf.id]);
    // Siblings byte-identical.
    const beforeById = new Map(beforeBlocks.map((b) => [b.id, JSON.stringify(b)]));
    for (const b of afterBlocks) {
      if (b.id === qf.id) continue;
      expect(JSON.stringify(b)).toBe(beforeById.get(b.id));
    }
  });

  it("edits prosCons + verdict on a Review in one patch", async () => {
    const post = await makePost("review");
    const before = await getPostForMobile(post.id);
    const blocks = blocksOf(before.post.content);
    const pc = blocks.find((b) => b.type === "prosCons")!;
    const verdict = blocks.find((b) => b.type === "verdict")!;
    expect(pc).toBeTruthy();
    expect(verdict).toBeTruthy();

    patch(post.id, {
      expectedRevision: before.post.revision,
      blockPatches: [
        {
          id: pc.id,
          baseHash: hashBlockData(pc.data),
          data: { pros: ["Great food", "Quiet"], cons: ["Pricey"] },
        },
        {
          id: verdict.id,
          baseHash: hashBlockData(verdict.data),
          data: { text: "Worth the trip.", rating: 4 },
        },
      ],
    });

    const after = await getPostForMobile(post.id);
    const afterBlocks = blocksOf(after.post.content);
    const afterPc = afterBlocks.find((b) => b.id === pc.id)!;
    const afterVerdict = afterBlocks.find((b) => b.id === verdict.id)!;
    expect((afterPc.data as { pros: string[] }).pros).toEqual(["Great food", "Quiet"]);
    expect((afterVerdict.data as { rating?: number }).rating).toBe(4);
    expect((afterVerdict.data as { text: string }).text).toBe("Worth the trip.");
  });

  it("stale baseHash → 409 stale_block_edit, no revision bump, nothing written", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    const qf = blocksOf(before.post.content).find((b) => b.type === "quickFacts")!;

    // Desktop edits the same block first (via a valid phone patch).
    patch(post.id, {
      expectedRevision: before.post.revision,
      blockPatches: [
        {
          id: qf.id,
          baseHash: hashBlockData(qf.data),
          data: { facts: [{ label: "When", value: "May" }] },
        },
      ],
    });
    const mid = await getPostForMobile(post.id);

    // Phone sheet opened before that edit: stale baseHash.
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: mid.post.revision,
          blockPatches: [
            {
              id: qf.id,
              baseHash: hashBlockData(qf.data),
              data: { facts: [{ label: "When", value: "June" }] },
            },
          ],
        }),
      409,
      "stale_block_edit"
    );

    const after = await getPostForMobile(post.id);
    expect(after.post.revision).toBe(mid.post.revision);
    const afterQf = blocksOf(after.post.content).find((b) => b.id === qf.id)!;
    expect(
      (afterQf.data as { facts: { value: string }[] }).facts[0].value
    ).toBe("May");
  });

  it("stale revision → 409 stale_edit even with a fresh baseHash", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    const qf = blocksOf(before.post.content).find((b) => b.type === "quickFacts")!;
    patch(post.id, {
      expectedRevision: before.post.revision,
      title: "Someone else saved",
    });
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [
            {
              id: qf.id,
              baseHash: hashBlockData(qf.data),
              data: { facts: [] },
            },
          ],
        }),
      409,
      "stale_edit"
    );
  });

  it("resolveConflict forces past a stale baseHash (keep-mine)", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    const qf = blocksOf(before.post.content).find((b) => b.type === "quickFacts")!;
    patch(post.id, {
      expectedRevision: before.post.revision,
      blockPatches: [
        {
          id: qf.id,
          baseHash: hashBlockData(qf.data),
          data: { facts: [{ label: "When", value: "May" }] },
        },
      ],
    });
    const mid = await getPostForMobile(post.id);
    const res = patch(post.id, {
      expectedRevision: mid.post.revision,
      resolveConflict: true,
      blockPatches: [
        {
          id: qf.id,
          baseHash: hashBlockData(qf.data), // stale
          data: { facts: [{ label: "When", value: "June" }] },
        },
      ],
    });
    expect((res.payload as { conflictResolved?: boolean }).conflictResolved).toBe(true);
    const after = await getPostForMobile(post.id);
    const afterQf = blocksOf(after.post.content).find((b) => b.id === qf.id)!;
    expect(
      (afterQf.data as { facts: { value: string }[] }).facts[0].value
    ).toBe("June");
  });

  it("rejects first-body patches, overlap with removal, and invalid data", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    const blocks = blocksOf(before.post.content);
    const body = blocks.find((b) => b.type === "body")!;
    const qf = blocks.find((b) => b.type === "quickFacts")!;

    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [{ id: body.id, baseHash: "x", data: {} }],
        }),
      422,
      "first_body_uses_body_doc"
    );

    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          removeBlockIds: [qf.id],
          blockPatches: [
            { id: qf.id, baseHash: hashBlockData(qf.data), data: { facts: [] } },
          ],
        }),
      422,
      "overlapping_block_ops"
    );

    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          blockPatches: [
            {
              id: qf.id,
              baseHash: hashBlockData(qf.data),
              data: { facts: [{ label: "x".repeat(500), value: "v" }] },
            },
          ],
        }),
      422,
      "invalid_block_data"
    );
  });

  it("restoreBlocks with invalid data → 400 (no validation back door)", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    expectApiError(
      () =>
        patch(post.id, {
          expectedRevision: before.post.revision,
          restoreBlocks: [
            {
              block: {
                id: "restored-bad",
                type: "verdict",
                data: { text: "x", rating: 99 },
              },
              index: 2,
            },
          ],
        }),
      400,
      "invalid_block_removal"
    );
  });

  it("idempotency replay returns the same result without double-applying", async () => {
    const post = await makePost("travel-guide");
    const before = await getPostForMobile(post.id);
    const qf = blocksOf(before.post.content).find((b) => b.type === "quickFacts")!;
    const input = parsePatchPost({
      expectedRevision: before.post.revision,
      blockPatches: [
        {
          id: qf.id,
          baseHash: hashBlockData(qf.data),
          data: { facts: [{ label: "When", value: "July" }] },
        },
      ],
    });
    const key = `blocks-test-${uniq()}`;
    const first = withIdempotency({
      key,
      endpoint: `PATCH /api/m/posts/${post.id}`,
      userId: 2,
      body: input,
      execute: (t) => patchPostComposite(t, post.id, input),
    });
    const replay = withIdempotency({
      key,
      endpoint: `PATCH /api/m/posts/${post.id}`,
      userId: 2,
      body: input,
      execute: (t) => patchPostComposite(t, post.id, input),
    });
    expect(replay.replayed).toBe(true);
    expect(replay.payload).toEqual(first.payload);
    const after = await getPostForMobile(post.id);
    expect(after.post.revision).toBe(before.post.revision + 1);
  });

  it("block patch + body edit in one request keeps everything else intact", async () => {
    const post = await makePost("review");
    const before = await getPostForMobile(post.id);
    const blocks = blocksOf(before.post.content);
    const verdict = blocks.find((b) => b.type === "verdict")!;
    patch(post.id, {
      expectedRevision: before.post.revision,
      doc: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "New body words." }] },
        ],
      },
      blockPatches: [
        {
          id: verdict.id,
          baseHash: hashBlockData(verdict.data),
          data: { text: "Solid.", rating: 3 },
        },
      ],
    });
    const after = await getPostForMobile(post.id);
    expect(after.doc).toBeTruthy();
    const afterVerdict = blocksOf(after.post.content).find((b) => b.id === verdict.id)!;
    expect((afterVerdict.data as { rating?: number }).rating).toBe(3);
  });
});
