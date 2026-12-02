// Phone post editor per-block sheet drafts (bug-hunt
// pass1-itinerary R9): orphaned stashes for blocks that no
// longer exist must be prunable on load, while live blocks'
// stashes (BaseHash-gated restore) and the open sheet's stash
// are never touched.

import { describe, it, expect } from "vitest";
import {
  blockDraftKey,
  parseBlockDraftKey,
  orphanedBlockDraftKeys,
} from "./block-drafts";

describe("blockDraftKey / parseBlockDraftKey", () => {
  it("round-trips the post:{postId}:block:{blockId} format", () => {
    const key = blockDraftKey(134, "8b89f613-153e-4d42-8eeb-facd23e4a079");
    expect(key).toBe("post:134:block:8b89f613-153e-4d42-8eeb-facd23e4a079");
    expect(parseBlockDraftKey(key, 134)).toBe(
      "8b89f613-153e-4d42-8eeb-facd23e4a079"
    );
  });

  it("rejects keys for another post", () => {
    expect(parseBlockDraftKey("post:135:block:abc", 134)).toBeNull();
    // Post 13 must not match post 134's keys by prefix accident.
    expect(parseBlockDraftKey("post:134:block:abc", 13)).toBeNull();
  });

  it("rejects other draft kinds and empty block ids", () => {
    expect(parseBlockDraftKey("post-draft:134", 134)).toBeNull();
    expect(parseBlockDraftKey("post-draft:134:conflict:123", 134)).toBeNull();
    expect(parseBlockDraftKey("post:134:block:", 134)).toBeNull();
    expect(parseBlockDraftKey("itinerary:5:title", 134)).toBeNull();
  });
});

describe("orphanedBlockDraftKeys", () => {
  const keys = [
    "post:134:block:live-1",
    "post:134:block:dead-uuid",
    "post:134:block:open-sheet",
    "post:999:block:other-post-dead",
    "post-draft:134",
    "post-draft:134:conflict:1700000000000",
  ];

  it("prunes only this post's dead-block stashes", () => {
    const orphans = orphanedBlockDraftKeys(
      keys,
      134,
      new Set(["live-1"]),
      "open-sheet"
    );
    expect(orphans).toEqual(["post:134:block:dead-uuid"]);
  });

  it("keeps the open sheet's stash even when its block is not live yet", () => {
    // Pending add: placeholder not acknowledged by the server,
    // sheet open with typed text — the stash is live.
    const orphans = orphanedBlockDraftKeys(
      ["post:134:block:pending-add"],
      134,
      new Set(),
      "pending-add"
    );
    expect(orphans).toEqual([]);
  });

  it("prunes every block stash when the post has no blocks", () => {
    const orphans = orphanedBlockDraftKeys(keys, 134, new Set(), null);
    expect(orphans).toEqual([
      "post:134:block:live-1",
      "post:134:block:dead-uuid",
      "post:134:block:open-sheet",
    ]);
  });

  it("returns nothing when all blocks are live", () => {
    const orphans = orphanedBlockDraftKeys(
      keys,
      134,
      new Set(["live-1", "dead-uuid", "open-sheet"]),
      null
    );
    expect(orphans).toEqual([]);
  });

  it("returns nothing for an empty key list", () => {
    expect(orphanedBlockDraftKeys([], 134, new Set(), null)).toEqual([]);
  });
});
