import { sqliteTable, text, integer, primaryKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Idempotency keys for the companion app's REST writes (/api/m/*).
 *
 * The phone sends an Idempotency-Key header with every write. The
 * server stores the response under (key, endpoint) so a retry after
 * a timeout replays the original result instead of creating a
 * duplicate. requestHash (SHA-256 of the canonical request body)
 * detects a key reused with a different body. Rows are purged
 * after 7 days.
 */
export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    key: text("key").notNull(),
    endpoint: text("endpoint").notNull(),
    requestHash: text("request_hash"),
    userId: integer("user_id"),
    responseJson: text("response_json"),
    status: integer("status"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.key, table.endpoint] }),
  })
);
