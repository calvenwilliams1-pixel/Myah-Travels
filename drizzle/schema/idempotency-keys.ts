import { sqliteTable, text, integer, primaryKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Idempotency keys for the companion app's REST writes (/api/m/*).
 *
 * The phone sends an Idempotency-Key header with every write. The
 * server stores the response under (key, endpoint, user) so a retry
 * after a timeout replays the original result instead of creating a
 * duplicate. Keys are scoped per user (Risky fix #10, 2026-12-02,
 * bug-hunt pass1-r1 R15): the same key from a different admin is an
 * independent execution, never a replay of the first admin's result
 * (and never a cross-user 409). requestHash (SHA-256 of the canonical
 * request body) detects a key reused with a different body. Rows are
 * purged after 7 days.
 *
 * Claim rows (Risky fix #11, 2026-12-02, pass1-r1 R10): the async
 * upload routes insert the row FIRST with status/response NULL to
 * claim the key, then fill both in on success (or delete the row
 * on failure). A row with status NULL therefore means "execution
 * in progress" — never a completed result. Completed rows always
 * carry a 2xx status. See lib/mobile-api/idempotency-claim.ts.
 */
export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    key: text("key").notNull(),
    endpoint: text("endpoint").notNull(),
    requestHash: text("request_hash"),
    userId: integer("user_id").notNull(),
    responseJson: text("response_json"),
    status: integer("status"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.key, table.endpoint, table.userId] }),
  })
);
