import { sqliteTable, text, primaryKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Idempotency keys for composite write endpoints (companion plan,
 * 2026-11-29). Written inside the same transaction as the mutation;
 * a replayed request with the same key + endpoint returns the stored
 * response instead of applying twice. No writer uses it yet — the
 * phone builder's /api/m/* composites are the first consumers.
 */
export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    key: text("key").notNull(),
    endpoint: text("endpoint").notNull(),
    responseJson: text("response_json"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.key, table.endpoint] }),
  })
);
