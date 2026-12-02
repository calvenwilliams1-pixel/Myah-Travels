// Phone post editor save-engine decisions (bug-hunt pass1-r1 R14).
//
// Pure helpers shared by MobilePostEditor so the two races that
// finding named stay pinned by unit tests:
//
// 1. Publish must serialize through the save engine. The old gate
//    was `if (!saved && conflict) return` — a save that was still
//    in flight (doSave returns false immediately and queues) or
//    that failed for a non-conflict reason fell through, and
//    Publish ran on a stale revision: spurious "changed on
//    another device" 409, or old text published. flushDecision
//    says "proceed" only when a save completed AND the engine is
//    idle; "retry" while a save is on the wire or queued;
//    "blocked" on conflict or a real failure.
//
// 2. Removing a section from a PUBLISHED post stages the removal
//    (published posts save explicitly — half-typed text must
//    never go live). The staged ids ride the next explicit Save
//    as removeBlockIds in the normal save payload. The helpers
//    below own the staged-removal bookkeeping: a removal staged
//    while a save is in flight must survive that save's success
//    cleanup (only ids actually sent are cleared).

export type FlushDecision = "proceed" | "retry" | "blocked";

export interface FlushState {
  /** The save attempt just made reported success. */
  saved: boolean;
  /** A 409 conflict is active (banner up). */
  conflict: boolean;
  /** A save request is currently on the wire. */
  inFlight: boolean;
  /** A follow-up save is queued behind the in-flight one. */
  queued: boolean;
  /** IME composition in progress (saves defer until it ends). */
  composing: boolean;
}

export function flushDecision(state: FlushState): FlushDecision {
  if (state.conflict) return "blocked";
  if (state.saved) {
    // Edits that landed during the save queue a follow-up; only
    // a fully idle engine means the server holds the latest text
    // at the current revision.
    return state.inFlight || state.queued ? "retry" : "proceed";
  }
  // Not saved: a false caused by a save already on the wire (or
  // deferred by IME composition) retries; anything else is a
  // real failure and blocks the action that asked for the flush.
  return state.inFlight || state.queued || state.composing
    ? "retry"
    : "blocked";
}

/** One section removal staged on a published post, awaiting the
 * explicit Save. `block`/`index`/`label` mirror the undo-toast
 * entry so Put back works before and after the save lands. */
export interface StagedRemoval<B = unknown> {
  block: B;
  index: number;
  label: string;
}

export type StagedRemovals<B = unknown> = Map<string, StagedRemoval<B>>;

export function stageRemoval<B>(
  staged: StagedRemovals<B>,
  id: string,
  entry: StagedRemoval<B>
): void {
  staged.set(id, entry);
}

/** Undo a staged removal before it was saved. Returns the entry
 * that was staged, or undefined when the id was not staged (the
 * removal already reached the server — Put back is a server
 * restore then). */
export function unstageRemoval<B>(
  staged: StagedRemovals<B>,
  id: string
): StagedRemoval<B> | undefined {
  const entry = staged.get(id);
  if (entry) staged.delete(id);
  return entry;
}

/** Ids to carry as removeBlockIds in the next save payload. */
export function pendingRemovalIds<B>(staged: StagedRemovals<B>): string[] {
  return [...staged.keys()];
}

/** After a successful save, clear only the removals that were in
 * the sent payload — one staged while the save was in flight is
 * still unsaved and must ride the next save. */
export function clearSentRemovals<B>(
  staged: StagedRemovals<B>,
  sentIds: readonly string[]
): void {
  for (const id of sentIds) staged.delete(id);
}
