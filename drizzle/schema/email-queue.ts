import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const emailQueue = sqliteTable(
  "email_queue",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").default("pending"),
    // Mail class for the per-type expiry policy (0050, consensus B3):
    // magic_link | password_reset | notice | contact_form. NULL =
    // unclassified (legacy rows, admin test mail) — never expires.
    emailType: text("email_type"),
    attempts: integer("attempts").default(0),
    lastAttemptAt: text("last_attempt_at"),
    errorMessage: text("error_message"),
    // Optional idempotency key for queueing (0043). Unique when set —
    // a retried notice post can never queue the same traveller email
    // twice. NULL (all ordinary mail) never collides.
    dedupeKey: text("dedupe_key"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    sentAt: text("sent_at"),
  },
  (table) => ({
    idxEmailQueueStatusCreatedAt: index("idx_email_queue_status_created_at").on(table.status, table.createdAt),
    idxEmailQueueDedupeKey: uniqueIndex("idx_email_queue_dedupe_key").on(table.dedupeKey),
  })
);
