// Post version history + restore (parity fix slice I, 2026-12-01).
//
// Two snapshot writers exist and both are real history:
//  - `post_versions`: written by the /api/m/posts PATCH path before a
//    content write to a PUBLISHED post (throttled 10 min, last 10 kept).
//    Stores title + content only.
//  - `revisions`: written by desktop updatePost on EVERY save. Stores
//    the full post row as JSON in revision_data.
//
// This module merges both into one list (newest first, consecutive
// identical title+content collapsed — a restore snapshots into both
// tables, which would otherwise show as a duplicate pair) and restores
// from either. A restore is a save: it snapshots the current state
// into BOTH tables first (forced, no throttle — so the restore itself
// can be undone), then applies the version's title + content under
// the same expectedRevision check every other writer uses.
//
// Only title + content are restored. Status, slug, excerpt, tags and
// links stay as they are — putting back old words must never silently
// unpublish a post or move its address.
//
// A restore onto a SCHEDULED post is held to the same readiness bar
// as scheduling itself (bug-hunt pass4-seams R7): the version being
// put back must carry a title, words, and every required section
// (its own requiredSections snapshot governs — the snapshot rides
// along with the restored content). A not-ready version is refused
// before anything is written, mirroring the /m scheduled-edit guard
// (pass1-booking R4). Restores onto drafts and published posts keep
// the old behaviour — only a live schedule needs the guard.

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions, revisions, templates } from "@/drizzle/schema";
import { envelopeFromContent } from "@/lib/blocks/validate";
import { resolveTemplateFromRows } from "@/lib/blocks/template-store";
import {
  missingPublishSections,
  postContentHasWords,
} from "@/lib/posts/readiness";
import type { Template } from "@/types/blocks";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type PostVersionSource = "post_versions" | "revisions";

export interface PostVersionListItem {
  source: PostVersionSource;
  id: number;
  title: string;
  createdAt: string;
  /** Plain-words label, e.g. "Tuesday 3:12 pm". */
  whenLabel: string;
  /** Rough word count of the version's writing. */
  wordCount: number;
  /** True when this version matches what the post says right now. */
  isCurrent: boolean;
  /** True when the version's title differs from the post's title now. */
  titleDiffers: boolean;
}

export interface PostVersionDetail {
  source: PostVersionSource;
  id: number;
  title: string;
  content: string;
  createdAt: string;
  whenLabel: string;
}

export class VersionRestoreError extends Error {
  constructor(
    public code: "not_found" | "stale" | "bad_version" | "not_ready",
    message: string,
    public currentRevision?: number
  ) {
    super(message);
    this.name = "VersionRestoreError";
  }
}

const VERSION_KEEP = 10;

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * post_versions stores ISO timestamps; revisions stores SQLite
 * CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC). Parse both to epoch
 * ms for sorting; unparseable values sort oldest.
 */
export function parseVersionTimestamp(value: string | null | undefined): number {
  if (!value) return 0;
  // SQLite CURRENT_TIMESTAMP has no zone marker and is UTC — check
  // for it first, because Date.parse would read it as local time.
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) {
    const sqlite = Date.parse(`${value.replace(" ", "T")}Z`);
    return Number.isNaN(sqlite) ? 0 : sqlite;
  }
  const direct = Date.parse(value);
  return Number.isNaN(direct) ? 0 : direct;
}

/**
 * Plain-words "when" for a version: "Today 3:12 pm", "Yesterday
 * 3:12 pm", "Tuesday 3:12 pm" within the week, else "Nov 24,
 * 3:12 pm" (with the year when it is not this year).
 */
export function formatVersionWhen(
  value: string | null | undefined,
  now: Date = new Date()
): string {
  const ms = parseVersionTimestamp(value);
  if (!ms) return "Earlier";
  const d = new Date(ms);
  const time = d
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .toLowerCase();

  const startOfDay = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);

  if (dayDiff === 0) return `Today ${time}`;
  if (dayDiff === 1) return `Yesterday ${time}`;
  if (dayDiff > 1 && dayDiff < 7) {
    return `${d.toLocaleDateString("en-US", { weekday: "long" })} ${time}`;
  }
  const date = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
  return `${date}, ${time}`;
}

/** Rough word count: every string value in the block envelope. */
export function countWordsInContent(content: string): number {
  const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
  try {
    const parsed: unknown = JSON.parse(content);
    let total = 0;
    const walk = (node: unknown): void => {
      if (typeof node === "string") {
        total += words(node);
      } else if (Array.isArray(node)) {
        node.forEach(walk);
      } else if (node && typeof node === "object") {
        Object.values(node).forEach(walk);
      }
    };
    walk(parsed);
    return total;
  } catch {
    return words(content);
  }
}

interface RawVersion {
  source: PostVersionSource;
  id: number;
  title: string;
  content: string;
  createdAt: string;
}

function parseRevisionRow(row: {
  id: number;
  revisionData: string;
  createdAt: string | null;
}): RawVersion | null {
  try {
    const data = JSON.parse(row.revisionData) as {
      title?: unknown;
      content?: unknown;
    };
    if (typeof data.title !== "string" || typeof data.content !== "string") {
      return null;
    }
    return {
      source: "revisions",
      id: row.id,
      title: data.title,
      content: data.content,
      createdAt: row.createdAt ?? "",
    };
  } catch {
    return null;
  }
}

/**
 * Every saved version of a post, newest first, from both snapshot
 * tables. Consecutive entries with identical title + content are
 * collapsed to the newest (a restore writes the same snapshot to
 * both tables). Returns null when the post does not exist.
 */
export async function listPostVersions(
  postId: number
): Promise<PostVersionListItem[] | null> {
  const post = await db
    .select()
    .from(posts)
    .where(eq(posts.id, postId))
    .limit(1);
  const current = post[0];
  if (!current || current.deletedAt) return null;

  const [pvRows, revRows] = await Promise.all([
    db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, postId))
      .orderBy(desc(postVersions.id)),
    db
      .select()
      .from(revisions)
      .where(
        and(eq(revisions.contentType, "post"), eq(revisions.contentId, postId))
      )
      .orderBy(desc(revisions.id)),
  ]);

  const raw: RawVersion[] = [
    ...pvRows.map((r) => ({
      source: "post_versions" as const,
      id: r.id,
      title: r.title,
      content: r.content,
      createdAt: r.createdAt,
    })),
    ...revRows
      .map(parseRevisionRow)
      .filter((r): r is RawVersion => r !== null),
  ];

  raw.sort((a, b) => {
    const byTime = parseVersionTimestamp(b.createdAt) - parseVersionTimestamp(a.createdAt);
    if (byTime !== 0) return byTime;
    return b.id - a.id;
  });

  const items: PostVersionListItem[] = [];
  for (const v of raw) {
    const prev = items[items.length - 1];
    if (prev) {
      const prevRaw = raw.find((r) => r.source === prev.source && r.id === prev.id);
      if (prevRaw && prevRaw.title === v.title && prevRaw.content === v.content) {
        continue;
      }
    }
    items.push({
      source: v.source,
      id: v.id,
      title: v.title,
      createdAt: v.createdAt,
      whenLabel: formatVersionWhen(v.createdAt),
      wordCount: countWordsInContent(v.content),
      isCurrent: v.title === current.title && v.content === current.content,
      titleDiffers: v.title !== current.title,
    });
  }
  return items;
}

/** One version's full title + content, for preview. Null if gone. */
export async function getPostVersion(
  postId: number,
  source: PostVersionSource,
  versionId: number
): Promise<PostVersionDetail | null> {
  if (source === "post_versions") {
    const rows = await db
      .select()
      .from(postVersions)
      .where(
        and(eq(postVersions.id, versionId), eq(postVersions.postId, postId))
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      source,
      id: row.id,
      title: row.title,
      content: row.content,
      createdAt: row.createdAt,
      whenLabel: formatVersionWhen(row.createdAt),
    };
  }
  const rows = await db
    .select()
    .from(revisions)
    .where(
      and(
        eq(revisions.id, versionId),
        eq(revisions.contentType, "post"),
        eq(revisions.contentId, postId)
      )
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const parsed = parseRevisionRow(row);
  if (!parsed) return null;
  return {
    source,
    id: parsed.id,
    title: parsed.title,
    content: parsed.content,
    createdAt: parsed.createdAt,
    whenLabel: formatVersionWhen(parsed.createdAt),
  };
}

function loadVersionTx(
  tx: Tx,
  postId: number,
  source: PostVersionSource,
  versionId: number
): { title: string; content: string; createdAt: string } {
  if (source === "post_versions") {
    const row = tx
      .select()
      .from(postVersions)
      .where(
        and(eq(postVersions.id, versionId), eq(postVersions.postId, postId))
      )
      .get();
    if (!row) {
      throw new VersionRestoreError("bad_version", "That version is gone.");
    }
    return { title: row.title, content: row.content, createdAt: row.createdAt };
  }
  const row = tx
    .select()
    .from(revisions)
    .where(
      and(
        eq(revisions.id, versionId),
        eq(revisions.contentType, "post"),
        eq(revisions.contentId, postId)
      )
    )
    .get();
  const parsed = row ? parseRevisionRow(row) : null;
  if (!parsed) {
    throw new VersionRestoreError("bad_version", "That version is gone.");
  }
  return {
    title: parsed.title,
    content: parsed.content,
    createdAt: parsed.createdAt,
  };
}

/**
 * The current template for restored content WITHOUT a
 * required-section snapshot (pass4-seams R6 fallback — today's
 * desktop behaviour, same rule as the phone composites). Returns
 * null when the content carries a snapshot (the snapshot governs)
 * or is not block-shaped. Resolved synchronously inside the
 * transaction from the templates table + starters.
 */
function fallbackTemplateFor(tx: Tx, content: string): Template | null {
  const env = envelopeFromContent(content);
  if (!env || env.requiredSections) return null;
  const rows = tx
    .select()
    .from(templates)
    .where(eq(templates.contentType, "post"))
    .all();
  return resolveTemplateFromRows(rows, env.templateId);
}

/**
 * Refuse a restore that would leave a scheduled post
 * unpublishable (pass4-seams R7). Same bar and same plain words as
 * the /m scheduled-edit guard: title + words + required sections,
 * validated against the RESTORED content (its snapshot rides
 * along). Runs before any snapshot write, so a refusal writes
 * nothing.
 */
function assertScheduledRestoreReady(
  tx: Tx,
  version: { title: string; content: string }
): void {
  if (!version.title.trim() || !postContentHasWords(version.content)) {
    throw new VersionRestoreError(
      "not_ready",
      "This post is scheduled to go live. It needs words before it can publish."
    );
  }
  const missing = missingPublishSections(
    version.content,
    fallbackTemplateFor(tx, version.content)
  );
  if (missing.length > 0) {
    throw new VersionRestoreError(
      "not_ready",
      `This post is scheduled to go live. It still needs: ${missing.join(", ")} before it can publish.`
    );
  }
}

/**
 * Restore one version inside a caller-owned transaction (the /api/m
 * idempotency wrapper owns one; restorePostVersion below opens its
 * own for the desktop action). Snapshots the current title + content
 * into both tables first — forced, no throttle — so the restore can
 * itself be undone from the same list.
 */
export function restorePostVersionTx(
  tx: Tx,
  postId: number,
  source: PostVersionSource,
  versionId: number,
  expectedRevision: number
): { revision: number; title: string; slug: string; status: string; whenLabel: string } {
  const row = tx.select().from(posts).where(eq(posts.id, postId)).get();
  if (!row || row.deletedAt) {
    throw new VersionRestoreError("not_found", "That post is gone.");
  }
  if (row.revision !== expectedRevision) {
    throw new VersionRestoreError(
      "stale",
      "This post changed on another device.",
      row.revision
    );
  }

  const version = loadVersionTx(tx, postId, source, versionId);

  // A live schedule keeps its readiness (pass4-seams R7): refuse a
  // version that could not publish, before anything is written.
  if (row.status === "scheduled") {
    assertScheduledRestoreReady(tx, version);
  }

  // Snapshot current state first (both tables, forced).
  tx.insert(postVersions)
    .values({
      postId: row.id,
      title: row.title,
      content: row.content,
      createdAt: nowIso(),
    })
    .run();
  tx.run(
    sql`DELETE FROM post_versions WHERE post_id = ${row.id} AND id NOT IN (SELECT id FROM post_versions WHERE post_id = ${row.id} ORDER BY id DESC LIMIT ${VERSION_KEEP})`
  );
  tx.insert(revisions)
    .values({
      contentType: "post",
      contentId: row.id,
      revisionData: JSON.stringify(row),
    })
    .run();

  const result = tx
    .update(posts)
    .set({
      title: version.title,
      content: version.content,
      revision: expectedRevision + 1,
      updatedAt: nowIso(),
    })
    .where(
      and(
        eq(posts.id, row.id),
        eq(posts.revision, expectedRevision),
        isNull(posts.deletedAt)
      )
    )
    .run();
  if (result.changes !== 1) {
    const fresh = tx.select().from(posts).where(eq(posts.id, row.id)).get();
    if (!fresh || fresh.deletedAt) {
      throw new VersionRestoreError("not_found", "That post is gone.");
    }
    throw new VersionRestoreError(
      "stale",
      "This post changed on another device.",
      fresh.revision
    );
  }

  return {
    revision: expectedRevision + 1,
    title: version.title,
    slug: row.slug,
    status: row.status ?? "draft",
    whenLabel: formatVersionWhen(version.createdAt),
  };
}

/** Desktop-action wrapper: restore in its own immediate transaction. */
export function restorePostVersion(
  postId: number,
  source: PostVersionSource,
  versionId: number,
  expectedRevision: number
): { revision: number; title: string; slug: string; status: string; whenLabel: string } {
  return db.transaction(
    (tx) => restorePostVersionTx(tx, postId, source, versionId, expectedRevision),
    { behavior: "immediate" }
  );
}
