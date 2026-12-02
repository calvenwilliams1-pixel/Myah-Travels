// Phone post editor per-block sheet drafts (bug-hunt
// pass1-itinerary R9).
//
// While a section sheet is open, its edits stash to localStorage
// under `post:{postId}:block:{blockId}` (see BlockEditSheet) so a
// killed tab loses nothing. Those keys were never pruned: when a
// block stopped existing — most sharply when an add-body request
// failed and the placeholder rolled back — the stash became an
// orphan nothing ever read again, leaking one permanent
// localStorage key per failure.
//
// These pure helpers own the key format and the orphan decision
// so both stay pinned by unit tests. The editor prunes orphans
// when it loads a post; the sheet-stays-open failure path in
// MobilePostEditor stops new orphans being created.

/** localStorage draft key (without the lib/drafts prefix) for one
 * block's sheet stash. */
export function blockDraftKey(postId: number, blockId: string): string {
  return `post:${postId}:block:${blockId}`;
}

/** The block id a draft key belongs to, or null when the key is
 * not a block-draft key for this post. */
export function parseBlockDraftKey(
  draftKey: string,
  postId: number
): string | null {
  const prefix = `post:${postId}:block:`;
  if (!draftKey.startsWith(prefix)) return null;
  const blockId = draftKey.slice(prefix.length);
  return blockId.length > 0 ? blockId : null;
}

/**
 * Block-draft keys for this post whose block no longer exists.
 * A key survives when its block is in the post's current blocks
 * or is the block whose sheet is currently open (its stash is
 * live crash protection, never pruned from under the sheet).
 * Keys for other posts and other draft kinds (post-draft,
 * conflict losers) are never returned.
 */
export function orphanedBlockDraftKeys(
  allDraftKeys: readonly string[],
  postId: number,
  liveBlockIds: ReadonlySet<string>,
  openSheetBlockId: string | null
): string[] {
  const orphans: string[] = [];
  for (const key of allDraftKeys) {
    const blockId = parseBlockDraftKey(key, postId);
    if (blockId === null) continue;
    if (liveBlockIds.has(blockId)) continue;
    if (openSheetBlockId !== null && blockId === openSheetBlockId) continue;
    orphans.push(key);
  }
  return orphans;
}
