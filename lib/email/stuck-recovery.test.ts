// @vitest-environment node
// Risky fix #13 (2026-12-02, bug-hunt pass4-jobs R1 = pass1-r1 R12
// mechanism): email stuck-recovery could duplicate-send. The claim
// (claimEmailsForProcessing) set only status="processing" and never
// stamped lastAttemptAt, so a first-attempt email that had sat
// pending >15 min still looked "stuck" the moment a run claimed it —
// the next minute's recovery (processEmailQueue runs recovery first,
// every minute) reset it to pending while the first run was still
// sending, and a second run sent it again. Recovery's UPDATE also
// had no status="processing" guard, so a stale snapshot could reset
// a row another run had just marked sent back to pending.
// Fix: claim stamps lastAttemptAt in the same UPDATE; recovery only
// resets rows still processing. No expiry/cap policy (needs Cal).
// Runs against the clone's real site.db; fixtures are tagged and
// removed here. No mail is sent: these tests only move queue rows.

import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { emailQueue } from "@/drizzle/schema";
import {
  claimEmailsForProcessing,
  markEmailFailed,
  markEmailSent,
  recoverStuckProcessingEmails,
} from "./index";

const TAG = `risky13-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdIds: number[] = [];

const MIN = 60 * 1000;
// Older than every real row in the clone DB, so claim (oldest-first)
// always picks these fixtures up inside the limit.
const ANCIENT = "2020-01-01 00:00:00";

function isoAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

// SQLite CURRENT_TIMESTAMP format ("YYYY-MM-DD HH:MM:SS", UTC) — the
// format createdAt carries when the DB default fills it.
function sqliteAgo(ms: number): string {
  return isoAgo(ms).replace("T", " ").slice(0, 19);
}

async function insertRow(values: {
  status: string;
  attempts?: number;
  lastAttemptAt?: string | null;
  createdAt?: string;
}): Promise<number> {
  const [row] = await db
    .insert(emailQueue)
    .values({
      toEmail: `${TAG}-${createdIds.length}@example.invalid`,
      subject: `${TAG} subject`,
      body: "body",
      status: values.status,
      attempts: values.attempts ?? 0,
      lastAttemptAt: values.lastAttemptAt ?? null,
      ...(values.createdAt ? { createdAt: values.createdAt } : {}),
    })
    .returning({ id: emailQueue.id });
  createdIds.push(row.id);
  return row.id;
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

describe("email stuck-recovery duplicate-send (pass4-jobs R1)", () => {
  it("claim stamps lastAttemptAt in the same update", async () => {
    const id = await insertRow({ status: "pending", createdAt: ANCIENT });
    const before = Date.now();

    const claimed = await claimEmailsForProcessing(5);
    expect(claimed).toContain(id);

    const row = await rowById(id);
    expect(row.status).toBe("processing");
    expect(row.lastAttemptAt).not.toBeNull();
    const stamp = new Date(row.lastAttemptAt as string).getTime();
    expect(stamp).toBeGreaterThanOrEqual(before - 5000);
    expect(stamp).toBeLessThanOrEqual(Date.now() + 5000);
  });

  it("recovery does not reset a freshly claimed row that sat pending >15 min", async () => {
    // First-attempt email queued an hour ago, never attempted.
    const id = await insertRow({
      status: "pending",
      lastAttemptAt: null,
      createdAt: ANCIENT,
    });

    // Run A claims it (still sending when run B starts a minute later).
    const claimed = await claimEmailsForProcessing(5);
    expect(claimed).toContain(id);

    // Run B's recovery must leave it alone — it was claimed just now.
    await recoverStuckProcessingEmails();

    const row = await rowById(id);
    expect(row.status).toBe("processing");
  });

  it("recovery still resets genuinely stuck processing rows", async () => {
    const id = await insertRow({
      status: "processing",
      lastAttemptAt: isoAgo(20 * MIN),
      createdAt: sqliteAgo(25 * MIN),
    });

    const recovered = await recoverStuckProcessingEmails();
    expect(recovered).toBeGreaterThanOrEqual(1);

    const row = await rowById(id);
    expect(row.status).toBe("pending");
  });

  it("recovery leaves a processing row with a fresh claim stamp alone", async () => {
    const id = await insertRow({
      status: "processing",
      lastAttemptAt: isoAgo(1 * MIN),
      createdAt: sqliteAgo(60 * MIN),
    });

    await recoverStuckProcessingEmails();

    const row = await rowById(id);
    expect(row.status).toBe("processing");
  });

  it("recovery never touches sent or failed rows, however old", async () => {
    const sentId = await insertRow({
      status: "sent",
      lastAttemptAt: isoAgo(60 * MIN),
      createdAt: sqliteAgo(90 * MIN),
    });
    const failedId = await insertRow({
      status: "failed",
      attempts: 3,
      lastAttemptAt: isoAgo(60 * MIN),
      createdAt: sqliteAgo(90 * MIN),
    });

    await recoverStuckProcessingEmails();

    expect((await rowById(sentId)).status).toBe("sent");
    expect((await rowById(failedId)).status).toBe("failed");
  });

  it("a row marked sent mid-recovery is not resurrected to pending", async () => {
    const id = await insertRow({
      status: "processing",
      lastAttemptAt: isoAgo(20 * MIN),
      createdAt: sqliteAgo(25 * MIN),
    });

    // Recovery snapshots the row as stuck; another run marks it sent
    // before recovery's update lands. The status guard must win.
    const recovery = recoverStuckProcessingEmails();
    await markEmailSent(id);
    await recovery;

    const row = await rowById(id);
    expect(row.status).toBe("sent");
  });

  it("claim does not change attempt counting; failure still increments", async () => {
    const id = await insertRow({
      status: "pending",
      attempts: 1,
      lastAttemptAt: isoAgo(30 * MIN),
      createdAt: ANCIENT,
    });

    const claimed = await claimEmailsForProcessing(5);
    expect(claimed).toContain(id);
    let row = await rowById(id);
    expect(row.attempts).toBe(1);

    await markEmailFailed(id, "smtp down");
    row = await rowById(id);
    expect(row.attempts).toBe(2);
    expect(row.status).toBe("pending");
    expect(row.lastAttemptAt).not.toBeNull();
  });
});
