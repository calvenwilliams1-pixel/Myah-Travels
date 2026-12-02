// @vitest-environment node
// Bugfix slice F (2026-12-02, bug-hunt pass 1 B2): email retry-all
// never reset `attempts`, so retried mail got one try instead of a
// fresh 3-attempt budget (the next failure incremented 3 -> 4 and
// failed again immediately). It also silently capped at the oldest
// 50 failed rows via getFailedEmails. retryFailedEmails now resets
// attempts to 0 and retries every failed row in one atomic update.
// Runs against the clone's real site.db; fixtures are tagged and
// removed here. No mail is sent: retry only flips queue rows, and
// markEmailFailed only records an outcome.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { emailQueue } from "@/drizzle/schema";
import { markEmailFailed, retryFailedEmails } from "./index";

const TAG = `bugfixf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdIds: number[] = [];

async function insertFailed(attempts: number, n: number): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const [row] = await db
      .insert(emailQueue)
      .values({
        toEmail: `${TAG}-${i}@example.invalid`,
        subject: `${TAG} subject`,
        body: "body",
        status: "failed",
        attempts,
        errorMessage: "boom",
      })
      .returning({ id: emailQueue.id });
    ids.push(row.id);
    createdIds.push(row.id);
  }
  return ids;
}

async function rowById(id: number) {
  const [row] = await db
    .select()
    .from(emailQueue)
    .where(eq(emailQueue.id, id));
  return row;
}

afterAll(async () => {
  if (createdIds.length) {
    await db.delete(emailQueue).where(inArray(emailQueue.id, createdIds));
  }
});

describe("retryFailedEmails (bugfix slice F)", () => {
  it("resets attempts to 0 so retried mail gets a full budget again", async () => {
    const [id] = await insertFailed(3, 1);

    await retryFailedEmails();

    const row = await rowById(id);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(0);
    expect(row.errorMessage).toBeNull();
  });

  it("retried mail survives two more failures before failing again", async () => {
    const [id] = await insertFailed(3, 1);
    await retryFailedEmails();

    await markEmailFailed(id, "still down");
    let row = await rowById(id);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(1);

    await markEmailFailed(id, "still down");
    row = await rowById(id);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(2);

    await markEmailFailed(id, "still down");
    row = await rowById(id);
    expect(row.status).toBe("failed");
    expect(row.attempts).toBe(3);
  });

  it("retries more than 50 failed rows (no oldest-50 cap)", async () => {
    const ids = await insertFailed(3, 55);

    const count = await retryFailedEmails();
    expect(count).toBeGreaterThanOrEqual(55);

    const rows = await db
      .select()
      .from(emailQueue)
      .where(inArray(emailQueue.id, ids));
    expect(rows).toHaveLength(55);
    for (const row of rows) {
      expect(row.status).toBe("pending");
      expect(row.attempts).toBe(0);
      expect(row.errorMessage).toBeNull();
    }
  });

  it("leaves non-failed rows untouched", async () => {
    const [sent] = await db
      .insert(emailQueue)
      .values({
        toEmail: `${TAG}-sent@example.invalid`,
        subject: `${TAG} subject`,
        body: "body",
        status: "sent",
        attempts: 1,
        errorMessage: null,
      })
      .returning({ id: emailQueue.id });
    createdIds.push(sent.id);

    await retryFailedEmails();

    const row = await rowById(sent.id);
    expect(row.status).toBe("sent");
    expect(row.attempts).toBe(1);
  });
});
