// Restore (un-delete) a post — one implementation shared by the
// /m composite (lib/mobile-api/posts.ts) and the desktop Deleted-tab
// action (app/admin/(dashboard)/posts/actions.ts), so both surfaces
// make the same call about a lapsed schedule (bug-hunt
// pass1-booking R3).
//
// A scheduled post deleted before its time and restored after it
// must NOT come back armed: the per-minute publish job
// (lib/jobs publishScheduledPosts) would flip it live within a
// minute, with no warning. So when the schedule has lapsed — the
// time passed while deleted, or there is no readable time at all —
// the post comes back as a plain draft with the schedule cleared.
// That is the safe state; it can be re-scheduled deliberately. A
// schedule still in the future restores verbatim, as do draft,
// published, and hidden posts.
//
// This is un-delete, not version restore: restorePostVersionTx
// (lib/posts/versions.ts) deliberately preserves status +
// scheduledAt and is untouched.

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts } from "@/drizzle/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

export type RestoreDeletedPostResult =
  | { outcome: "missing" }
  | { outcome: "not_deleted"; revision: number }
  | { outcome: "restored"; revision: number; scheduleLapsed: boolean };

/**
 * True when a scheduled post's time can no longer be honoured:
 * missing, unreadable, or already past (the job publishes on
 * scheduledAt <= now, so equality counts as lapsed).
 */
function scheduleLapsed(
  status: string | null,
  scheduledAt: string | null,
  nowMs: number
): boolean {
  if (status !== "scheduled") return false;
  if (!scheduledAt) return true;
  const t = Date.parse(scheduledAt);
  return Number.isNaN(t) || t <= nowMs;
}

export function restoreDeletedPost(
  exec: Exec,
  id: number
): RestoreDeletedPostResult {
  const row = exec.select().from(posts).where(eq(posts.id, id)).get();
  if (!row) return { outcome: "missing" };
  if (!row.deletedAt) return { outcome: "not_deleted", revision: row.revision };

  const now = new Date();
  const lapsed = scheduleLapsed(row.status, row.scheduledAt, now.getTime());

  // No slug re-check needed: the unique index covers soft-deleted
  // rows, so the slug was never freed while tombstoned.
  const patch: Partial<typeof posts.$inferInsert> = {
    deletedAt: null,
    revision: row.revision + 1,
    updatedAt: now.toISOString(),
  };
  if (lapsed) {
    patch.status = "draft";
    patch.scheduledAt = null;
  }

  const result = exec.update(posts).set(patch).where(eq(posts.id, id)).run();
  if (result.changes !== 1) {
    throw new Error(`restoreDeletedPost: update matched no row for post ${id}`);
  }
  return {
    outcome: "restored",
    revision: row.revision + 1,
    scheduleLapsed: lapsed,
  };
}
