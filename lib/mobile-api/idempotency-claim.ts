import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { MobileApiError } from "./index";

/**
 * Claim-first idempotency for async executions (Risky fix #11,
 * 2026-12-02, bug-hunt pass1-r1 R10).
 *
 * The upload routes used to SELECT the key, execute (saveFile + DB
 * insert), then INSERT the key — two concurrent same-key requests
 * both passed the check and both executed, duplicating files and
 * rows. The sync withIdempotency wrapper never had this hole (one
 * BEGIN IMMEDIATE transaction spans check + execute), but uploads
 * are async and cannot run inside that transaction.
 *
 * This helper inverts the order: INSERT the key row FIRST as a
 * claim (status/response NULL = in progress). The (key, endpoint,
 * user_id) primary key makes exactly one concurrent request the
 * winner; the winner executes, then UPDATEs its claim with the
 * stored response. A loser that finds a completed row replays it
 * (or 409s on a body-hash mismatch, same as before); a loser that
 * finds the winner still in progress gets a retryable 503 — the
 * phone's upload-retry only retries 5xx, and its retry with the
 * same key then replays the winner's stored result. A failed or
 * non-2xx execution DELETEs the claim, so a retry re-executes
 * (only 2xx results are stored, as before).
 *
 * A claim whose winner died mid-execution (process crash between
 * claim and update) would otherwise block the key until the 7-day
 * purge. Claims older than STALE_CLAIM_MINUTES are treated as
 * abandoned: a retry may delete the stale claim and take over.
 * Real executions finish in seconds (largest case: a 20 MB photo
 * through four sharp variants), so 5 minutes is far beyond any
 * live execution. The winner's completion UPDATE is guarded on
 * status IS NULL so a slow winner can never clobber a takeover's
 * stored result.
 *
 * Risky fix #12 (2026-12-02, bug-hunt pass4-jobs R3):
 * withIdempotencyAsync (lib/mobile-api/people.ts — person notes,
 * members, and every other async /api/m composite) now delegates
 * here too, so the JSON path gets the same exactly-once semantics
 * as uploads. This helper also runs the opportunistic 7-day purge
 * after each successful store, mirroring the sync withIdempotency
 * wrapper, so async writes no longer depend on sync writes
 * happening to clean up old keys. The purge is best-effort: the
 * execution has already committed by then, so a purge failure
 * must never fail the request.
 */

export const STALE_CLAIM_MINUTES = 5;

export interface ClaimResult {
  status: number;
  payload: unknown;
  replayed: boolean;
}

export async function withIdempotencyClaim(args: {
  key: string;
  endpoint: string;
  userId: number;
  requestHash: string;
  execute: () => Promise<{ status: number; payload: unknown }>;
}): Promise<ClaimResult> {
  const sameKey = and(
    eq(idempotencyKeys.key, args.key),
    eq(idempotencyKeys.endpoint, args.endpoint),
    eq(idempotencyKeys.userId, args.userId)
  );

  // At most two passes: the second only happens after taking over a
  // stale claim or after the winner released its claim on failure.
  for (let pass = 0; pass < 2; pass++) {
    const claimed = await db
      .insert(idempotencyKeys)
      .values({
        key: args.key,
        endpoint: args.endpoint,
        requestHash: args.requestHash,
        userId: args.userId,
        responseJson: null,
        status: null,
      })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (claimed.length === 1) {
      let result: { status: number; payload: unknown };
      try {
        result = await args.execute();
      } catch (err) {
        await db
          .delete(idempotencyKeys)
          .where(and(sameKey, isNull(idempotencyKeys.status)));
        throw err;
      }
      if (result.status >= 200 && result.status < 300) {
        await db
          .update(idempotencyKeys)
          .set({
            responseJson: JSON.stringify(result.payload),
            status: result.status,
          })
          .where(and(sameKey, isNull(idempotencyKeys.status)));
        // Opportunistic purge: keys older than 7 days, batched —
        // same as the sync wrapper. Best-effort (see header).
        try {
          await db.run(
            sql`DELETE FROM idempotency_keys WHERE rowid IN (SELECT rowid FROM idempotency_keys WHERE created_at < datetime('now', '-7 days') LIMIT 100)`
          );
        } catch {
          // Purge failure must not fail a committed execution.
        }
      } else {
        await db
          .delete(idempotencyKeys)
          .where(and(sameKey, isNull(idempotencyKeys.status)));
      }
      return { ...result, replayed: false };
    }

    const [existing] = await db
      .select()
      .from(idempotencyKeys)
      .where(sameKey)
      .limit(1);
    if (!existing) {
      // The winner failed and released its claim between our insert
      // conflict and this read — loop and claim it ourselves.
      continue;
    }
    if (existing.requestHash !== args.requestHash) {
      throw new MobileApiError(
        409,
        "idempotency_conflict",
        "Something went wrong saving. Please try again."
      );
    }
    if (existing.status !== null) {
      return {
        status: existing.status,
        payload: existing.responseJson ? JSON.parse(existing.responseJson) : null,
        replayed: true,
      };
    }
    // In progress. Take over only if the claim is stale (winner
    // presumed dead); the guarded delete re-checks staleness in SQL
    // so a claim that completed in the meantime is never removed.
    const taken = await db
      .delete(idempotencyKeys)
      .where(
        and(
          sameKey,
          isNull(idempotencyKeys.status),
          sql`created_at < datetime('now', ${`-${STALE_CLAIM_MINUTES} minutes`})`
        )
      )
      .returning({ key: idempotencyKeys.key });
    if (taken.length === 1) {
      continue;
    }
    throw new MobileApiError(
      503,
      "idempotency_in_progress",
      "Still saving. Please try again in a moment."
    );
  }

  // Both passes raced with other claimants; ask for a retry rather
  // than executing unclaimed.
  throw new MobileApiError(
    503,
    "idempotency_in_progress",
    "Still saving. Please try again in a moment."
  );
}
