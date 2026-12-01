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
//  - Before a content write to a PUBLISHED post, the previous
//    title+content are snapshotted to post_versions (≤1 per 10 min,
//    last 10 kept).

import { and, desc, eq, isNull, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { posts, postVersions } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { generateSlug } from "@/lib/content";
import { isBlockEmpty } from "@/lib/blocks/validate";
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
  docPlainText,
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
  prepareBlockAdds,
  prepareBlockPatches,
  validateRestoredBlock,
  type BlockAddInput,
  type BlockPatchInput,
  type PreparedBlockAdd,
  type PreparedBlockPatch,
} from "@/lib/blocks/schemas";
import type { BlockData, Template } from "@/types/blocks";
import { getEditorTemplates } from "@/lib/blocks/template-store";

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

function snapshotIfPublished(tx: Tx, row: PostRow, newContent: string): void {
  if (row.status !== "published") return;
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
  counts: { draft: number; published: number };
}> {
  const limit = Math.min(Math.max(1, opts.limit ?? 30), 60);
  const tab = opts.status === "published" ? "published" : "draft";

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

  const conditions = [isNull(posts.deletedAt)];
  if (tab === "published") {
    conditions.push(eq(posts.status, "published"));
  } else {
    conditions.push(
      or(eq(posts.status, "draft"), eq(posts.status, "scheduled"))!
    );
  }
  const q = opts.q?.trim();
  if (q) {
    conditions.push(like(posts.title, `%${escapeLike(q)}%`));
  }

  const sortCol = tab === "published" ? posts.publishedAt : posts.updatedAt;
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
          k: (tab === "published" ? last.publishedAt : last.updatedAt) ?? "",
          i: last.id,
        })
      : null;

  return {
    items,
    nextCursor,
    counts: { draft: draftCount, published: publishedCount },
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
    // Restored blocks run through the same schemas as patches —
    // the undo path is not a validation back door.
    for (const r of input.restoreBlocks ?? []) {
      const restoreError = validateRestoredBlock(r.block);
      if (restoreError) {
        throw new MobileApiError(400, "invalid_block_removal", restoreError);
      }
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
        restoreBlocks: input.restoreBlocks as
          | { block: BlockData; index: number }[]
          | undefined,
        blockPatches: preparedPatches.map((p) => ({ id: p.id, data: p.data })),
        addBlocks: preparedAdds
          .filter((a) => !a.noop)
          .map((a) => ({ block: a.block, afterId: a.afterId })),
        moveBlock: input.moveBlock,
      })
    );
    snapshotIfPublished(tx, row, newContent);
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
        restoreBlocks: input.restoreBlocks as
          | { block: BlockData; index: number }[]
          | undefined,
        blockPatches: preparedPatches.map((p) => ({ id: p.id, data: p.data })),
        addBlocks: preparedAdds
          .filter((a) => !a.noop)
          .map((a) => ({ block: a.block, afterId: a.afterId })),
        moveBlock: input.moveBlock,
      })
    );
    // Adds never snapshot (empty sections lose nothing); removals,
    // content patches, and moves on published posts do.
    if (wantsRemoval || wantsBlockPatches || wantsMove) {
      snapshotIfPublished(tx, row, patch.content);
    }
  }

  const updated = applyUpdate(tx, row, input.expectedRevision, patch);
  return {
    status: 200,
    payload: {
      revision: updated.revision,
      updatedAt: updated.updatedAt,
      slug: updated.slug,
      status: updated.status,
      ...(input.resolveConflict ? { conflictResolved: true } : {}),
      ...(wantsRemoval || wantsBlockPatches || wantsAdd || wantsMove
        ? {
            lockedSections: detailPayload(updated).lockedSections,
            ...(wantsRemoval ? { removedBlocks } : {}),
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
  const parsed = parseMobilePostContent(row.content);
  if (parsed.kind === "blocks") {
    // First-body words count; so does any filled section (a rich
    // post whose writing waits for the computer can still publish
    // once a section has content). The title block never counts —
    // a titled-but-empty post must still refuse to publish.
    if (docPlainText(parsed.doc).length > 0) return true;
    return parsed.blocks.some(
      (b) => b.type !== "title" && !isBlockEmpty(b)
    );
  }
  if (parsed.kind === "legacy-doc") {
    return docPlainText(parsed.doc).length > 0;
  }
  // Refused shapes: any non-empty block counts.
  try {
    const raw = JSON.parse(row.content) as { blocks?: BlockData[] };
    if (Array.isArray(raw.blocks)) {
      return raw.blocks.some((b) => !isBlockEmpty(b));
    }
  } catch {
    // fall through
  }
  return row.content.trim().length > 0;
}

export function publishPostComposite(
  tx: Tx,
  id: number,
  input: RevisionInput
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);

  if (row.status === "published") {
    return {
      status: 200,
      payload: { revision: row.revision, updatedAt: row.updatedAt, status: row.status },
    };
  }
  if (row.status === "scheduled") {
    throw new MobileApiError(
      409,
      "scheduled",
      "This post is scheduled. Manage it on the computer."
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
      "Write something first, then publish."
    );
  }

  const parsed = parseMobilePostContent(row.content);
  const excerpt =
    row.excerpt && row.excerpt.trim()
      ? row.excerpt
      : parsed.kind !== "unsupported"
        ? autoExcerpt(parsed.doc)
        : row.excerpt;

  const updated = applyUpdate(tx, row, input.expectedRevision, {
    status: "published",
    publishedAt: row.publishedAt ?? nowIso(),
    isVisible: true,
    excerpt,
  });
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
  input: RevisionInput
): { status: number; payload: unknown } {
  const row = loadPost(tx, id);
  checkRevision(row, input.expectedRevision);
  if (row.status !== "published") {
    return {
      status: 200,
      payload: { revision: row.revision, updatedAt: row.updatedAt, status: row.status },
    };
  }
  const updated = applyUpdate(tx, row, input.expectedRevision, {
    status: "draft",
  });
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
  const row = tx.select().from(posts).where(eq(posts.id, id)).get();
  if (!row) {
    throw new MobileApiError(404, "not_found", "That post is gone.");
  }
  if (!row.deletedAt) {
    return { status: 200, payload: { revision: row.revision, restored: true } };
  }
  // No slug re-check needed: the unique index covers soft-deleted
  // rows, so the slug was never freed while tombstoned.
  const result = tx
    .update(posts)
    .set({ deletedAt: null, revision: row.revision + 1, updatedAt: nowIso() })
    .where(eq(posts.id, id))
    .run();
  if (result.changes !== 1) {
    throw new MobileApiError(500, "server_error", GENERIC);
  }
  return { status: 200, payload: { revision: row.revision + 1, restored: true } };
}
