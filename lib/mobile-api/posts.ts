// Mobile post builder composites (/api/m/posts, migration 0042).
//
// Same write discipline as the itinerary composites: the route wraps
// these in withIdempotency (one synchronous transaction, response
// stored for replay). Content safety rules live here:
//
//  - The phone sends a TipTap doc, never raw posts.content. The
//    server rebuilds the block envelope (lib/posts/mobile-content),
//    so block structure can't be corrupted from the phone.
//  - Docs are schema-sanitized (parse→serialize through the shared
//    extension set) before storage; unknown nodes/marks are rejected.
//  - Every write is revision-checked (expectedRevision) with an
//    atomic UPDATE ... WHERE id=? AND revision=?.
//  - Before a content write, the previous title+content are
//    snapshotted to post_versions (≤1 per 10 min, last 10 kept) —
//    for drafts and scheduled posts too, not just published ones
//    (bug-hunt pass4-seams R7: phone-only posts had no version
//    history at all; desktop snapshots every save into revisions).

import { and, desc, eq, isNotNull, isNull, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { posts, postTags, postVersions, revisions, tags, templates } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { generateSlug, normaliseTagName } from "@/lib/content";
import { cleanSocialUrl } from "@/lib/social";
import { buildPublicUrl } from "@/lib/media/url";
import {
  PhotoPathSchema,
  photoBasePath,
} from "@/lib/itinerary-photos-shared";
import {
  applyPhonePatch,
  assertPreserved,
  assertTemplatePreserved,
  autoExcerpt,
  classifyForPhone,
  createMobilePostContent,
  featuredThumb320,
  isRoundTripStable,
  parseMobilePostContent,
  sanitizeDoc,
  validateBlockMove,
  validateBlockRemoval,
  type AppliedPhonePatch,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import { getBlockDefinition, isBlockDataEmpty } from "@/lib/blocks/registry";
import { isEditablePhoneBlockType, BLOCK_LIMITS } from "@/lib/blocks/limits";
import {
  buildRestoreHistory,
  prepareBlockAdds,
  prepareBlockPatches,
  prepareRestoredBlocks,
  type BlockAddInput,
  type BlockPatchInput,
  type PreparedBlockAdd,
  type PreparedBlockPatch,
  type PreparedRestore,
  type RestoreHistory,
} from "@/lib/blocks/schemas";
import type { BlockData, Template } from "@/types/blocks";
import {
  getEditorTemplates,
  resolveTemplateFromRows,
} from "@/lib/blocks/template-store";
import { envelopeFromContent } from "@/lib/blocks/validate";
import { restoreDeletedPost } from "@/lib/posts/restore";
import {
  missingPublishSections,
  postContentHasWords,
} from "@/lib/posts/readiness";
import { logTxActivity, type ActivityActor } from "@/lib/logging";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PostRow = typeof posts.$inferSelect;

const GENERIC = "Something went wrong. Please try again.";
const MAX_DOC_BYTES = 1_000_000;
const VERSION_THROTTLE_MS = 10 * 60 * 1000;
const VERSION_KEEP = 10;

function nowIso(): string {
  return new Date().toISOString();
}

function staleError(row: PostRow): MobileApiError {
  return new MobileApiError(
    409,
    "stale_edit",
    "This post changed on another device.",
    {
      currentRevision: String(row.revision),
      currentUpdatedAt: row.updatedAt ?? "",
    }
  );
}

function loadPost(tx: Tx, id: number): PostRow {
  const row = tx.select().from(posts).where(eq(posts.id, id)).get();
  if (!row || row.deletedAt) {
    throw new MobileApiError(404, "not_found", "That post is gone.");
  }
  return row;
}

function checkRevision(row: PostRow, expectedRevision: number): void {
  if (row.revision !== expectedRevision) {
    throw staleError(row);
  }
}

/** Atomic revision-checked update; 0 changed rows = lost race → 409. */
function applyUpdate(
  tx: Tx,
  row: PostRow,
  expectedRevision: number,
  patch: Partial<PostRow>
): PostRow {
  const result = tx
    .update(posts)
    .set({ ...patch, revision: expectedRevision + 1, updatedAt: nowIso() })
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
      throw new MobileApiError(404, "not_found", "That post is gone.");
    }
    throw staleError(fresh);
  }
  return tx.select().from(posts).where(eq(posts.id, row.id)).get()!;
}

/**
 * Snapshot the pre-write title+content into post_versions so the
 * edit can be undone from the version list. Every status snapshots
 * (pass4-seams R7 — drafts and scheduled posts included, matching
 * desktop's every-save history); the phone's established guards
 * stay: identical content writes nothing, at most one snapshot per
 * 10 minutes (phone autosave would otherwise flood the list), last
 * 10 kept.
 */
function snapshotPostVersion(tx: Tx, row: PostRow, newContent: string): void {
  if (newContent === row.content) return;
  const latest = tx
    .select({ createdAt: postVersions.createdAt })
    .from(postVersions)
    .where(eq(postVersions.postId, row.id))
    .orderBy(desc(postVersions.id))
    .limit(1)
    .get();
  if (
    latest &&
    Date.now() - new Date(latest.createdAt).getTime() < VERSION_THROTTLE_MS
  ) {
    return;
  }
  tx.insert(postVersions)
    .values({
      postId: row.id,
      title: row.title,
      content: row.content,
      createdAt: nowIso(),
    })
    .run();
  // Keep the last N snapshots per post.
  tx.run(
    sql`DELETE FROM post_versions WHERE post_id = ${row.id} AND id NOT IN (SELECT id FROM post_versions WHERE post_id = ${row.id} ORDER BY id DESC LIMIT ${VERSION_KEEP})`
  );
}

/**
 * Saved-version history for restore proof (bug-hunt
 * pass1-itinerary R4): every post_versions snapshot (≤10 kept)
 * plus the newest desktop revisions, parsed into the block ids
 * this post provably held and the largest block counts it ever
 * had. Loaded only when a patch restores blocks.
 */
function loadRestoreHistory(tx: Tx, postId: number): RestoreHistory {
  const contents: string[] = [];
  const snapshots = tx
    .select({ content: postVersions.content })
    .from(postVersions)
    .where(eq(postVersions.postId, postId))
    .orderBy(desc(postVersions.id))
    .all();
  for (const row of snapshots) contents.push(row.content);
  const revs = tx
    .select({ revisionData: revisions.revisionData })
    .from(revisions)
    .where(
      and(eq(revisions.contentType, "post"), eq(revisions.contentId, postId))
    )
    .orderBy(desc(revisions.id))
    .limit(50)
    .all();
  for (const row of revs) {
    try {
      const data = JSON.parse(row.revisionData) as { content?: unknown };
      if (typeof data.content === "string") contents.push(data.content);
    } catch {
      // Unparseable revision rows prove nothing; skip them.
    }
  }
  return buildRestoreHistory(contents);
}

// ---------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------

export interface MobilePostListItem {
  id: number;
  title: string;
  slug: string;
  status: string;
  excerpt: string | null;
  featuredImage: string | null;
  thumb320: string | null;
  updatedAt: string | null;
  publishedAt: string | null;
  scheduledAt: string | null;
  deletedAt: string | null;
  revision: number;
}

function listItem(row: PostRow): MobilePostListItem {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    status: row.status ?? "draft",
    excerpt: row.excerpt,
    featuredImage: row.featuredImage,
    thumb320: featuredThumb320(row.featuredImage),
    updatedAt: row.updatedAt,
    publishedAt: row.publishedAt,
    scheduledAt: row.scheduledAt,
    deletedAt: row.deletedAt,
    revision: row.revision,
  };
}

/** Relative library path for PhotoField, from a stored featured URL. */
function featuredRelativePath(featuredImage: string | null): string | null {
  if (!featuredImage) return null;
  const prefix = "/api/uploads/";
  if (featuredImage.startsWith(prefix)) {
    return photoBasePath(featuredImage.slice(prefix.length));
  }
  return null;
}

export interface LockedSection {
  id: string;
  type: string;
  label: string;
  /** True when the section has no content yet (won't show publicly). */
  empty: boolean;
  /** True when the block carries a real id the phone may remove. */
  removable: boolean;
  /**
   * True when the phone may edit this section's contents
   * (blocks-editable plan): a known extra type with a real id, or
   * a later body whose doc passes the round-trip gate
   * (multi-body plan). Unknown types and locked bodies stay
   * read-only.
   */
  editable: boolean;
}

export interface MobilePostDetail {
  post: MobilePostListItem & {
    content: string;
    isVisible: boolean;
    mode: string;
    createdAt: string | null;
    instagramUrl: string | null;
    youtubeUrl: string | null;
    /** Post tag names (parity slice B — desktop parity). */
    tags: string[];
  };
  editable: boolean;
  guardReason: string | null;
  doc: TipTapDoc | null;
  featuredPath: string | null;
  /**
   * Sections the phone preserves but can't edit (templates plan,
   * Slice 3) — drives the editor's one quiet row + publish nudge.
   */
  lockedSections: LockedSection[];
  /**
   * Resolved post template for the phone preview overlay (preview
   * plan Slice 2). Attached by getPostForMobile only — the sync
   * composites (create) don't resolve it; the editor page always
   * loads through getPostForMobile.
   */
  template?: Template | null;
}

function detailPayload(row: PostRow): MobilePostDetail {
  const shape = classifyForPhone(row.content);
  // Runtime guard: even a phone-shaped post is read-only if its doc
  // doesn't survive a parse→serialize round-trip through the shared
  // schema (schema drift / hand-edited content).
  const stable = shape.editable && shape.doc !== null && isRoundTripStable(shape.doc);
  const editable = shape.editable && stable;

  const lockedSections: LockedSection[] = [];
  if (shape.blocks && shape.bodyIndex !== null) {
    const titleIndex = shape.blocks.findIndex((b) => b.type === "title");
    const heroIndex = shape.blocks.findIndex((b) => b.type === "hero");
    shape.blocks.forEach((block, i) => {
      if (i === shape.bodyIndex || i === titleIndex || i === heroIndex) return;
      lockedSections.push({
        id: typeof block.id === "string" ? block.id : `block-${i}`,
        type: block.type,
        label:
          block.type === "body"
            ? "Writing section"
            : (getBlockDefinition(block.type)?.label ?? block.type),
        empty: isBlockDataEmpty(block),
        removable: typeof block.id === "string",
        editable:
          typeof block.id === "string" &&
          (isEditablePhoneBlockType(block.type) ||
            shape.bodyRoles.some(
              (r) => r.id === block.id && r.role === "sheet"
            )),
      });
    });
  }

  return {
    post: {
      ...listItem(row),
      content: row.content,
      isVisible: row.isVisible ?? true,
      mode: row.mode ?? "story",
      createdAt: row.createdAt,
      instagramUrl: row.instagramUrl,
      youtubeUrl: row.youtubeUrl,
      // Filled by getPostForMobile (needs a join); create returns [].
      tags: [],
    },
    editable,
    guardReason: !shape.editable
      ? shape.reason
      : stable
        ? null
        : "unstable",
    doc: editable ? shape.doc : null,
    featuredPath: featuredRelativePath(row.featuredImage),
    lockedSections,
  };
}

// ---------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------

function escapeLike(q: string): string {
  return q.replace(/[%_\\]/g, (c) => `\\${c}`);
}

interface ListCursor {
  /** Sort-key value of the last item (updated_at or published_at). */
  k: string;
  i: number;
}

function encodeCursor(c: ListCursor): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}

function decodeCursor(raw: string | null | undefined): ListCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof parsed?.k === "string" && typeof parsed?.i === "number") {
      return parsed as ListCursor;
    }
  } catch {
    // fall through
  }
  return null;
}

export async function listPostsForMobile(opts: {
  status?: string | null;
  q?: string | null;
  cursor?: string | null;
  limit?: number;
}): Promise<{
  items: MobilePostListItem[];
  nextCursor: string | null;
  counts: { draft: number; published: number; deleted: number };
}> {
  const limit = Math.min(Math.max(1, opts.limit ?? 30), 60);
  const tab =
    opts.status === "published"
      ? "published"
      : opts.status === "deleted"
        ? "deleted"
        : "draft";

  const countRows = await db
    .select({ status: posts.status, n: sql<number>`count(*)` })
    .from(posts)
    .where(isNull(posts.deletedAt))
    .groupBy(posts.status);
  let draftCount = 0;
  let publishedCount = 0;
  for (const r of countRows) {
    if (r.status === "published") publishedCount += Number(r.n);
    else if (r.status === "draft" || r.status === "scheduled") {
      draftCount += Number(r.n);
    }
  }
  const deletedCountRows = await db
    .select({ n: sql<number>`count(*)` })
    .from(posts)
    .where(isNotNull(posts.deletedAt));
  const deletedCount = Number(deletedCountRows[0]?.n ?? 0);

  const conditions = [
    tab === "deleted" ? isNotNull(posts.deletedAt) : isNull(posts.deletedAt),
  ];
  if (tab === "published") {
    conditions.push(eq(posts.status, "published"));
  } else if (tab === "draft") {
    conditions.push(
      or(eq(posts.status, "draft"), eq(posts.status, "scheduled"))!
    );
  }
  const q = opts.q?.trim();
  if (q) {
    conditions.push(like(posts.title, `%${escapeLike(q)}%`));
  }

  const sortCol =
    tab === "published"
      ? posts.publishedAt
      : tab === "deleted"
        ? posts.deletedAt
        : posts.updatedAt;
  const cursor = decodeCursor(opts.cursor);
  if (cursor) {
    conditions.push(
      or(
        sql`${sortCol} < ${cursor.k}`,
        and(sql`${sortCol} = ${cursor.k}`, sql`${posts.id} < ${cursor.i}`)
      )!
    );
  }

  const rows = await db
    .select()
    .from(posts)
    .where(and(...conditions))
    .orderBy(desc(sortCol), desc(posts.id))
    .limit(limit);

  const items = rows.map(listItem);
  const last = rows[rows.length - 1];
  const nextCursor =
    rows.length === limit && last
      ? encodeCursor({
          k:
            (tab === "published"
              ? last.publishedAt
              : tab === "deleted"
                ? last.deletedAt
                : last.updatedAt) ?? "",
          i: last.id,
        })
      : null;

  return {
    items,
    nextCursor,
    counts: { draft: draftCount, published: publishedCount, deleted: deletedCount },
  };
}

/** Resolve the post's Template the same way parsePostContent does. */
async function resolveTemplateForContent(content: string): Promise<Template | null> {
  let templateId = "story";
  try {
    const parsed = JSON.parse(content) as { templateId?: unknown };
    if (typeof parsed?.templateId === "string") templateId = parsed.templateId;
  } catch {
    // legacy / malformed content — story fallback, same as parsePostContent
  }
  const templates = await getEditorTemplates();
  if (!templates || templates.length === 0) return null;
  return (
    templates.find((t) => t.id === templateId) ??
    templates.find((t) => t.id === "story") ??
    templates[0]
  );
}

export async function getPostForMobile(id: number): Promise<MobilePostDetail> {
  const row = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
  if (row.length === 0 || row[0].deletedAt) {
    throw new MobileApiError(404, "not_found", "That post is gone.");
  }
  const detail = detailPayload(row[0]);
  const tagRows = await db
    .select({ name: tags.name })
    .from(postTags)
    .innerJoin(tags, eq(postTags.tagId, tags.id))
    .where(eq(postTags.postId, id));
  detail.post.tags = tagRows.map((r) => r.name);
  detail.template = await resolveTemplateForContent(row[0].content);
  return detail;
}

// ---------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------

export const createPostSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the post a title first.")
    .max(200, "That title is too long."),
  /** Start from a template instead of a blank post (0044-era). */
  templateId: z.string().trim().min(1).max(100).optional(),
  blank: z.boolean().optional(),
});
export type CreatePostInput = z.infer<typeof createPostSchema>;

export function parseCreatePost(body: unknown): CreatePostInput {
  const parsed = createPostSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(
      422,
      "validation_failed",
      parsed.error.issues[0]?.message ?? GENERIC
    );
  }
  return parsed.data;
}

function uniqueSlugTx(tx: Tx, baseSlug: string): string {
  // The unique index covers soft-deleted rows too, so the check must
  // not filter deleted_at.
  let slug = baseSlug;
  let counter = 1;
  while (true) {
    const exists = tx
      .select({ id: posts.id })
      .from(posts)
      .where(eq(posts.slug, slug))
      .limit(1)
      .get();
    if (!exists) return slug;
    counter += 1;
    slug = `${baseSlug}-${counter}`;
  }
}

export function createPostComposite(
  tx: Tx,
  input: CreatePostInput,
  /** Prebuilt content when starting from a template (async prepare). */
  preparedContent?: string
): { status: number; payload: unknown } {
  const baseSlug = generateSlug(input.title) || "post";
  const content = preparedContent ?? createMobilePostContent(input.title);

  // Retry on the unique constraint (the index is the real guard if a
  // desktop create races us between the check and the insert).
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = uniqueSlugTx(tx, baseSlug);
    try {
      const row = tx
        .insert(posts)
        .values({
          title: input.title,
          slug,
          content,
          status: "draft",
          mode: "story",
          createdAt: nowIso(),
          updatedAt: nowIso(),
        })
        .returning()
        .get();
      return { status: 201, payload: detailPayload(row) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("UNIQUE constraint failed") || attempt === 4) {
        throw err;
      }
    }
  }
  throw new MobileApiError(500, "server_error", GENERIC);
}

// ---------------------------------------------------------------------
// Patch (autosave / explicit save)
// ---------------------------------------------------------------------

export const patchPostSchema = z.object({
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().min(1, "The title can't be empty.").max(200).optional(),
  doc: z.unknown().optional(),
  featuredImage: PhotoPathSchema,
  // Post meta (parity slice B): same fields the desktop editor
  // carries. Excerpt caps at 500 like the desktop schema; social
  // links are validated with cleanSocialUrl in the composite;
  // tagNames replaces the post's tags wholesale (desktop parity).
  excerpt: z.string().max(500, "That summary is too long.").nullable().optional(),
  instagramUrl: z.string().max(500).nullable().optional(),
  youtubeUrl: z.string().max(500).nullable().optional(),
  tagNames: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  resolveConflict: z.boolean().optional(),
  removeBlockIds: z.array(z.string().min(1)).max(50).optional(),
  restoreBlocks: z
    .array(
      z.object({
        block: z.object({
          id: z.string().min(1),
          type: z.string().min(1),
          data: z.record(z.unknown()),
        }),
        index: z.number().int().min(0),
      })
    )
    .max(50)
    .optional(),
  blockPatches: z
    .array(
      z.object({
        id: z.string().min(1),
        baseHash: z.string().min(1).max(64),
        data: z.record(z.unknown()),
      })
    )
    .max(12)
    .optional(),
  addBlocks: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        type: z.string().min(1).max(32),
        afterId: z.string().min(1).max(64).optional(),
      })
    )
    .max(10)
    .optional(),
  moveBlock: z
    .object({
      id: z.string().min(1).max(64),
      afterId: z.string().min(1).max(64),
    })
    .optional(),
});
export type PatchPostInput = z.infer<typeof patchPostSchema>;

export function parsePatchPost(body: unknown): PatchPostInput {
  const parsed = patchPostSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(
      422,
      "validation_failed",
      parsed.error.issues[0]?.message ?? GENERIC
    );
  }
  return parsed.data;
}

export function patchPostComposite(
  tx: Tx,
  id: number,
  input: PatchPostInput
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);

  const patch: Partial<PostRow> = {};
  if (input.title !== undefined) patch.title = input.title;

  // Post meta (parity slice B). Validated up front so a bad link
  // writes nothing. Meta lands on every post shape — including
  // desktop-layout posts the phone can't otherwise edit — the
  // same way title edits already do.
  if (input.excerpt !== undefined) {
    patch.excerpt = input.excerpt?.trim() ? input.excerpt : null;
  }
  if (input.instagramUrl !== undefined) {
    try {
      patch.instagramUrl = cleanSocialUrl(input.instagramUrl, "instagram");
    } catch (e) {
      throw new MobileApiError(
        422,
        "validation_failed",
        e instanceof Error ? e.message : GENERIC
      );
    }
  }
  if (input.youtubeUrl !== undefined) {
    try {
      patch.youtubeUrl = cleanSocialUrl(input.youtubeUrl, "youtube");
    } catch (e) {
      throw new MobileApiError(
        422,
        "validation_failed",
        e instanceof Error ? e.message : GENERIC
      );
    }
  }

  const nextFeaturedUrl: string | null =
    input.featuredImage !== undefined
      ? input.featuredImage
        ? buildPublicUrl(input.featuredImage)
        : null
      : row.featuredImage;
  if (input.featuredImage !== undefined) {
    patch.featuredImage = nextFeaturedUrl;
  }

  // Server-side patch semantics (templates plan, Slice 2): the
  // phone sends only what changed; the server applies it to the
  // CURRENT stored blocks and proves every locked block survived
  // before writing. A preservation failure is a loud 500 — the
  // phone keeps its local draft and nothing is written.
  const applyChecked = (applied: AppliedPhonePatch): string => {
    try {
      assertPreserved(
        applied.before,
        applied.after,
        applied.editedIndices,
        applied.insertedIndex,
        applied.removedIds,
        applied.restoredIds,
        {
          addedIds: applied.addedIds,
          expectedAdded: applied.expectedAdded,
          addedPlacement: applied.addedPlacement,
          movedId: applied.movedId,
        }
      );
      assertTemplatePreserved(row.content, applied.content);
    } catch (err) {
      console.error("[m/posts] preservation invariant failed", err);
      throw new MobileApiError(500, "server_error", GENERIC);
    }
    return applied.content;
  };

  const shape = classifyForPhone(row.content);

  // Whole-patch size guard (blocks-editable plan): the doc has its
  // own 1MB cap below; block payloads are small by design.
  if (
    (input.blockPatches?.length ?? 0) > 0 &&
    JSON.stringify(input).length > BLOCK_LIMITS.patchBytes
  ) {
    throw new MobileApiError(
      413,
      "validation_failed",
      "That change is too big to save from the phone."
    );
  }

  // Block removal/restore (2026-11-30): validated against the
  // stored blocks before anything is applied. The title, the
  // editable body, and the hero can never be removed from here.
  const wantsRemoval =
    (input.removeBlockIds?.length ?? 0) > 0 ||
    (input.restoreBlocks?.length ?? 0) > 0;
  const wantsBlockPatches = (input.blockPatches?.length ?? 0) > 0;
  const wantsAdd = (input.addBlocks?.length ?? 0) > 0;
  const wantsMove = input.moveBlock !== undefined;
  // Structural ops are exclusive (add-section plan): an add or a
  // move never rides along with removals/restores or content
  // patches, and never with each other.
  if (
    (wantsAdd || wantsMove) &&
    (wantsRemoval || wantsBlockPatches || (wantsAdd && wantsMove))
  ) {
    throw new MobileApiError(422, "overlapping_block_ops", GENERIC);
  }
  let removedBlocks: { block: BlockData; index: number }[] = [];
  let preparedRestores: PreparedRestore[] = [];
  let preparedPatches: PreparedBlockPatch[] = [];
  let preparedAdds: PreparedBlockAdd[] = [];
  if (wantsRemoval || wantsBlockPatches || wantsAdd || wantsMove) {
    if (!shape.editable || shape.reason !== "ok" || !shape.blocks || shape.bodyIndex === null) {
      throw new MobileApiError(
        422,
        "desktop_layout",
        "This post can't be edited on the phone. Open it on the computer to change its sections.",
        { reason: shape.reason }
      );
    }
    // A block can't be removed/restored and patched in one request.
    const patchIds = new Set((input.blockPatches ?? []).map((p) => p.id));
    const removeIds = new Set(input.removeBlockIds ?? []);
    const restoreIds = new Set(
      (input.restoreBlocks ?? []).map((r) => r.block.id)
    );
    for (const id of patchIds) {
      if (removeIds.has(id) || restoreIds.has(id)) {
        throw new MobileApiError(
          422,
          "overlapping_block_ops",
          GENERIC,
          { blockId: id }
        );
      }
    }
    const removalError = validateBlockRemoval(
      shape.blocks,
      shape.bodyIndex,
      input.removeBlockIds,
      input.restoreBlocks as { block: BlockData; index: number }[] | undefined
    );
    if (removalError) {
      throw new MobileApiError(400, "invalid_block_removal", removalError);
    }
    // Restored blocks are prepared like adds/patches — schemas,
    // body sanitization, add caps, and saved-version proof for
    // blocks the phone schemas can't validate (bug-hunt
    // pass1-itinerary R4). The undo path is not a validation
    // back door, and the prepared (normalized) blocks are what
    // gets stored, never the raw client payload.
    if ((input.restoreBlocks?.length ?? 0) > 0) {
      const prepared = prepareRestoredBlocks(
        shape.blocks,
        input.removeBlockIds,
        input.restoreBlocks as { block: unknown; index: number }[],
        loadRestoreHistory(tx, id)
      );
      if (!prepared.ok) {
        throw new MobileApiError(prepared.status, prepared.code, prepared.message);
      }
      preparedRestores = prepared.restores;
    }
    removedBlocks = (input.removeBlockIds ?? []).map((id) => {
      const index = shape.blocks!.findIndex((b) => b.id === id);
      return { block: shape.blocks![index], index };
    });
    if (wantsBlockPatches) {
      // resolveConflict = the user explicitly chose "keep my phone
      // version" — baseHash checks are skipped (force), data
      // validation still runs.
      const prepared = prepareBlockPatches(
        shape.blocks,
        shape.bodyIndex,
        input.blockPatches as BlockPatchInput[],
        { force: input.resolveConflict === true }
      );
      if (!prepared.ok) {
        throw new MobileApiError(prepared.status, prepared.code, prepared.message, {
          ...(prepared.blockId ? { blockId: prepared.blockId } : {}),
          // Lets the phone's keep-mine flow adopt the fresh revision
          // (resolveConflict then forces past the baseHash check).
          currentRevision: String(row.revision),
        });
      }
      preparedPatches = prepared.patches;
    }
    if (wantsAdd) {
      // Server generates the new blocks from registry defaults;
      // the client only ever sends {id, type, afterId?}.
      const prep = prepareBlockAdds(
        shape.blocks,
        input.addBlocks as BlockAddInput[]
      );
      if (!prep.ok) {
        throw new MobileApiError(prep.status, prep.code, prep.message);
      }
      preparedAdds = prep.adds;
    }
    if (wantsMove) {
      const moveError = validateBlockMove(shape.blocks, input.moveBlock!);
      if (moveError) {
        throw new MobileApiError(400, "invalid_block_move", moveError);
      }
    }
  }

  if (input.doc !== undefined) {
    const docJson = JSON.stringify(input.doc);
    if (docJson.length > MAX_DOC_BYTES) {
      throw new MobileApiError(
        422,
        "validation_failed",
        "That post is too long to save from the phone."
      );
    }
    const clean = sanitizeDoc(input.doc);
    if (!clean) {
      throw new MobileApiError(
        422,
        "validation_failed",
        "That text could not be saved. Please try again."
      );
    }
    if (!shape.editable) {
      throw new MobileApiError(
        422,
        "desktop_layout",
        "This post can't be edited on the phone. Open it on the computer to edit the words.",
        { reason: shape.reason }
      );
    }
    const newContent = applyChecked(
      applyPhonePatch(row.content, {
        title: input.title,
        bodyDoc: clean,
        featuredImageUrl:
          input.featuredImage !== undefined ? nextFeaturedUrl : undefined,
        removeBlockIds: input.removeBlockIds,
        restoreBlocks: preparedRestores.length ? preparedRestores : undefined,
        blockPatches: preparedPatches.map((p) => ({ id: p.id, data: p.data })),
        addBlocks: preparedAdds
          .filter((a) => !a.noop)
          .map((a) => ({ block: a.block, afterId: a.afterId })),
        moveBlock: input.moveBlock,
      })
    );
    snapshotPostVersion(tx, row, newContent);
    patch.content = newContent;
  } else if (
    (input.title !== undefined ||
      input.featuredImage !== undefined ||
      wantsRemoval ||
      wantsBlockPatches ||
      wantsAdd ||
      wantsMove) &&
    shape.editable &&
    shape.reason === "ok"
  ) {
    // Title/cover-only change (or a block removal/patch/add/move)
    // on a block post: sync those blocks without touching the
    // body (dirty-only body send).
    patch.content = applyChecked(
      applyPhonePatch(row.content, {
        title: input.title,
        featuredImageUrl:
          input.featuredImage !== undefined ? nextFeaturedUrl : undefined,
        removeBlockIds: input.removeBlockIds,
        restoreBlocks: preparedRestores.length ? preparedRestores : undefined,
        blockPatches: preparedPatches.map((p) => ({ id: p.id, data: p.data })),
        addBlocks: preparedAdds
          .filter((a) => !a.noop)
          .map((a) => ({ block: a.block, afterId: a.afterId })),
        moveBlock: input.moveBlock,
      })
    );
    // Adds never snapshot (empty sections lose nothing); removals,
    // content patches, and moves do.
    if (wantsRemoval || wantsBlockPatches || wantsMove) {
      snapshotPostVersion(tx, row, patch.content);
    }
  }

  // Scheduled posts keep their readiness (bug-hunt pass1-booking
  // R4): scheduling checked title + words, but this edit path had
  // no re-check, so a scheduled post could be emptied from the
  // phone and the publish job would still flip it live. Refuse
  // the emptying edit instead — the post stays scheduled and
  // valid, and unscheduling is one tap away if she wants it back
  // as a draft. Meta-only edits (no title/content change) are
  // not blocked.
  if (
    row.status === "scheduled" &&
    (patch.title !== undefined || patch.content !== undefined)
  ) {
    const nextTitle = patch.title ?? row.title;
    const nextContent = patch.content ?? row.content;
    if (!nextTitle.trim() || !postContentHasWords(nextContent)) {
      throw new MobileApiError(
        422,
        "validation_failed",
        "This post is scheduled to go live. It needs words before it can publish."
      );
    }
    const missingSections = missingPublishSections(
      nextContent,
      fallbackTemplateFor(tx, nextContent)
    );
    if (missingSections.length > 0) {
      throw new MobileApiError(
        422,
        "validation_failed",
        `This post is scheduled to go live. It still needs: ${missingSections.join(", ")} before it can publish.`
      );
    }
  }

  const updated = applyUpdate(tx, row, input.expectedRevision, patch);
  const storedTags =
    input.tagNames !== undefined
      ? applyPostTagsTx(tx, id, input.tagNames)
      : undefined;
  const metaSent =
    input.excerpt !== undefined ||
    input.instagramUrl !== undefined ||
    input.youtubeUrl !== undefined ||
    storedTags !== undefined;
  return {
    status: 200,
    payload: {
      revision: updated.revision,
      updatedAt: updated.updatedAt,
      slug: updated.slug,
      status: updated.status,
      ...(metaSent
        ? {
            excerpt: updated.excerpt,
            instagramUrl: updated.instagramUrl,
            youtubeUrl: updated.youtubeUrl,
            ...(storedTags !== undefined ? { tags: storedTags } : {}),
          }
        : {}),
      ...(input.resolveConflict ? { conflictResolved: true } : {}),
      ...(wantsRemoval || wantsBlockPatches || wantsAdd || wantsMove
        ? {
            lockedSections: detailPayload(updated).lockedSections,
            ...(wantsRemoval ? { removedBlocks } : {}),
            // Server-stored form of restored blocks (normalized):
            // the client adopts these so its block hashes match
            // what the server actually saved.
            ...(preparedRestores.length
              ? { restoredBlocks: preparedRestores }
              : {}),
            ...(wantsBlockPatches
              ? {
                  blockHashes: Object.fromEntries(
                    preparedPatches.map((p) => [p.id, p.hash])
                  ),
                }
              : {}),
            ...(wantsAdd
              ? {
                  addedBlocks: preparedAdds.map((a) => ({
                    block: a.block,
                    hash: a.hash,
                  })),
                }
              : {}),
          }
        : {}),
    },
  };
}

/**
 * Replace a post's tags inside the write transaction — the tx
 * mirror of lib/content updatePostTags (same normalisation, same
 * get-or-create, same lastUsedAt touch). Returns the stored tag
 * names so the phone can adopt the canonical spellings.
 */
function applyPostTagsTx(tx: Tx, postId: number, tagNames: string[]): string[] {
  const resolved: { id: number; name: string }[] = [];
  const seen = new Set<string>();
  for (const raw of tagNames) {
    const slug = normaliseTagName(raw);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    let tag = tx.select().from(tags).where(eq(tags.slug, slug)).limit(1).get();
    if (!tag) {
      tag = tx
        .insert(tags)
        .values({ name: raw.trim(), slug })
        .returning()
        .get();
    }
    resolved.push({ id: tag.id, name: tag.name });
  }
  const now = nowIso();
  tx.delete(postTags).where(eq(postTags.postId, postId)).run();
  for (const t of resolved) {
    tx.insert(postTags)
      .values({ postId, tagId: t.id })
      .onConflictDoNothing()
      .run();
    tx.update(tags).set({ lastUsedAt: now }).where(eq(tags.id, t.id)).run();
  }
  return resolved.map((t) => t.name);
}

// ---------------------------------------------------------------------
// Publish / unpublish / delete / restore
// ---------------------------------------------------------------------

export const revisionSchema = z.object({
  expectedRevision: z.number().int().positive(),
});
export type RevisionInput = z.infer<typeof revisionSchema>;

export function parseRevisionInput(body: unknown): RevisionInput {
  const parsed = revisionSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(422, "validation_failed", GENERIC);
  }
  return parsed.data;
}

function contentHasWords(row: PostRow): boolean {
  // Shared with the publish job and the scheduled-edit guard
  // (lib/posts/readiness) so every surface applies the same bar.
  return postContentHasWords(row.content);
}

/**
 * The current template for a post WITHOUT a required-section
 * snapshot (pass4-seams R6 fallback — today's desktop behaviour).
 * Returns null when the post carries a snapshot (the snapshot
 * governs, no template read needed) or the content is not
 * block-shaped. Resolved synchronously inside the transaction
 * from the templates table + starters.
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

/** Refuse a publish/schedule when required sections are unfilled. */
function assertSectionsFilled(
  tx: Tx,
  row: PostRow,
  verb: "publish" | "schedule it"
): void {
  const missing = missingPublishSections(
    row.content,
    fallbackTemplateFor(tx, row.content)
  );
  if (missing.length > 0) {
    throw new MobileApiError(
      422,
      "validation_failed",
      `This post still needs: ${missing.join(", ")}. Fill those in, then ${verb}.`
    );
  }
}

export function publishPostComposite(
  tx: Tx,
  id: number,
  input: RevisionInput,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);

  if (row.status === "published") {
    return {
      status: 200,
      payload: { revision: row.revision, updatedAt: row.updatedAt, status: row.status },
    };
  }
  if (!row.title.trim()) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "Give the post a title first."
    );
  }
  if (!contentHasWords(row)) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "Write something first, then publish."
    );
  }
  assertSectionsFilled(tx, row, "publish");

  const parsed = parseMobilePostContent(row.content);
  const excerpt =
    row.excerpt && row.excerpt.trim()
      ? row.excerpt
      : parsed.kind !== "unsupported"
        ? autoExcerpt(parsed.doc)
        : row.excerpt;

  // Publishing a scheduled post = publish now: the schedule is
  // cleared so the job can't fire on it later (parity slice B).
  const updated = applyUpdate(tx, row, input.expectedRevision, {
    status: "published",
    publishedAt: row.publishedAt ?? nowIso(),
    isVisible: true,
    excerpt,
    scheduledAt: null,
  });
  logTxActivity(tx, actor, "publish", "post", id, { label: row.title });
  return {
    status: 200,
    payload: {
      revision: updated.revision,
      updatedAt: updated.updatedAt,
      status: updated.status,
      slug: updated.slug,
    },
  };
}

export function unpublishPostComposite(
  tx: Tx,
  id: number,
  input: RevisionInput,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);
  if (row.status !== "published") {
    return {
      status: 200,
      payload: { revision: row.revision, updatedAt: row.updatedAt, status: row.status },
    };
  }
  // Clear any stale schedule too (bug-hunt pass1-booking R3): a
  // published post can still carry its old scheduledAt (rows the
  // job published before it learned to clear it), and it must not
  // ride along into the draft.
  const updated = applyUpdate(tx, row, input.expectedRevision, {
    status: "draft",
    scheduledAt: null,
  });
  logTxActivity(tx, actor, "unpublish", "post", id, { label: row.title });
  return {
    status: 200,
    payload: {
      revision: updated.revision,
      updatedAt: updated.updatedAt,
      status: updated.status,
      slug: updated.slug,
    },
  };
}

export function deletePostComposite(
  tx: Tx,
  id: number,
  input: RevisionInput
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);
  const updated = applyUpdate(tx, row, input.expectedRevision, {
    deletedAt: nowIso(),
  });
  return {
    status: 200,
    payload: { revision: updated.revision, deleted: true },
  };
}

export function restorePostComposite(
  tx: Tx,
  id: number
): { status: number; payload: unknown } {
  // Shared with the desktop Deleted-tab action (lib/posts/restore):
  // a scheduled post whose time passed while deleted comes back as
  // a draft with the schedule cleared, never re-armed for the
  // publish job (bug-hunt pass1-booking R3).
  const result = restoreDeletedPost(tx, id);
  if (result.outcome === "missing") {
    throw new MobileApiError(404, "not_found", "That post is gone.");
  }
  return { status: 200, payload: { revision: result.revision, restored: true } };
}

// ---------------------------------------------------------------------
// Scheduling (parity slice B)
// ---------------------------------------------------------------------

export const schedulePostSchema = z.object({
  expectedRevision: z.number().int().positive(),
  scheduledAt: z.string().min(1, "Pick a date and time."),
});
export type SchedulePostInput = z.infer<typeof schedulePostSchema>;

export function parseSchedulePost(body: unknown): SchedulePostInput {
  const parsed = schedulePostSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(
      422,
      "validation_failed",
      parsed.error.issues[0]?.message ?? GENERIC
    );
  }
  return parsed.data;
}

/**
 * Schedule a draft (or re-schedule a scheduled post) to publish
 * itself at a future time. The publish job flips it live when
 * the time arrives. Same readiness checks as Publish — a post
 * that couldn't publish now can't be scheduled either — and the
 * excerpt is filled the same way Publish fills it, so the
 * job-published post doesn't land with a blank summary.
 */
export function schedulePostComposite(
  tx: Tx,
  id: number,
  input: SchedulePostInput,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);

  if (row.status === "published") {
    throw new MobileApiError(
      409,
      "already_published",
      "This post is already live."
    );
  }
  if (row.status !== "draft" && row.status !== "scheduled") {
    throw new MobileApiError(
      409,
      "not_schedulable",
      "This post can't be scheduled."
    );
  }
  const when = new Date(input.scheduledAt);
  if (Number.isNaN(when.getTime())) {
    throw new MobileApiError(422, "validation_failed", "Pick a date and time.");
  }
  if (when.getTime() <= Date.now()) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "Pick a time in the future."
    );
  }
  if (!row.title.trim()) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "Give the post a title first."
    );
  }
  if (!contentHasWords(row)) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "Write something first, then schedule it."
    );
  }
  assertSectionsFilled(tx, row, "schedule it");

  const parsed = parseMobilePostContent(row.content);
  const excerpt =
    row.excerpt && row.excerpt.trim()
      ? row.excerpt
      : parsed.kind !== "unsupported"
        ? autoExcerpt(parsed.doc)
        : row.excerpt;

  const updated = applyUpdate(tx, row, input.expectedRevision, {
    status: "scheduled",
    scheduledAt: when.toISOString(),
    excerpt,
  });
  logTxActivity(tx, actor, "schedule", "post", id, { label: row.title });
  return {
    status: 200,
    payload: {
      revision: updated.revision,
      updatedAt: updated.updatedAt,
      status: updated.status,
      scheduledAt: updated.scheduledAt,
      slug: updated.slug,
    },
  };
}

/** Cancel a schedule: scheduled → draft, time cleared. */
export function unschedulePostComposite(
  tx: Tx,
  id: number,
  input: RevisionInput,
  actor?: ActivityActor
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);
  if (row.status !== "scheduled") {
    return {
      status: 200,
      payload: {
        revision: row.revision,
        updatedAt: row.updatedAt,
        status: row.status,
        scheduledAt: row.scheduledAt,
      },
    };
  }
  const updated = applyUpdate(tx, row, input.expectedRevision, {
    status: "draft",
    scheduledAt: null,
  });
  logTxActivity(tx, actor, "unschedule", "post", id, { label: row.title });
  return {
    status: 200,
    payload: {
      revision: updated.revision,
      updatedAt: updated.updatedAt,
      status: updated.status,
      scheduledAt: null,
      slug: updated.slug,
    },
  };
}
