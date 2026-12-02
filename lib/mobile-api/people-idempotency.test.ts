// @vitest-environment node
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys, people, personNotes } from "@/drizzle/schema";
import { withIdempotencyAsync } from "./people";
import { createPersonNoteForMobile } from "./clients";
import { isPermanentOutboxRejection } from "./outbox";

/**
 * Risky fix #12 (worklist #11, bug-hunt pass4-jobs R3):
 * withIdempotencyAsync was check-then-act — SELECT the key, await
 * execute(), INSERT the key with onConflictDoNothing — so two
 * concurrent same-key requests both executed (double-tap / two
 * tabs / `online` event racing the PersonDetail outbox flush made
 * duplicate person notes). It now delegates to the claim-first
 * helper from fix #11 (lib/mobile-api/idempotency-claim.ts):
 * exactly one winner executes, the loser gets a retryable 503 and
 * its retry replays the winner's stored result. The PersonDetail
 * outbox keeps a note queued on 503 (only 422 drops), so the
 * loser's note is never lost — it replays on the next flush.
 */

const ENDPOINT_PREFIX = "TEST risky12";
let seq = 0;
function endpoint() {
  seq += 1;
  return `${ENDPOINT_PREFIX} ${seq}`;
}

const peopleIds: number[] = [];

async function makePerson() {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const rows = await db
    .insert(people)
    .values({
      email: `zztest-risky12-${tag}@example.com`,
      canonicalName: `zztest-risky12-${tag}`,
    })
    .returning();
  peopleIds.push(rows[0].id);
  return rows[0];
}

afterAll(async () => {
  if (peopleIds.length > 0) {
    await db.delete(personNotes).where(inArray(personNotes.personId, peopleIds));
    await db.delete(people).where(inArray(people.id, peopleIds));
  }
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

describe("withIdempotencyAsync (claim-first)", () => {
  it("executes once, stores the result, and replays on a sequential retry", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      return { status: 201, payload: { id: calls } };
    };
    const args = { key, endpoint: ep, userId: 1, body: { a: 1 }, execute };
    const first = await withIdempotencyAsync(args);
    expect(first).toEqual({ status: 201, payload: { id: 1 }, replayed: false });

    const retry = await withIdempotencyAsync(args);
    expect(retry).toEqual({ status: 201, payload: { id: 1 }, replayed: true });
    expect(calls).toBe(1);

    const rows = await rowsFor(key, ep, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(201);
  });

  it("concurrent same-key requests execute exactly once; loser gets 503, then replays", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const execute = async () => {
      calls += 1;
      await gate;
      return { status: 201, payload: { id: calls } };
    };
    const args = { key, endpoint: ep, userId: 1, body: { a: 1 }, execute };
    const p1 = withIdempotencyAsync(args);
    const p2 = withIdempotencyAsync(args);
    const settled = Promise.allSettled([p1, p2]);
    // Let the loser reach its claim attempt while the winner is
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
      status: 201,
      payload: { id: 1 },
      replayed: false,
    });
    const loserErr = (rejected[0] as PromiseRejectedResult).reason as {
      status: number;
      code: string;
    };
    expect(loserErr).toMatchObject({ status: 503, code: "idempotency_in_progress" });
    // The outbox must keep the loser's note queued on this status:
    // only 422 is a permanent rejection.
    expect(isPermanentOutboxRejection(loserErr.status)).toBe(false);

    // The loser's retry (same key) now replays the winner's result.
    const retry = await withIdempotencyAsync(args);
    expect(retry).toEqual({ status: 201, payload: { id: 1 }, replayed: true });
    expect(calls).toBe(1);
    expect(await rowsFor(key, ep, 1)).toHaveLength(1);
  });

  it("concurrent same-key person-note creates make exactly one note", async () => {
    const person = await makePerson();
    const key = randomUUID();
    const ep = endpoint();
    const input = { content: "risky12 concurrent note", portalId: null };
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let entered = 0;
    const execute = async () => {
      entered += 1;
      await gate;
      return createPersonNoteForMobile(person.id, input);
    };
    const args = { key, endpoint: ep, userId: 1, body: input, execute };
    const p1 = withIdempotencyAsync(args);
    const p2 = withIdempotencyAsync(args);
    const settled = Promise.allSettled([p1, p2]);
    await new Promise((r) => setTimeout(r, 50));
    release();
    const [a, b] = await settled;
    const fulfilled = [a, b].filter((r) => r.status === "fulfilled");
    const rejected = [a, b].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 503,
      code: "idempotency_in_progress",
    });
    expect(entered).toBe(1);

    const notes = await db
      .select()
      .from(personNotes)
      .where(eq(personNotes.personId, person.id));
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toBe("risky12 concurrent note");

    // Retry replays the same note instead of creating a second one.
    const retry = await withIdempotencyAsync(args);
    expect(retry.replayed).toBe(true);
    expect((retry.payload as { note: { id: number } }).note.id).toBe(notes[0].id);
    const after = await db
      .select()
      .from(personNotes)
      .where(eq(personNotes.personId, person.id));
    expect(after).toHaveLength(1);
  });

  it("rejects the same key with a different body (409)", async () => {
    const key = randomUUID();
    const ep = endpoint();
    const execute = async () => ({ status: 201, payload: { ok: true } });
    await withIdempotencyAsync({ key, endpoint: ep, userId: 1, body: { a: 1 }, execute });
    await expect(
      withIdempotencyAsync({ key, endpoint: ep, userId: 1, body: { a: 2 }, execute })
    ).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });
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
    const args = { key, endpoint: ep, userId: 1, body: { a: 1 }, execute };
    await expect(withIdempotencyAsync(args)).rejects.toThrow("boom");
    expect(await rowsFor(key, ep, 1)).toHaveLength(0);

    const retry = await withIdempotencyAsync(args);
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
    const args = { key, endpoint: ep, userId: 1, body: { a: 1 }, execute };
    const first = await withIdempotencyAsync(args);
    expect(first).toEqual({ status: 422, payload: { error: "nope" }, replayed: false });
    expect(await rowsFor(key, ep, 1)).toHaveLength(0);

    const retry = await withIdempotencyAsync(args);
    expect(retry).toEqual({ status: 201, payload: { id: 2 }, replayed: false });
  });

  it("scopes keys per user: same key from another user executes independently", async () => {
    const key = randomUUID();
    const ep = endpoint();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      return { status: 201, payload: { id: calls } };
    };
    const a = await withIdempotencyAsync({
      key,
      endpoint: ep,
      userId: 1,
      body: { a: 1 },
      execute,
    });
    const b = await withIdempotencyAsync({
      key,
      endpoint: ep,
      userId: 2,
      body: { a: 1 },
      execute,
    });
    expect(a).toEqual({ status: 201, payload: { id: 1 }, replayed: false });
    expect(b).toEqual({ status: 201, payload: { id: 2 }, replayed: false });
    expect(calls).toBe(2);
  });

  it("purges keys older than 7 days on a successful store", async () => {
    const oldKey = randomUUID();
    const oldEp = endpoint();
    const old = new Date(Date.now() - 8 * 24 * 60 * 60_000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19);
    await db.insert(idempotencyKeys).values({
      key: oldKey,
      endpoint: oldEp,
      requestHash: "old",
      userId: 1,
      responseJson: JSON.stringify({ ok: true }),
      status: 200,
      createdAt: old,
    });
    expect(await rowsFor(oldKey, oldEp, 1)).toHaveLength(1);

    const key = randomUUID();
    const ep = endpoint();
    await withIdempotencyAsync({
      key,
      endpoint: ep,
      userId: 1,
      body: { a: 1 },
      execute: async () => ({ status: 201, payload: { ok: true } }),
    });

    expect(await rowsFor(oldKey, oldEp, 1)).toHaveLength(0);
    // The fresh row survives.
    expect(await rowsFor(key, ep, 1)).toHaveLength(1);
  });
});
