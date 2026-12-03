import { db } from "@/lib/db";
import { emailQueue, portalMagicLinks, portalSessions, posts, guides, reviews, clients, media, portalMembers, portalNotices, portalDocuments, portalFaqs } from "@/drizzle/schema";
import { eq, and, inArray, isNull, isNotNull, lte, or, sql } from "drizzle-orm";
import { processEmailQueue } from "@/lib/email";
import { postReadyToPublish } from "@/lib/posts/readiness";
import { logActivity } from "@/lib/logging";

export async function runEmailProcessor(batchSize = 50) {
  console.log("Processing email queue...");
  const result = await processEmailQueue(batchSize);
  console.log(`Email queue: ${result.processed} processed, ${result.sent} sent, ${result.failed} failed`);
  return result;
}

export async function cleanupExpiredMagicLinks() {
  // Links are reusable until expiry (2026-11-22), so purge keys off
  // expiresAt alone: a link goes once it has been expired for 90 days,
  // whether or not it was ever used. (The old usedAt-based clause could
  // delete a still-valid link 90 days after its first click.)
  const cutoff90 = new Date();
  cutoff90.setDate(cutoff90.getDate() - 90);

  const result = await db.delete(portalMagicLinks)
    .where(lte(portalMagicLinks.expiresAt, cutoff90.toISOString()));
  return result.changes ?? 0;
}

export async function cleanupExpiredPortalSessions() {
  const result = await db.delete(portalSessions)
    .where(lte(portalSessions.expiresAt, new Date().toISOString()));
  return result.changes ?? 0;
}

export async function cleanupProcessedEmails(daysToKeep = 30) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysToKeep);

  const result = await db.delete(emailQueue)
    .where(and(
      lte(emailQueue.createdAt, cutoff.toISOString()),
      // Expired is terminal like failed (consensus B3) — same
      // retention. (lib/email carries a twin of this function;
      // keep the status list in sync.)
      or(
        eq(emailQueue.status, "sent"),
        eq(emailQueue.status, "failed"),
        eq(emailQueue.status, "expired")
      )
    ));
  return result.changes ?? 0;
}

export interface PurgeSoftDeletedResult {
  total: number;
  perTable: Record<string, number>;
}

/**
 * Hard-delete rows soft-deleted more than `daysToKeep` ago
 * (consensus C1, 2026-12-03 — scheduled at 365 days via
 * runScheduledDailyCleanup). DB rows only: this NEVER unlinks
 * files — the orphan sweep (npm run sweep-orphans) stays the only
 * file-deleting path, so a purged media row can never take a
 * still-referenced file with it. Deletes are batched (id-subquery
 * loop) so a first purge after a year of accumulation stays gentle
 * on the single-writer SQLite DB, and each table is isolated: one
 * table's failure (e.g. an unexpected FK) logs and moves on
 * instead of aborting the rest. FK cascades on these tables are
 * all subordinate rows (tags, sessions, links, views,
 * attachments) — verified 2026-12-03; no live business children
 * hang off any of them. `dryRun` counts without deleting.
 */
export async function purgeSoftDeletedRecords(
  daysToKeep = 90,
  options?: { dryRun?: boolean; batchLimit?: number }
): Promise<PurgeSoftDeletedResult> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysToKeep);
  const cutoffString = cutoff.toISOString();
  const dryRun = options?.dryRun ?? false;
  const batchLimit = options?.batchLimit ?? 500;

  const targets = [
    { name: "posts", table: posts },
    { name: "guides", table: guides },
    { name: "reviews", table: reviews },
    { name: "clients", table: clients },
    { name: "media", table: media },
    { name: "portalMembers", table: portalMembers },
    { name: "portalNotices", table: portalNotices },
    { name: "portalDocuments", table: portalDocuments },
    { name: "portalFaqs", table: portalFaqs },
  ] as const;

  const perTable: Record<string, number> = {};
  let total = 0;

  for (const { name, table } of targets) {
    try {
      const eligible = and(
        isNotNull(table.deletedAt),
        lte(table.deletedAt, cutoffString)
      );
      if (dryRun) {
        const rows = await db
          .select({ count: sql<number>`count(*)` })
          .from(table)
          .where(eligible);
        perTable[name] = rows[0]?.count ?? 0;
      } else {
        let deleted = 0;
        for (;;) {
          const ids = db
            .select({ id: table.id })
            .from(table)
            .where(eligible)
            .limit(batchLimit);
          const result = await db.delete(table).where(inArray(table.id, ids));
          const changes = result.changes ?? 0;
          deleted += changes;
          if (changes < batchLimit) break;
        }
        perTable[name] = deleted;
      }
      total += perTable[name];
    } catch (err) {
      console.error(`purgeSoftDeletedRecords: ${name} failed:`, err);
      perTable[name] = 0;
    }
  }

  return { total, perTable };
}

/**
 * DELIBERATELY UNWIRED (consensus C1, 2026-12-03): auto-anonymizing
 * inactive clients is irreversible PII destruction. Travel clients
 * commonly return after 2–3 years, and business-record retention
 * obligations (CRA generally 6 years) make the window a policy
 * decision for Cal, not a cron default. Do NOT schedule this. If
 * anonymization is ever wanted, it should be a deliberate,
 * previewed per-client action.
 */
export async function anonymizeInactiveClients(yearsToKeep = 2) {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - yearsToKeep);

  const result = await db.update(clients)
    .set({
      fullName: "Anonymized Client",
      phone: null,
      email: null,
      customStatement: null,
      notes: null,
      consentIp: null,
      isAnonymized: true,
      anonymizedAt: new Date().toISOString(),
    })
    .where(and(
      eq(clients.isAnonymized, false),
      isNull(clients.deletedAt),
      lte(clients.createdAt, cutoff.toISOString())
    ));

  return result.changes ?? 0;
}

export async function runDailyCleanup() {
  console.log("Running daily cleanup...");
  
  const magicLinksDeleted = await cleanupExpiredMagicLinks();
  console.log(`Expired magic links deleted: ${magicLinksDeleted}`);

  const sessionsDeleted = await cleanupExpiredPortalSessions();
  console.log(`Expired portal sessions deleted: ${sessionsDeleted}`);

  const emailsDeleted = await cleanupProcessedEmails();
  console.log(`Processed emails deleted: ${emailsDeleted}`);

  const recordsPurged = await purgeSoftDeletedRecords(365);
  console.log(`Soft-deleted records purged: ${recordsPurged.total}`);

  return { magicLinksDeleted, sessionsDeleted, emailsDeleted, recordsPurged: recordsPurged.total };
}

export async function runWeeklyCleanup() {
  console.log("Running weekly cleanup...");

  // Deliberately does NOT anonymize inactive clients (consensus
  // C1, 2026-12-03): anonymizeInactiveClients stays unwired — see
  // the note on that function. This bundle is a no-op until a
  // weekly job earns its place.
  return { clientsAnonymized: 0 };
}

export async function publishScheduledPosts() {
  const now = new Date().toISOString();

  // Synchronous transaction (parity slice B): better-sqlite3
  // rejects async transaction callbacks ("Transaction function
  // cannot return a promise"), so the previous async form could
  // never have run — the job was broken as well as uncalled.
  const result = db.transaction((tx) => {
    // Slugs of the posts about to go live, so the caller can
    // revalidate their public pages (parity slice B).
    const due = tx
      .select({ id: posts.id, slug: posts.slug, title: posts.title, content: posts.content })
      .from(posts)
      .where(and(
        eq(posts.status, "scheduled"),
        isNull(posts.deletedAt),
        isNotNull(posts.scheduledAt),
        lte(posts.scheduledAt, now)
      ))
      .all();

    // Re-validate readiness before publishing (bug-hunt
    // pass1-booking R4): scheduling checked title + words at
    // schedule time, but a post emptied afterwards must not go
    // live empty. postReadyToPublish also enforces the post's
    // required-section snapshot (pass4-seams R6) — no template is
    // passed, so legacy posts without a snapshot keep the
    // title + words bar. A due post that fails stays scheduled —
    // fix the words and the next tick publishes it. Never deleted,
    // never silently published.
    const ready = due.filter((p) => postReadyToPublish(p));
    const skipped = due.length - ready.length;
    if (skipped > 0) {
      console.log(`Scheduled posts skipped (not ready to publish): ${skipped}`);
    }

    // scheduledAt is cleared on publish (bug-hunt pass1-booking R3):
    // a published row must not keep its past schedule time, or a
    // later unpublish/restore cycle can re-arm the job on stale data.
    let postChanges = 0;
    if (ready.length > 0) {
      const postResult = tx.update(posts)
        .set({ status: "published", publishedAt: now, scheduledAt: null, revision: sql`${posts.revision} + 1` })
        .where(and(
          inArray(posts.id, ready.map((p) => p.id)),
          eq(posts.status, "scheduled"),
          isNull(posts.deletedAt),
          isNotNull(posts.scheduledAt),
          lte(posts.scheduledAt, now)
        ))
        .run();
      postChanges = postResult.changes ?? 0;
    }

    const dueGuides = tx
      .select({ id: guides.id, title: guides.title })
      .from(guides)
      .where(and(
        eq(guides.status, "scheduled"),
        isNull(guides.deletedAt),
        isNotNull(guides.scheduledAt),
        lte(guides.scheduledAt, now)
      ))
      .all();

    const guideResult = tx.update(guides)
      .set({ status: "published", publishedAt: now, scheduledAt: null })
      .where(and(
        eq(guides.status, "scheduled"),
        isNull(guides.deletedAt),
        isNotNull(guides.scheduledAt),
        lte(guides.scheduledAt, now)
      ))
      .run();

    const dueReviews = tx
      .select({ id: reviews.id, title: reviews.title })
      .from(reviews)
      .where(and(
        eq(reviews.status, "scheduled"),
        isNull(reviews.deletedAt),
        isNotNull(reviews.scheduledAt),
        lte(reviews.scheduledAt, now)
      ))
      .all();

    const reviewResult = tx.update(reviews)
      .set({ status: "published", publishedAt: now, scheduledAt: null })
      .where(and(
        eq(reviews.status, "scheduled"),
        isNull(reviews.deletedAt),
        isNotNull(reviews.scheduledAt),
        lte(reviews.scheduledAt, now)
      ))
      .run();

    const total = postChanges + (guideResult.changes ?? 0) + (reviewResult.changes ?? 0);
    console.log(`Scheduled posts published: ${total}`);
    return {
      total,
      postSlugs: ready.map((d) => d.slug),
      publishedPosts: postChanges === ready.length ? ready : [],
      publishedGuides:
        (guideResult.changes ?? 0) === dueGuides.length ? dueGuides : [],
      publishedReviews:
        (reviewResult.changes ?? 0) === dueReviews.length ? dueReviews : [],
    };
  });

  // Activity rows for the feed (Risky fix #47): written after
  // the publish transaction commits, best-effort like every
  // other logActivity — a logging hiccup can never unpublish.
  for (const p of result.publishedPosts) {
    await logActivity({
      userId: null,
      actionType: "publish",
      entityType: "post",
      entityId: p.id,
      details: JSON.stringify({ via: "scheduled", label: p.title }),
    });
  }
  for (const g of result.publishedGuides) {
    await logActivity({
      userId: null,
      actionType: "publish",
      entityType: "guide",
      entityId: g.id,
      details: JSON.stringify({ via: "scheduled", label: g.title }),
    });
  }
  for (const r of result.publishedReviews) {
    await logActivity({
      userId: null,
      actionType: "publish",
      entityType: "review",
      entityId: r.id,
      details: JSON.stringify({ via: "scheduled", label: r.title }),
    });
  }

  return { total: result.total, postSlugs: result.postSlugs };
}
