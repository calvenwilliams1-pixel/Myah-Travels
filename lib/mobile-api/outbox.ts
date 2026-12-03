/**
 * Offline note outboxes (portal notepad + person notes) queue a note
 * on the phone first, then POST it with its idempotency key. Only a
 * 422 — the server rejected the note's own content as invalid — is
 * permanent: replaying the identical payload can never succeed, so
 * the queued copy is dropped (loudly, with an error shown).
 *
 * Everything else is a state problem, not a note problem, and the
 * note stays queued for the next flush: 401 expired session (retry
 * after re-auth), 403, 404, 409 archived portal (retry after
 * restore), 429 rate limit, 5xx, and network failure. Dropping on
 * any 4xx destroyed the only copy of notes whose session expired
 * while offline (bug hunt 2026-12-02, pass 4 B1).
 */
export function isPermanentOutboxRejection(status: number): boolean {
  return status === 422;
}

/**
 * Retry backoff for a non-empty outbox while the app stays open
 * (pass4-jobs R5): after a flush that leaves notes queued, the next
 * flush is scheduled after this delay — doubling per consecutive
 * flush that ends with notes still queued, capped. A fully drained
 * queue (or coming back online) resets the attempt count.
 */
export const OUTBOX_RETRY_BASE_MS = 5000;
export const OUTBOX_RETRY_MAX_MS = 60000;

export function outboxRetryDelayMs(attempt: number): number {
  const n = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  return Math.min(OUTBOX_RETRY_BASE_MS * 2 ** n, OUTBOX_RETRY_MAX_MS);
}
