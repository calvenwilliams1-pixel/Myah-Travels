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
import {
  expireStalePendingEmails,
  getEmailQueueCounts,
  markEmailFailed,
  retryFailedEmails,
} from "./index";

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

describe("expireStalePendingEmails (consensus B3)", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  async function insertPending(
    emailType: string | null,
    createdAt: string,
    status = "pending"
  ): Promise<number> {
    const [row] = await db
      .insert(emailQueue)
      .values({
        toEmail: `${TAG}-expiry@example.invalid`,
        subject: `${TAG} expiry`,
        body: "body",
        status,
        emailType,
        attempts: 0,
        createdAt,
      })
      .returning({ id: emailQueue.id });
    createdIds.push(row.id);
    return row.id;
  }

  it("expires each type at its own TTL; contact_form and untyped never expire", async () => {
    const cases: { type: string | null; ageMs: number; expected: string }[] = [
      { type: "magic_link", ageMs: 73 * HOUR, expected: "expired" },
      { type: "magic_link", ageMs: 71 * HOUR, expected: "pending" },
      { type: "password_reset", ageMs: 61 * 60 * 1000, expected: "expired" },
      { type: "password_reset", ageMs: 59 * 60 * 1000, expected: "pending" },
      { type: "notice", ageMs: 7 * DAY + HOUR, expected: "expired" },
      { type: "notice", ageMs: 6 * DAY, expected: "pending" },
      { type: "contact_form", ageMs: 365 * DAY, expected: "pending" },
      { type: null, ageMs: 365 * DAY, expected: "pending" },
    ];
    const ids: number[] = [];
    for (const c of cases) ids.push(await insertPending(c.type, ago(c.ageMs)));

    const expired = await expireStalePendingEmails();
    expect(expired).toBeGreaterThanOrEqual(3);

    for (let i = 0; i < cases.length; i++) {
      const row = await rowById(ids[i]);
      expect(row.status, `${cases[i].type} @ ${cases[i].ageMs}ms`).toBe(cases[i].expected);
    }
  });

  it("leaves non-pending rows untouched, however old", async () => {
    const failed = await insertPending("magic_link", ago(30 * DAY), "failed");
    const sent = await insertPending("notice", ago(30 * DAY), "sent");
    await expireStalePendingEmails();
    expect((await rowById(failed)).status).toBe("failed");
    expect((await rowById(sent)).status).toBe("sent");
  });

  it("expired rows show up in the queue counts", async () => {
    const before = await getEmailQueueCounts();
    const id = await insertPending("password_reset", ago(2 * HOUR));
    await expireStalePendingEmails();
    expect((await rowById(id)).status).toBe("expired");
    const after = await getEmailQueueCounts();
    expect(after.expired).toBe(before.expired + 1);
  });
});
