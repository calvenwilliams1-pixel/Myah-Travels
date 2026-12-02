// @vitest-environment node
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { and, eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/drizzle/schema";
import { withIdempotencyClaim } from "./idempotency-claim";

/**
 * Risky fix #11 (pass1-r1 R10): claim-first idempotency for the
 * async upload routes. Concurrent same-key requests must execute
 * exactly once; the loser gets a retryable 503 and its retry
 * replays the winner's stored result.
 */

const ENDPOINT_PREFIX = "TEST risky11";
let seq = 0;
function endpoint() {
  seq += 1;
  return `${ENDPOINT_PREFIX} ${seq}`;
}

afterAll(async () => {
  await db
    .delete(idempotencyKeys)
    .where(like(idempotencyKeys.endpoint, `${ENDPOINT_PREFIX}%`));
});

async function rowsFor(key: string, ep: string, userId: number) {
  return db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.endpoint, ep),
        eq(idempotencyKeys.userId, userId)
      )
    );
}

describe("withIdempotencyClaim", () => {
  it("executes once, stores the result, and replays on a sequential retry", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      return { status: 201, payload: { id: calls } };
    };
    const first = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1", execute,
    });
    expect(first).toEqual({ status: 201, payload: { id: 1 }, replayed: false });

    const retry = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1", execute,
    });
    expect(retry).toEqual({ status: 201, payload: { id: 1 }, replayed: true });
    expect(calls).toBe(1);

    const rows = await rowsFor(key, ep, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(201);
    expect(JSON.parse(rows[0].responseJson ?? "null")).toEqual({ id: 1 });
  });

  it("concurrent same-key requests execute exactly once; loser gets a retryable 503, then replays", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const execute = async () => {
      calls += 1;
      await gate;
      return { status: 201, payload: { id: calls } };
    };
    const args = { key, endpoint: ep, userId: 1, requestHash: "h1", execute };
    const p1 = withIdempotencyClaim(args);
    const p2 = withIdempotencyClaim(args);
    const settled = Promise.allSettled([p1, p2]);
    // Let the loser hit the claim conflict while the winner is
    // still blocked inside execute().
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(1);
    release();
    const [a, b] = await settled;
    const fulfilled = [a, b].filter((r) => r.status === "fulfilled");
    const rejected = [a, b].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((fulfilled[0] as PromiseFulfilledResult<unknown>).value).toEqual({
      status: 201, payload: { id: 1 }, replayed: false,
    });
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 503, code: "idempotency_in_progress",
    });

    // The loser's retry (same key) now replays the winner's result.
    const retry = await withIdempotencyClaim(args);
    expect(retry).toEqual({ status: 201, payload: { id: 1 }, replayed: true });
    expect(calls).toBe(1);
    expect(await rowsFor(key, ep, 1)).toHaveLength(1);
  });

  it("rejects the same key with a different body (409), completed or in progress", async () => {
    const key = randomUUID();
    const ep = endpoint();
    const execute = async () => ({ status: 201, payload: { ok: true } });
    await withIdempotencyClaim({ key, endpoint: ep, userId: 1, requestHash: "h1", execute });
    await expect(
      withIdempotencyClaim({ key, endpoint: ep, userId: 1, requestHash: "h2", execute })
    ).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });

    // While a claim is still in progress, a different body 409s too.
    const key2 = randomUUID();
    const ep2 = endpoint();
    await db.insert(idempotencyKeys).values({
      key: key2, endpoint: ep2, requestHash: "h1", userId: 1,
      responseJson: null, status: null,
    });
    await expect(
      withIdempotencyClaim({ key: key2, endpoint: ep2, userId: 1, requestHash: "h2", execute })
    ).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });
  });

  it("a fresh in-progress claim blocks with 503 and never executes", async () => {
    const key = randomUUID();
    const ep = endpoint();
    await db.insert(idempotencyKeys).values({
      key, endpoint: ep, requestHash: "h1", userId: 1,
      responseJson: null, status: null,
    });
    let calls = 0;
    await expect(
      withIdempotencyClaim({
        key, endpoint: ep, userId: 1, requestHash: "h1",
        execute: async () => { calls += 1; return { status: 201, payload: {} }; },
      })
    ).rejects.toMatchObject({ status: 503, code: "idempotency_in_progress" });
    expect(calls).toBe(0);
  });

  it("releases the claim when execution throws, so a retry re-executes", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      if (calls === 1) throw new Error("boom");
      return { status: 201, payload: { id: calls } };
    };
    await expect(
      withIdempotencyClaim({ key, endpoint: ep, userId: 1, requestHash: "h1", execute })
    ).rejects.toThrow("boom");
    expect(await rowsFor(key, ep, 1)).toHaveLength(0);

    const retry = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1", execute,
    });
    expect(retry).toEqual({ status: 201, payload: { id: 2 }, replayed: false });
    expect(calls).toBe(2);
  });

  it("stores nothing for a non-2xx result, so a corrected retry re-executes", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      return calls === 1
        ? { status: 422, payload: { error: "nope" } }
        : { status: 201, payload: { id: calls } };
    };
    const first = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1", execute,
    });
    expect(first).toEqual({ status: 422, payload: { error: "nope" }, replayed: false });
    expect(await rowsFor(key, ep, 1)).toHaveLength(0);

    const retry = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1", execute,
    });
    expect(retry).toEqual({ status: 201, payload: { id: 2 }, replayed: false });
  });

  it("takes over a stale claim (winner presumed dead) and executes", async () => {
    const key = randomUUID();
    const ep = endpoint();
    const stale = new Date(Date.now() - 10 * 60_000)
      .toISOString().replace("T", " ").slice(0, 19);
    await db.insert(idempotencyKeys).values({
      key, endpoint: ep, requestHash: "h1", userId: 1,
      responseJson: null, status: null, createdAt: stale,
    });
    let calls = 0;
    const result = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1",
      execute: async () => { calls += 1; return { status: 201, payload: { id: 9 } }; },
    });
    expect(result).toEqual({ status: 201, payload: { id: 9 }, replayed: false });
    expect(calls).toBe(1);
    const rows = await rowsFor(key, ep, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(201);
  });

  it("scopes claims per user: same key from another user executes independently", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      return { status: 201, payload: { id: calls } };
    };
    const a = await withIdempotencyClaim({
      key, endpoint: ep, userId: 1, requestHash: "h1", execute,
    });
    const b = await withIdempotencyClaim({
      key, endpoint: ep, userId: 2, requestHash: "h1", execute,
    });
    expect(a).toEqual({ status: 201, payload: { id: 1 }, replayed: false });
    expect(b).toEqual({ status: 201, payload: { id: 2 }, replayed: false });
    expect(calls).toBe(2);
  });
});
