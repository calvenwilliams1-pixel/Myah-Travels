import { Resend } from "resend";
import nodemailer from "nodemailer";
import { db } from "@/lib/db";
import { emailQueue, emailSuppressions } from "@/drizzle/schema";
import { eq, and, or, lte, asc, inArray, sql } from "drizzle-orm";

// Delivery transports. Two ways to actually send, chosen by configuration:
// 1. SMTP — e.g. a Gmail account signing in with an app password — when
//    SMTP_USER and SMTP_PASS are set. No sending domain or ESP account
//    needed. SMTP wins when both transports are configured.
// 2. Resend, when RESEND_API_KEY is set.
// With neither configured, emails still queue, but every send attempt fails
// with a clear "not configured" error instead of vanishing.
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const smtpTransport =
  SMTP_USER && SMTP_PASS
    ? nodemailer.createTransport({
        host: process.env.SMTP_HOST || "smtp.gmail.com",
        port: SMTP_PORT,
        secure: SMTP_PORT === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASS },
      })
    : null;

const RESEND_KEY = process.env.RESEND_API_KEY;
const resend = RESEND_KEY ? new Resend(RESEND_KEY) : null;

if (!smtpTransport && !resend) {
  console.warn(
    "[email] No email transport configured — emails will queue but not send. " +
    "Set SMTP_USER/SMTP_PASS (Gmail app password) or RESEND_API_KEY in .env to enable delivery."
  );
}

const EMAIL_FROM =
  process.env.EMAIL_FROM ||
  (SMTP_USER
    ? `MyCalTravels <${SMTP_USER}>`
    : "MyCalTravels <notifications@myahtravels.com>");

/**
 * Deliver one queued email through whichever transport is configured.
 * Throws on failure so the caller can record the error and retry later.
 */
async function deliverEmail(email: {
  toEmail: string;
  subject: string;
  body: string;
}): Promise<void> {
  if (smtpTransport) {
    await smtpTransport.sendMail({
      from: EMAIL_FROM,
      to: email.toEmail,
      subject: email.subject,
      html: email.body,
    });
    return;
  }
  if (resend) {
    const result = await resend.emails.send({
      from: EMAIL_FROM,
      to: email.toEmail,
      subject: email.subject,
      html: email.body,
    });
    if (result.error) {
      throw new Error(result.error.message);
    }
    return;
  }
  throw new Error(
    "No email transport configured (set SMTP_USER/SMTP_PASS or RESEND_API_KEY)"
  );
}

const MAX_ATTEMPTS = 3;
const RATE_LIMIT_MS = 500;

export async function isEmailSuppressed(
  email: string,
  type: string = "all_emails"
): Promise<boolean> {
  try {
    const result = await db
      .select()
      .from(emailSuppressions)
      .where(
        and(
          eq(emailSuppressions.email, email),
          or(
            eq(emailSuppressions.suppressedType, type),
            eq(emailSuppressions.suppressedType, "all_emails")
          )
        )
      )
      .limit(1);

    return result.length > 0;
  } catch (error) {
    console.error("Failed to check suppression:", error);
    return false;
  }
}

export async function suppressEmail(
  email: string,
  type: string = "all_emails"
): Promise<void> {
  try {
    await db
      .insert(emailSuppressions)
      .values({ email, suppressedType: type })
      .onConflictDoNothing();
  } catch (error) {
    console.error("Failed to suppress email:", error);
  }
}

export async function unsuppressEmail(email: string): Promise<void> {
  try {
    await db.delete(emailSuppressions).where(eq(emailSuppressions.email, email));
  } catch (error) {
    console.error("Failed to unsuppress email:", error);
  }
}

export interface QueueEmailInput {
  toEmail: string;
  subject: string;
  body: string;
  /**
   * Optional queueing idempotency key (0043). When set, queueing the
   * same key twice inserts only one row — a retried notice post can
   * never email the same traveller twice.
   */
  dedupeKey?: string;
  /**
   * Mail class for the per-type expiry policy (0050, consensus B3).
   * Omitted = unclassified = never expires.
   */
  emailType?: EmailType;
}

/** Mail classes the expiry policy knows about (0050). */
export type EmailType = "magic_link" | "password_reset" | "notice" | "contact_form";

/**
 * How long a PENDING email of each type may sit in the queue before
 * it is marked "expired" instead of sent (consensus B3, 2026-12-03).
 * Measured from created_at. null = never expires.
 *
 * - magic_link (72h): the invite moment passes — a fresh resend
 *   revokes the old link anyway, so an older queued invite would
 *   deliver a dead link. 72h covers a long-weekend outage.
 * - password_reset (1h): the reset token's own TTL — after that
 *   the link is guaranteed dead.
 * - notice (7d): trip updates survive a weekend outage without
 *   becoming weeks-old noise.
 * - contact_form (never): inbound client inquiries. Expiring one
 *   turns a recoverable outage into a lost booking lead.
 * Unclassified mail (email_type NULL) never expires.
 */
const EMAIL_TTL_MS: Record<EmailType, number | null> = {
  magic_link: 72 * 60 * 60 * 1000,
  password_reset: 60 * 60 * 1000,
  notice: 7 * 24 * 60 * 60 * 1000,
  contact_form: null,
};

export async function queueEmail(input: QueueEmailInput): Promise<number | null> {
  try {
    const suppressed = await isEmailSuppressed(input.toEmail);
    if (suppressed) {
      console.log(`Email suppressed: ${input.toEmail}`);
      return null;
    }

    const insert = db.insert(emailQueue).values({
      toEmail: input.toEmail,
      subject: input.subject,
      body: input.body,
      status: "pending",
      emailType: input.emailType ?? null,
      attempts: 0,
      dedupeKey: input.dedupeKey ?? null,
    });
    const result = input.dedupeKey
      ? await insert
          .onConflictDoNothing({ target: emailQueue.dedupeKey })
          .returning({ id: emailQueue.id })
      : await insert.returning({ id: emailQueue.id });

    return result[0]?.id ?? null;
  } catch (error) {
    console.error("Failed to queue email:", error);
    return null;
  }
}

export async function queueBulkEmails(
  emails: QueueEmailInput[]
): Promise<number[]> {
  const queuedIds: number[] = [];

  for (const email of emails) {
    const id = await queueEmail(email);
    if (id) {
      queuedIds.push(id);
    }
  }

  return queuedIds;
}

export async function getPendingEmails(limit = 50) {
  try {
    return await db
      .select()
      .from(emailQueue)
      .where(eq(emailQueue.status, "pending"))
      .orderBy(asc(emailQueue.createdAt))
      .limit(limit);
  } catch (error) {
    console.error("Failed to get pending emails:", error);
    return [];
  }
}

export async function claimEmailsForProcessing(limit = 50): Promise<number[]> {
  try {
    // Atomic claim: single UPDATE ... WHERE id IN (SELECT ... LIMIT n) RETURNING id.
    // better-sqlite3 is a synchronous, single-connection driver — all writes
    // serialize at the Node event-loop level regardless of journal mode. Two
    // concurrent callers therefore cannot both claim the same pending row.
    // (Note: this reasoning relies on single-connection serialization, not WAL.
    // If this ever moves behind a connection pool, revisit — a pool would allow
    // true concurrent writes and the atomicity would then depend on the SQL.)
    // The claim also stamps lastAttemptAt: stuck-recovery ages rows by that
    // stamp, so without it a first-attempt email that sat pending >15 min
    // looked "stuck" the instant it was claimed and the next minute's
    // recovery reset it mid-send — a duplicate send (pass4-jobs R1).
    const claimed = await db
      .update(emailQueue)
      .set({ status: "processing", lastAttemptAt: new Date().toISOString() })
      .where(
        inArray(
          emailQueue.id,
          db
            .select({ id: emailQueue.id })
            .from(emailQueue)
            .where(eq(emailQueue.status, "pending"))
            .orderBy(asc(emailQueue.createdAt))
            .limit(limit)
        )
      )
      .returning({ id: emailQueue.id });

    return claimed.map((row) => row.id);
  } catch (error) {
    console.error("Failed to claim emails:", error);
    return [];
  }
}

export async function getEmailsByIds(ids: number[]) {
  if (ids.length === 0) return [];
  try {
    return await db
      .select()
      .from(emailQueue)
      .where(inArray(emailQueue.id, ids));
  } catch (error) {
    console.error("Failed to get emails by IDs:", error);
    return [];
  }
}

// Display list for the queue pages (desktop + /m): oldest 50 failed
// rows. The cap is display-only — retryFailedEmails below does not
// use this and retries every failed row.
export async function getFailedEmails() {
  try {
    return await db
      .select()
      .from(emailQueue)
      .where(eq(emailQueue.status, "failed"))
      .orderBy(asc(emailQueue.createdAt))
      .limit(50);
  } catch (error) {
    console.error("Failed to get failed emails:", error);
    return [];
  }
}

export async function markEmailSent(id: number): Promise<void> {
  try {
    await db
      .update(emailQueue)
      .set({
        status: "sent",
        sentAt: new Date().toISOString(),
      })
      .where(eq(emailQueue.id, id));
  } catch (error) {
    console.error("Failed to mark email sent:", error);
  }
}

export async function markEmailFailed(
  id: number,
  errorMessage: string
): Promise<void> {
  try {
    const email = await db
      .select()
      .from(emailQueue)
      .where(eq(emailQueue.id, id))
      .limit(1);

    if (email.length === 0) return;

    const currentAttempts = email[0].attempts ?? 0;
    const newAttempts = currentAttempts + 1;

    await db
      .update(emailQueue)
      .set({
        status: newAttempts >= MAX_ATTEMPTS ? "failed" : "pending",
        attempts: newAttempts,
        lastAttemptAt: new Date().toISOString(),
        errorMessage,
      })
      .where(eq(emailQueue.id, id));
  } catch (error) {
    console.error("Failed to mark email failed:", error);
  }
}

export async function retryFailedEmails(): Promise<number> {
  try {
    // One atomic update over every failed row: retried mail gets a
    // fresh attempt budget (attempts reset to 0), not just a status
    // flip — otherwise the next failure increments past MAX_ATTEMPTS
    // and the row fails again after a single try. No row cap: "retry
    // all" means all.
    const retried = await db
      .update(emailQueue)
      .set({ status: "pending", attempts: 0, errorMessage: null })
      .where(eq(emailQueue.status, "failed"))
      .returning({ id: emailQueue.id });

    return retried.length;
  } catch (error) {
    console.error("Failed to retry emails:", error);
    return 0;
  }
}

const STUCK_PROCESSING_MS = 15 * 60 * 1000;

function parseDbTime(stamp: string): number {
  // Rows carry two formats: SQLite CURRENT_TIMESTAMP defaults
  // ("YYYY-MM-DD HH:MM:SS", UTC) and ISO strings written by this app.
  const iso = stamp.includes("T") ? stamp : stamp.replace(" ", "T") + "Z";
  return new Date(iso).getTime();
}

/**
 * A send batch takes well under a minute (50 emails max, 500ms pacing plus
 * API time). Anything still "processing" after 15 minutes belongs to a run
 * that died mid-batch — return it to "pending" so it gets retried instead
 * of being stranded forever (previously nothing ever looked at the status
 * again, so a crashed run silently ate those emails).
 */
export async function recoverStuckProcessingEmails(): Promise<number> {
  try {
    const stuck = await db
      .select()
      .from(emailQueue)
      .where(eq(emailQueue.status, "processing"));

    let recovered = 0;
    for (const row of stuck) {
      const stamp = row.lastAttemptAt ?? row.createdAt;
      if (stamp && Date.now() - parseDbTime(stamp) > STUCK_PROCESSING_MS) {
        // Guard on status too: the snapshot above can be stale by the
        // time this runs — another run may have just marked the row
        // sent/failed, and resetting it to pending would re-send it.
        const reset = await db
          .update(emailQueue)
          .set({ status: "pending" })
          .where(
            and(
              eq(emailQueue.id, row.id),
              eq(emailQueue.status, "processing")
            )
          )
          .returning({ id: emailQueue.id });
        recovered += reset.length;
      }
    }
    return recovered;
  } catch (error) {
    console.error("Failed to recover stuck emails:", error);
    return 0;
  }
}

/**
 * Mark stale pending mail "expired" per the per-type TTL policy
 * (consensus B3, 2026-12-03). Runs at the top of every queue
 * processing pass, before claiming, so mail that sat through an
 * outage is never blasted out stale. Expired rows are kept (the
 * outbox shows the count) and cleaned up with sent/failed after
 * 30 days. Contact-form and unclassified mail never expire.
 */
export async function expireStalePendingEmails(
  now: number = Date.now()
): Promise<number> {
  try {
    const pending = await db
      .select()
      .from(emailQueue)
      .where(eq(emailQueue.status, "pending"));

    let expired = 0;
    for (const row of pending) {
      const ttl = row.emailType
        ? EMAIL_TTL_MS[row.emailType as EmailType]
        : undefined;
      if (ttl == null || !row.createdAt) continue;
      if (now - parseDbTime(row.createdAt) <= ttl) continue;
      // Guard on status too, like stuck-recovery: a concurrent run
      // may have just claimed or sent the row.
      const marked = await db
        .update(emailQueue)
        .set({ status: "expired" })
        .where(
          and(eq(emailQueue.id, row.id), eq(emailQueue.status, "pending"))
        )
        .returning({ id: emailQueue.id });
      expired += marked.length;
    }
    return expired;
  } catch (error) {
    console.error("Failed to expire stale emails:", error);
    return 0;
  }
}

export async function getEmailQueueCounts(): Promise<{
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  expired: number;
}> {
  const rows = await db
    .select({ status: emailQueue.status, count: sql<number>`count(*)` })
    .from(emailQueue)
    .groupBy(emailQueue.status);
  const counts = { pending: 0, processing: 0, sent: 0, failed: 0, expired: 0 };
  for (const row of rows) {
    if (row.status && row.status in counts) {
      counts[row.status as keyof typeof counts] = row.count;
    }
  }
  return counts;
}

export async function processEmailQueue(batchSize = 50): Promise<{
  processed: number;
  sent: number;
  failed: number;
  expired: number;
}> {
  // Expire stale pending mail BEFORE claiming (consensus B3): mail
  // that sat through an outage past its type's TTL is marked
  // expired instead of sent late.
  const expired = await expireStalePendingEmails();
  await recoverStuckProcessingEmails();
  const claimedIds = await claimEmailsForProcessing(batchSize);

  if (claimedIds.length === 0) {
    return { processed: 0, sent: 0, failed: 0, expired };
  }

  const emails = await getEmailsByIds(claimedIds);
  let sent = 0;
  let failed = 0;

  for (const email of emails) {
    try {
      await deliverEmail(email);
      await markEmailSent(email.id);
      sent += 1;
    } catch (error) {
      await markEmailFailed(
        email.id,
        error instanceof Error ? error.message : String(error)
      );
      failed += 1;
    }

    await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_MS));
  }

  return {
    processed: emails.length,
    sent,
    failed,
    expired,
  };
}

export async function cleanupProcessedEmails(daysToKeep = 30): Promise<number> {
  try {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
    const cutoffString = cutoffDate.toISOString();

    const result = await db
      .delete(emailQueue)
      .where(
        and(
          or(
            eq(emailQueue.status, "sent"),
            eq(emailQueue.status, "failed"),
            // Expired is terminal like failed (consensus B3) — same
            // 30-day retention.
            eq(emailQueue.status, "expired")
          ),
          lte(emailQueue.createdAt, cutoffString)
        )
      );

    return result.changes ?? 0;
  } catch (error) {
    console.error("Failed to cleanup emails:", error);
    return 0;
  }
}
