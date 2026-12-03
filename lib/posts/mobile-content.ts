// Mobile post content shape handling (/m/posts, migration 0042;
// templates dual-version plan, 2026-11-30).
//
// posts.content is block JSON — { blocks: BlockData[], templateId,
// requiredSections? } — where requiredSections is the publishability
// snapshot written at create (pass4-seams R6), preserved by every save.
// where a "body" block carries TipTap JSON in a versioned envelope
// (see lib/editor/body-content.ts). The phone editor edits the FIRST
// body block's TipTap doc inline plus the title and cover; later
// body blocks ("Text sections", multi-body plan 2026-12-01) edit in
// a per-block sheet when their doc survives the schema round-trip
// (the fidelity gate — bodyRoles below). Every other block (gallery,
// pros/cons, verdict, unknown future types, non-round-tripping
// bodies) is preserved untouched — the phone never drops, reorders,
// or mutates a block it doesn't own.
//
// Editable rule (classifyForPhone): title ≤1, hero ≤1, body ≥1.
// Rich posts are editable on the phone with their extra sections
// locked; only pathological shapes refuse (no body block, multiple
// titles/heroes). Legacy bare TipTap docs (pre-block content) stay
// editable in their own shape, as shipped in 0042.
//
// Phone saves are patches: the client sends { title?, bodyDoc?,
// featuredImageUrl? } and the server applies them to the CURRENT
// stored blocks (applyPhonePatch). The body is only sent when it
// actually changed, so an open-and-save can never rewrite an
// untouched body through TipTap normalization. assertPreserved is
// the runtime invariant the save route checks before writing.
//
// Pure module: no db/fs imports, safe for client and server.

import { getSchema } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { buildExtensions } from "@/lib/editor/extensions";
import {
  deserializeBodyContent,
  serializeBodyContent,
} from "@/lib/editor/body-content";
import type { BlockData } from "@/types/blocks";
import { isEditablePhoneBlockType } from "@/lib/blocks/limits";
import {
  parseRequiredSections,
  withRequiredSections,
  type RequiredSection,
} from "@/lib/blocks/validate";

export type TipTapDoc = {
  type: "doc";
  content?: unknown[];
  [key: string]: unknown;
};

export type MobileContentParse =
  | {
      kind: "blocks";
      templateId: string;
      /** Publishability snapshot from the envelope; null = none stored. */
      requiredSections: RequiredSection[] | null;
      blocks: BlockData[];
      bodyIndex: number;
      doc: TipTapDoc;
      bodyRoles: BodyRoleEntry[];
    }
  | { kind: "legacy-doc"; doc: TipTapDoc }
  | { kind: "unsupported"; reason: string };

/**
 * Per-body phone role (multi-body plan, 2026-12-01):
 *  - "inline": the first body, edited in the main editor (its doc
 *    round-trips the shared schema);
 *  - "sheet": a later body whose doc round-trips — editable in the
 *    per-block sheet via whole-data patches;
 *  - "locked": a body whose doc does NOT round-trip (unknown
 *    nodes/marks from another schema) — never rewritten by the
 *    phone, shown as "Extra text section · Edit on computer".
 */
export type BodyRole = "inline" | "sheet" | "locked";

export interface BodyRoleEntry {
  /** Block id (only bodies with a real string id get an entry). */
  id: string;
  role: BodyRole;
}

/** The TipTap doc a body block carries (empty doc when absent/garbage). */
export function bodyDocOf(block: BlockData): TipTapDoc {
  if (block.type !== "body") return emptyDoc();
  return asDoc(deserializeBodyContent(block.data.tiptapJson)) ?? emptyDoc();
}

/**
 * Classify every body block's phone role. The first body is the
 * inline slot when its doc round-trips; later bodies are sheet-
 * editable when theirs do. Pure; used by classifyForPhone (server
 * truth) and the client sections list (live derivation).
 */
export function classifyBodyRoles(blocks: BlockData[]): BodyRoleEntry[] {
  const roles: BodyRoleEntry[] = [];
  let seenFirst = false;
  for (const block of blocks) {
    if (block.type !== "body") continue;
    const isFirst = !seenFirst;
    seenFirst = true;
    if (typeof block.id !== "string" || !block.id) continue;
    const stable = isRoundTripStable(bodyDocOf(block));
    roles.push({
      id: block.id,
      role: !stable ? "locked" : isFirst ? "inline" : "sheet",
    });
  }
  return roles;
}

export function emptyDoc(): TipTapDoc {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

function newBlockId(): string {
  return `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function asDoc(value: unknown): TipTapDoc | null {
  if (!value || typeof value !== "object") return null;
  const doc = value as TipTapDoc;
  if (doc.type !== "doc") return null;
  return doc;
}

function freshBlocks(): BlockData[] {
  return [
    { id: newBlockId(), type: "title", data: { text: "", level: 1 } },
    {
      id: newBlockId(),
      type: "body",
      data: { tiptapJson: serializeBodyContent(JSON.stringify(emptyDoc())) },
    },
  ];
}

// ---------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------

export type PhoneShapeReason =
  | "ok"
  | "no_body"
  | "multiple_title"
  | "multiple_hero"
  | "legacy_doc"
  | "not_json"
  | "unknown_shape";

export interface PhoneShape {
  editable: boolean;
  reason: PhoneShapeReason;
  templateId: string | null;
  /** Parsed blocks when the content is block-shaped, else null. */
  blocks: BlockData[] | null;
  /** Index of the phone-editable (first) body block, when editable. */
  bodyIndex: number | null;
  bodyBlockId: string | null;
  /** TipTap doc of the editable body block (or the legacy doc). */
  doc: TipTapDoc | null;
  /** Ids of blocks the phone must preserve untouched. */
  lockedBlockIds: string[];
  /** Per-body phone roles (multi-body plan); [] for non-block shapes. */
  bodyRoles: BodyRoleEntry[];
  /** Publishability snapshot from the envelope; null = none stored. */
  requiredSections: RequiredSection[] | null;
}

function lockedIds(blocks: BlockData[], bodyIndex: number): string[] {
  const titleIndex = blocks.findIndex((b) => b.type === "title");
  const heroIndex = blocks.findIndex((b) => b.type === "hero");
  return blocks
    .filter((_, i) => i !== bodyIndex && i !== titleIndex && i !== heroIndex)
    .map((b) => b.id)
    .filter((id): id is string => typeof id === "string");
}

/**
 * Classify posts.content for the phone editor. The single source of
 * truth for "can the phone edit this, and which body block is hers".
 */
export function classifyForPhone(raw: string): PhoneShape {
  const base: PhoneShape = {
    editable: false,
    reason: "unknown_shape",
    templateId: null,
    blocks: null,
    bodyIndex: null,
    bodyBlockId: null,
    doc: null,
    lockedBlockIds: [],
    bodyRoles: [],
    requiredSections: null,
  };

  if (!raw || !raw.trim()) {
    // Brand-new/empty content: a fresh single-body post.
    const blocks = freshBlocks();
    return {
      ...base,
      editable: true,
      reason: "ok",
      templateId: "story",
      blocks,
      bodyIndex: 1,
      bodyBlockId: blocks[1].id,
      doc: emptyDoc(),
      lockedBlockIds: [],
      bodyRoles: classifyBodyRoles(blocks),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...base, reason: "not_json" };
  }

  // Legacy bare TipTap doc — editable in its own shape (0042).
  const bareDoc = asDoc(parsed);
  if (bareDoc) {
    return { ...base, editable: true, reason: "legacy_doc", doc: bareDoc };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { blocks?: unknown }).blocks)
  ) {
    return base;
  }

  const blocks = (parsed as { blocks: BlockData[] }).blocks;
  const templateId =
    typeof (parsed as { templateId?: unknown }).templateId === "string"
      ? ((parsed as { templateId: string }).templateId as string)
      : "story";
  const requiredSections = parseRequiredSections(
    (parsed as { requiredSections?: unknown }).requiredSections
  );

  const titleCount = blocks.filter((b) => b.type === "title").length;
  const heroCount = blocks.filter((b) => b.type === "hero").length;
  const bodyIndex = blocks.findIndex((b) => b.type === "body");

  if (titleCount > 1) {
    return { ...base, reason: "multiple_title", templateId, blocks, requiredSections };
  }
  if (heroCount > 1) {
    return { ...base, reason: "multiple_hero", templateId, blocks, requiredSections };
  }
  if (bodyIndex < 0) {
    return { ...base, reason: "no_body", templateId, blocks, requiredSections };
  }

  const bodyBlock = blocks[bodyIndex];
  const doc =
    bodyBlock.type === "body"
      ? asDoc(deserializeBodyContent(bodyBlock.data.tiptapJson)) ?? emptyDoc()
      : emptyDoc();

  return {
    editable: true,
    reason: "ok",
    templateId,
    blocks,
    bodyIndex,
    bodyBlockId: typeof bodyBlock.id === "string" ? bodyBlock.id : null,
    doc,
    lockedBlockIds: lockedIds(blocks, bodyIndex),
    bodyRoles: classifyBodyRoles(blocks),
    requiredSections,
  };
}

/** Parse posts.content into the shape the phone editor works with. */
export function parseMobilePostContent(raw: string): MobileContentParse {
  const shape = classifyForPhone(raw);
  if (shape.reason === "legacy_doc" && shape.doc) {
    return { kind: "legacy-doc", doc: shape.doc };
  }
  if (
    shape.editable &&
    shape.blocks &&
    shape.bodyIndex !== null &&
    shape.doc
  ) {
    return {
      kind: "blocks",
      templateId: shape.templateId ?? "story",
      requiredSections: shape.requiredSections,
      blocks: shape.blocks,
      bodyIndex: shape.bodyIndex,
      doc: shape.doc,
      bodyRoles: shape.bodyRoles,
    };
  }
  return { kind: "unsupported", reason: shape.reason };
}

// ---------------------------------------------------------------------
// Block building core (save + preview share this)
// ---------------------------------------------------------------------

interface BuildResult {
  blocks: BlockData[];
  /** Indices in the RESULT array the phone intentionally changed. */
  editedIndices: number[];
  /** Index of an inserted hero block in the result, or null. */
  insertedIndex: number | null;
}

/**
 * Shared block-building core. Syncs the title block (when a title
 * is given), replaces the target body block's TipTap doc (when a
 * doc is given), and syncs the hero block to the featured image
 * (when the field is provided at all): merge in place when a hero
 * exists, insert after the title when missing, and when cleared
 * null the image fields — phone saves never delete a block.
 * Every other block is returned as the exact same object.
 *
 * bodyTarget: a block index, "all" (preview legacy semantics), or
 * null (no body replacement).
 */
function buildBlocksCore(
  baseBlocks: BlockData[],
  input: {
    title?: string;
    bodyDoc: TipTapDoc | null;
    bodyTarget: number | "all" | null;
    featuredImageUrl?: string | null;
  }
): BuildResult {
  const edited = new Set<number>();
  const blocks: BlockData[] = baseBlocks.map((block, i) => {
    if (block.type === "title" && input.title !== undefined) {
      edited.add(i);
      return { ...block, data: { ...block.data, text: input.title } };
    }
    if (
      block.type === "body" &&
      input.bodyDoc &&
      (input.bodyTarget === "all" || input.bodyTarget === i)
    ) {
      edited.add(i);
      return {
        ...block,
        data: {
          tiptapJson: serializeBodyContent(JSON.stringify(input.bodyDoc)),
        },
      };
    }
    return block;
  });

  let insertedIndex: number | null = null;
  if (input.featuredImageUrl !== undefined) {
    const heroIndex = blocks.findIndex((b) => b.type === "hero");
    if (input.featuredImageUrl) {
      if (heroIndex >= 0) {
        const hero = blocks[heroIndex];
        if (hero.type === "hero") {
          blocks[heroIndex] = {
            ...hero,
            data: { ...hero.data, imageUrl: input.featuredImageUrl },
          };
          edited.add(heroIndex);
        }
      } else {
        const titleIndex = blocks.findIndex((b) => b.type === "title");
        const hero: BlockData = {
          id: newBlockId(),
          type: "hero",
          data: { imageUrl: input.featuredImageUrl, alt: "" },
        };
        insertedIndex = titleIndex >= 0 ? titleIndex + 1 : 0;
        blocks.splice(insertedIndex, 0, hero);
        // Indices at/after the insert point shifted by one.
        const shifted = new Set<number>();
        for (const idx of edited) {
          shifted.add(idx >= insertedIndex ? idx + 1 : idx);
        }
        edited.clear();
        for (const idx of shifted) edited.add(idx);
      }
    } else if (heroIndex >= 0) {
      // Cover cleared: keep the hero block, empty its image fields.
      // skip-empty rendering hides it publicly; the slot survives
      // for the computer.
      const hero = blocks[heroIndex];
      if (hero.type === "hero") {
        blocks[heroIndex] = {
          ...hero,
          data: { ...hero.data, imageUrl: "" },
        };
        edited.add(heroIndex);
      }
    }
  }

  return { blocks, editedIndices: [...edited], insertedIndex };
}

/**
 * Serialize the phone editor's full state back into posts.content.
 * Kept for existing callers/tests; the save route uses
 * applyPhonePatch, which only touches what actually changed.
 */
export function buildMobilePostContent(
  parsed: Extract<MobileContentParse, { kind: "blocks" | "legacy-doc" }>,
  input: { title: string; doc: TipTapDoc; featuredImageUrl: string | null }
): string {
  if (parsed.kind === "legacy-doc") {
    return JSON.stringify(input.doc);
  }

  const { blocks } = buildBlocksCore(parsed.blocks, {
    title: input.title,
    bodyDoc: input.doc,
    bodyTarget: parsed.bodyIndex,
    featuredImageUrl: input.featuredImageUrl,
  });

  return JSON.stringify({
    blocks,
    templateId: parsed.templateId,
    ...(parsed.requiredSections
      ? { requiredSections: parsed.requiredSections }
      : {}),
  });
}

/**
 * Blocks for the phone preview overlay (preview plan Slice 1/2):
 * the exact same assembly the save path performs, returned as
 * blocks instead of a serialized envelope so PostRenderer can render
 * unsaved editor state. The body doc is schema-sanitized here —
 * the same sanitizeDoc the server applies before saving — so what
 * she previews is what a save would store.
 */
export function buildPhonePreviewBlocks(input: {
  baseBlocks: BlockData[];
  bodyBlockId: string | null;
  bodyDoc: TipTapDoc | null;
  title: string;
  featuredImageUrl: string | null;
}): BlockData[] {
  const clean = input.bodyDoc
    ? (sanitizeDoc(input.bodyDoc) ?? input.bodyDoc)
    : null;
  let bodyTarget: number | "all" | null = "all";
  if (input.bodyBlockId !== null) {
    const idx = input.baseBlocks.findIndex((b) => b.id === input.bodyBlockId);
    bodyTarget = idx >= 0 ? idx : null;
  }
  // A cover still uploading must never reach the snapshot: only a
  // stored path (set after a successful upload) may become the
  // hero. blob:/data: URLs are pending by definition.
  const featuredImageUrl =
    input.featuredImageUrl &&
    !input.featuredImageUrl.startsWith("blob:") &&
    !input.featuredImageUrl.startsWith("data:")
      ? input.featuredImageUrl
      : null;
  return buildBlocksCore(input.baseBlocks, {
    title: input.title,
    bodyDoc: clean,
    bodyTarget,
    featuredImageUrl,
  }).blocks;
}

// ---------------------------------------------------------------------
// Server-side patch + preservation invariant
// ---------------------------------------------------------------------

export interface PhonePatch {
  /** Undefined = leave the title block untouched. */
  title?: string;
  /** Undefined = leave the body block untouched (dirty-only send). */
  bodyDoc?: TipTapDoc;
  /** Undefined = leave the hero block untouched; null = clear cover. */
  featuredImageUrl?: string | null;
  /**
   * Ids of locked blocks to remove (block-removal feature,
   * 2026-11-30). Validated by validateBlockRemoval before apply:
   * never the title, never the editable body, never the hero
   * (cover-clear owns the hero).
   */
  removeBlockIds?: string[];
  /**
   * Blocks to put back (undo of a removal) at their original
   * index. Validated the same way — never a title, never a
   * duplicate id, never a second hero.
   */
  restoreBlocks?: { block: BlockData; index: number }[];
  /**
   * Prepared content patches for extra blocks (blocks-editable
   * plan, 2026-11-30): whole-data replacements ALREADY validated
   * and merged by lib/blocks/schemas (prepareBlockPatches).
   * applyPhonePatch only swaps the data in; it never sees raw
   * client payloads.
   */
  blockPatches?: { id: string; data: Record<string, unknown> }[];
  /**
   * Brand-new sections to insert (add-section plan, 2026-12-01):
   * blocks ALREADY generated + validated by lib/blocks/schemas
   * (prepareBlockAdds — server defaults, client ids). afterId
   * null = end of post.
   */
  addBlocks?: { block: BlockData; afterId: string | null }[];
  /**
   * Move one section to after another (reorder, 2026-12-01).
   * Validated by validateBlockMove before apply.
   */
  moveBlock?: { id: string; afterId: string };
}

export interface AppliedPhonePatch {
  content: string;
  before: BlockData[];
  after: BlockData[];
  editedIndices: number[];
  insertedIndex: number | null;
  removedIds: string[];
  restoredIds: string[];
  /** Ids whose data was replaced via blockPatches. */
  patchedIds: string[];
  /** Ids of brand-new blocks inserted via addBlocks. */
  addedIds: string[];
  /** The exact added blocks (assertPreserved default check). */
  expectedAdded: BlockData[];
  /** Placement expectations for added blocks. */
  addedPlacement: { id: string; afterId: string | null }[];
  /** The single moved block id, if any. */
  movedId: string | null;
}

/**
 * Apply a phone patch to the CURRENT stored content. Only the
 * fields present in the patch are touched; every other block is
 * preserved as the exact same object. Throws when the content is
 * not phone-editable — callers classify first.
 */
export function applyPhonePatch(
  content: string,
  patch: PhonePatch
): AppliedPhonePatch {
  const shape = classifyForPhone(content);
  if (shape.reason === "legacy_doc") {
    return {
      content: patch.bodyDoc ? JSON.stringify(patch.bodyDoc) : content,
      before: [],
      after: [],
      editedIndices: [],
      insertedIndex: null,
      removedIds: [],
      restoredIds: [],
      patchedIds: [],
      addedIds: [],
      expectedAdded: [],
      addedPlacement: [],
      movedId: null,
    };
  }
  if (!shape.editable || !shape.blocks || shape.bodyIndex === null) {
    throw new Error(`not phone-editable: ${shape.reason}`);
  }

  const removeIds = [...new Set(patch.removeBlockIds ?? [])];
  const restores = patch.restoreBlocks ?? [];
  const validationError = validateBlockRemoval(
    shape.blocks,
    shape.bodyIndex,
    removeIds,
    restores
  );
  if (validationError) {
    throw new Error(`invalid block removal: ${validationError}`);
  }

  // Removals/restores are pure list ops on the stored blocks,
  // applied BEFORE the title/body/hero sync so buildBlocksCore
  // sees the final shape and its edited indices stay in
  // after-space for assertPreserved.
  let working = shape.blocks.filter(
    (b) => !(typeof b.id === "string" && removeIds.includes(b.id))
  );
  const restoredIds: string[] = [];
  for (const { block, index } of [...restores].sort((a, b) => a.index - b.index)) {
    const at = Math.max(0, Math.min(index, working.length));
    working = [...working.slice(0, at), block, ...working.slice(at)];
    restoredIds.push(block.id as string);
  }

  // New sections (add-section plan): insert each after its anchor
  // (null = end). Chained adds sharing an anchor keep request
  // order — each lands after the previously inserted one.
  const addedIds: string[] = [];
  const expectedAdded: BlockData[] = [];
  const addedPlacement: { id: string; afterId: string | null }[] = [];
  const lastInsertedByAnchor = new Map<string, string>();
  for (const add of patch.addBlocks ?? []) {
    const anchorId = add.afterId
      ? (lastInsertedByAnchor.get(add.afterId) ?? add.afterId)
      : null;
    if (anchorId === null) {
      working = [...working, add.block];
    } else {
      const at = working.findIndex((b) => b.id === anchorId);
      if (at < 0) {
        throw new Error(`invalid block add: anchor ${anchorId} not found`);
      }
      working = [
        ...working.slice(0, at + 1),
        add.block,
        ...working.slice(at + 1),
      ];
    }
    if (add.afterId) {
      lastInsertedByAnchor.set(add.afterId, add.block.id as string);
    }
    addedIds.push(add.block.id as string);
    expectedAdded.push(add.block);
    addedPlacement.push({ id: add.block.id as string, afterId: add.afterId });
  }

  // Reorder (add-section plan, Slice 2): move one section to
  // after its anchor. Validated before apply (validateBlockMove);
  // re-checked here so a caller bug is a loud throw, not a write.
  let movedId: string | null = null;
  if (patch.moveBlock) {
    const moveError = validateBlockMove(working, patch.moveBlock);
    if (moveError) {
      throw new Error(`invalid block move: ${moveError}`);
    }
    const from = working.findIndex((b) => b.id === patch.moveBlock!.id);
    const [subject] = working.splice(from, 1);
    const at = working.findIndex((b) => b.id === patch.moveBlock!.afterId);
    working.splice(at + 1, 0, subject);
    movedId = patch.moveBlock.id;
  }

  const bodyIndex = working.findIndex((b) => b.type === "body");
  if (bodyIndex < 0) {
    throw new Error("invalid block removal: no body block would remain");
  }

  // Prepared block patches (blocks-editable plan): swap in the
  // validated data, resolved against the post-removal array (op
  // order: removals → restores → blockPatches). A patch whose
  // target vanished (removed in the same request) is a caller bug
  // — the composite rejects overlaps before this point.
  const patchedIds: string[] = [];
  const patchedIndices = new Set<number>();
  for (const bp of patch.blockPatches ?? []) {
    const idx = working.findIndex((b) => b.id === bp.id);
    if (idx < 0) {
      throw new Error(`invalid block patch: block ${bp.id} not found`);
    }
    working = working.map((b, i) =>
      i === idx ? ({ ...b, data: bp.data } as unknown as BlockData) : b
    );
    patchedIds.push(bp.id);
    patchedIndices.add(idx);
  }

  const result = buildBlocksCore(working, {
    title: patch.title,
    bodyDoc: patch.bodyDoc ?? null,
    bodyTarget: bodyIndex,
    featuredImageUrl: patch.featuredImageUrl,
  });

  // buildBlocksCore may insert a hero, shifting indices at/after
  // the insert point — patched indices follow the same shift.
  const editedIndices = new Set(result.editedIndices);
  for (const idx of patchedIndices) {
    editedIndices.add(
      result.insertedIndex !== null && idx >= result.insertedIndex
        ? idx + 1
        : idx
    );
  }

  return {
    content: JSON.stringify({
      blocks: result.blocks,
      templateId: shape.templateId ?? "story",
      ...(shape.requiredSections
        ? { requiredSections: shape.requiredSections }
        : {}),
    }),
    before: shape.blocks,
    after: result.blocks,
    editedIndices: [...editedIndices],
    insertedIndex: result.insertedIndex,
    removedIds: removeIds,
    restoredIds,
    patchedIds,
    addedIds,
    expectedAdded,
    addedPlacement,
    movedId,
  };
}

/**
 * Validate a phone block-removal/restore request against the
 * stored blocks. Returns an error message, or null when valid.
 * The title block, the editable (first) body block, and the hero
 * can never be removed from the phone; restores can never add a
 * title, a duplicate id, or a second hero.
 */
export function validateBlockRemoval(
  blocks: BlockData[],
  bodyIndex: number,
  removeBlockIds: string[] | undefined,
  restoreBlocks: { block: BlockData; index: number }[] | undefined
): string | null {
  const removeIds = [...new Set(removeBlockIds ?? [])];
  for (const id of removeIds) {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return "That section isn't in this post anymore.";
    const block = blocks[idx];
    if (block.type === "title") return "The title can't be removed.";
    if (idx === bodyIndex) return "Your writing section can't be removed.";
    if (block.type === "hero") return "Use the cover photo control for the cover.";
  }
  const survivingIds = new Set(
    blocks
      .filter((b) => !(typeof b.id === "string" && removeIds.includes(b.id)))
      .map((b) => b.id)
      .filter((id): id is string => typeof id === "string")
  );
  const heroRemains = blocks.some(
    (b) =>
      b.type === "hero" &&
      !(typeof b.id === "string" && removeIds.includes(b.id))
  );
  for (const { block, index } of restoreBlocks ?? []) {
    if (!block || typeof block.id !== "string" || !block.id) {
      return "That section couldn't be restored.";
    }
    if (typeof block.type !== "string" || !block.type) {
      return "That section couldn't be restored.";
    }
    if (block.type === "title") return "The title can't be restored that way.";
    if (block.type === "hero" && heroRemains) {
      return "This post already has a cover photo.";
    }
    if (survivingIds.has(block.id)) {
      return "That section is already in this post.";
    }
    if (!Number.isInteger(index) || index < 0) {
      return "That section couldn't be restored.";
    }
    survivingIds.add(block.id);
  }
  return null;
}

/**
 * Validate a phone block move (reorder, add-section plan Slice 2)
 * against the stored blocks. Returns an error message, or null
 * when valid.
 *
 * Anchoring (Naat's call): the movable region starts after the
 * title+hero prefix — sections may sit above the first body, but
 * nothing enters the prefix. The first (editable) body can never
 * be moved and no other body may land above it, so the phone's
 * editable body never changes identity. Unknown types are never
 * move subjects (other blocks may hop over them).
 */
export function validateBlockMove(
  blocks: BlockData[],
  move: { id: string; afterId: string }
): string | null {
  const idx = blocks.findIndex((b) => b.id === move.id);
  if (idx < 0) return "That section isn't in this post anymore.";
  const block = blocks[idx];
  if (block.type === "title") return "The title can't be moved.";
  if (block.type === "hero") return "Use the cover photo control for the cover.";
  const firstBodyIndex = blocks.findIndex((b) => b.type === "body");
  if (idx === firstBodyIndex) return "Your writing section can't be moved.";
  if (block.type !== "body" && !isEditablePhoneBlockType(block.type)) {
    return "That section can only be moved on the computer.";
  }
  const prefixEnd = titleHeroPrefixEnd(blocks);
  if (idx <= prefixEnd) {
    return "That section can only be moved on the computer.";
  }
  if (move.afterId === move.id) return "That section couldn't be moved there.";
  const anchorIdx = blocks.findIndex((b) => b.id === move.afterId);
  if (anchorIdx < 0) return "That section couldn't be moved there.";
  if (anchorIdx < prefixEnd) return "That section couldn't be moved there.";
  if (block.type === "body" && anchorIdx < firstBodyIndex) {
    return "That section couldn't be moved there.";
  }
  return null;
}

/** Strict canonical form for preservation checks (keeps nulls). */
function strictCanonical(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        out[key] = walk((v as Record<string, unknown>)[key]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

/**
 * Extra expectations for the add-section / reorder ops
 * (add-section plan, 2026-12-01). All optional; absent = the
 * pre-existing removal/restore/patch semantics.
 */
export interface PreservationExtra {
  /** Ids of brand-new blocks the server added. */
  addedIds?: string[];
  /** The exact blocks added — after-blocks with these ids must deep-equal them. */
  expectedAdded?: BlockData[];
  /** Placement expectations: added id immediately after afterId (null = last). */
  addedPlacement?: { id: string; afterId: string | null }[];
  /** The single block intentionally moved, if any. */
  movedId?: string | null;
}

/** Sequence of block keys (id, or positional token for id-less blocks). */
function keySequence(blocks: BlockData[]): string[] {
  let anon = 0;
  return blocks.map((b) =>
    typeof b.id === "string" && b.id ? `id:${b.id}` : `anon:${anon++}`
  );
}

function titleHeroPrefixEnd(blocks: BlockData[]): number {
  const titleIndex = blocks.findIndex((b) => b.type === "title");
  const heroIndex = blocks.findIndex((b) => b.type === "hero");
  return Math.max(titleIndex, heroIndex);
}

/**
 * Runtime invariant (templates plan, Slice 2; extended for block
 * removal, 2026-11-30; restructured for add-section + reorder,
 * 2026-12-01): a phone patch may only change the blocks it owns.
 *
 * Structure (Claude's precise form, add-section consensus):
 *  - ids unique in before and after;
 *  - result id set = (old − removed) ∪ restored ∪ added ∪
 *    {inserted hero}, exactly — nothing unrequested appears or
 *    vanishes;
 *  - non-edited survivors canonical-deep-equal per id (key-order
 *    insensitive, undefined≡missing); edited survivors keep id +
 *    type, data may change;
 *  - order: survivors' relative order identical once the single
 *    moved id (if any) is removed from both sequences;
 *  - added blocks deep-equal the server-generated defaults and
 *    sit immediately after their anchor (or last);
 *  - when adds/moves are in play: the title+hero prefix is
 *    identical in ids+positions, body blocks keep their relative
 *    order, and the first body stays the first body.
 *
 * Throws on violation — the save route turns that into a loud 500
 * and writes nothing.
 */
export function assertPreserved(
  before: BlockData[],
  after: BlockData[],
  editedIndices: number[],
  insertedIndex: number | null,
  removedIds: string[] = [],
  restoredIds: string[] = [],
  extra: PreservationExtra = {}
): void {
  const removed = new Set(removedIds);
  const restored = new Set(restoredIds);
  const added = new Set(extra.addedIds ?? []);
  const movedId = extra.movedId ?? null;

  const expectedLength =
    before.length -
    removed.size +
    restored.size +
    added.size +
    (insertedIndex !== null ? 1 : 0);
  if (after.length !== expectedLength) {
    throw new Error(
      `preservation: length changed ${before.length} -> ${after.length}`
    );
  }
  if (insertedIndex !== null && after[insertedIndex]?.type !== "hero") {
    throw new Error("preservation: inserted block is not a hero");
  }

  // Id uniqueness (both sides — a duplicate id makes every
  // id-addressed op ambiguous).
  const stringIds = (blocks: BlockData[]): string[] =>
    blocks
      .map((b) => b.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
  const beforeIds = stringIds(before);
  const afterIdsList = stringIds(after);
  if (new Set(beforeIds).size !== beforeIds.length) {
    throw new Error("preservation: duplicate block id in stored content");
  }
  if (new Set(afterIdsList).size !== afterIdsList.length) {
    throw new Error("preservation: duplicate block id in result");
  }
  const afterIds = new Set(afterIdsList);
  const beforeById = new Map<string, BlockData>();
  for (const b of before) {
    if (typeof b.id === "string" && b.id) beforeById.set(b.id, b);
  }

  for (const id of removed) {
    if (afterIds.has(id)) {
      throw new Error(`preservation: removed block ${id} still present`);
    }
  }
  for (const id of restored) {
    if (!afterIds.has(id)) {
      throw new Error(`preservation: restored block ${id} missing`);
    }
  }
  for (const id of added) {
    if (!afterIds.has(id)) {
      throw new Error(`preservation: added block ${id} missing`);
    }
  }

  // Set equality: (old − removed) ∪ restored ∪ added ∪ {inserted hero}.
  const expectedIds = new Set<string>();
  for (const id of beforeIds) {
    if (!removed.has(id)) expectedIds.add(id);
  }
  for (const id of restored) expectedIds.add(id);
  for (const id of added) expectedIds.add(id);
  if (insertedIndex !== null) {
    const heroId = after[insertedIndex]?.id;
    if (typeof heroId === "string" && heroId) expectedIds.add(heroId);
  }
  if (
    expectedIds.size !== afterIds.size ||
    [...expectedIds].some((id) => !afterIds.has(id))
  ) {
    throw new Error("preservation: block id set changed unexpectedly");
  }

  // Per-id equality for survivors; positional pairing for id-less
  // blocks (they can't be addressed by id ops, but title/body/hero
  // sync can edit them by type).
  const edited = new Set(editedIndices);
  const beforeAnon = before.filter(
    (b) => !(typeof b.id === "string" && b.id)
  );
  let anonSeen = 0;
  for (let afterIdx = 0; afterIdx < after.length; afterIdx++) {
    if (afterIdx === insertedIndex) continue;
    const block = after[afterIdx];
    if (typeof block.id === "string" && block.id) {
      if (restored.has(block.id) || added.has(block.id)) continue;
      const expected = beforeById.get(block.id);
      if (!expected) {
        throw new Error("preservation: unrequested block appeared");
      }
      if (edited.has(afterIdx)) {
        if (block.type !== expected.type) {
          throw new Error(
            `preservation: edited block (${expected.type}) changed identity`
          );
        }
        continue;
      }
      if (strictCanonical(expected) !== strictCanonical(block)) {
        throw new Error(
          `preservation: block (${expected.type}) mutated or moved`
        );
      }
    } else {
      const expected = beforeAnon[anonSeen++];
      if (!expected) {
        throw new Error("preservation: unrequested block appeared");
      }
      if (edited.has(afterIdx)) {
        if (block.type !== expected.type) {
          throw new Error(
            `preservation: edited block (${expected.type}) changed identity`
          );
        }
        continue;
      }
      if (strictCanonical(expected) !== strictCanonical(block)) {
        throw new Error(
          `preservation: block (${expected.type}) mutated or moved`
        );
      }
    }
  }
  if (anonSeen !== beforeAnon.length) {
    throw new Error("preservation: a surviving block vanished");
  }

  // Order: survivors' relative order identical once the moved id
  // (≤1) is removed from both sequences.
  const survivorKeys = (blocks: BlockData[], exclude: Set<string>) =>
    keySequence(blocks).filter((k) => !exclude.has(k));
  const beforeKeys = survivorKeys(
    before,
    new Set([...removed].map((id) => `id:${id}`))
  );
  const afterExclude = new Set<string>([
    ...[...restored].map((id) => `id:${id}`),
    ...[...added].map((id) => `id:${id}`),
  ]);
  if (insertedIndex !== null) {
    const heroId = after[insertedIndex]?.id;
    if (typeof heroId === "string" && heroId) afterExclude.add(`id:${heroId}`);
  }
  const afterKeys = survivorKeys(after, afterExclude);
  const stripMoved = (keys: string[]) =>
    movedId ? keys.filter((k) => k !== `id:${movedId}`) : keys;
  const beforeOrder = stripMoved(beforeKeys);
  const afterOrder = stripMoved(afterKeys);
  if (
    beforeOrder.length !== afterOrder.length ||
    beforeOrder.some((k, i) => k !== afterOrder[i])
  ) {
    throw new Error("preservation: surviving blocks changed order");
  }

  // Added blocks: deep-equal the server defaults + placement.
  for (const expected of extra.expectedAdded ?? []) {
    const got = after.find((b) => b.id === expected.id);
    if (!got || strictCanonical(got) !== strictCanonical(expected)) {
      throw new Error("preservation: added block differs from its default");
    }
  }
  for (const place of extra.addedPlacement ?? []) {
    const idx = after.findIndex((b) => b.id === place.id);
    if (idx < 0) {
      throw new Error("preservation: added block missing for placement");
    }
    // Between the anchor and the added block (or after an
    // end-inserted block) only other added blocks — and a hero
    // inserted by the same patch — may sit. Survivors may not.
    const isTransient = (b: BlockData, i: number) =>
      i === insertedIndex ||
      (typeof b.id === "string" && added.has(b.id));
    if (place.afterId === null) {
      const followers = after
        .slice(idx + 1)
        .filter((b, j) => !isTransient(b, idx + 1 + j));
      if (followers.length > 0) {
        throw new Error("preservation: added block is not last");
      }
    } else {
      const anchorIdx = after.findIndex((b) => b.id === place.afterId);
      if (anchorIdx < 0 || idx <= anchorIdx) {
        throw new Error("preservation: added block misplaced");
      }
      const between = after
        .slice(anchorIdx + 1, idx)
        .filter((b, j) => !isTransient(b, anchorIdx + 1 + j));
      if (between.length > 0) {
        throw new Error("preservation: added block misplaced");
      }
    }
  }

  // Structural-op guards (add/move only — restores may legally
  // land anywhere, so these don't apply to the older ops).
  if (added.size > 0 || movedId) {
    const beforePrefix = titleHeroPrefixEnd(before);
    const afterPrefix = titleHeroPrefixEnd(after);
    if (beforePrefix !== afterPrefix) {
      throw new Error("preservation: title/hero prefix moved");
    }
    const beforePrefixKeys = keySequence(before.slice(0, beforePrefix + 1));
    const afterPrefixKeys = keySequence(after.slice(0, afterPrefix + 1));
    if (
      beforePrefixKeys.length !== afterPrefixKeys.length ||
      beforePrefixKeys.some((k, i) => k !== afterPrefixKeys[i])
    ) {
      throw new Error("preservation: title/hero prefix changed");
    }
    // Body blocks keep their relative order; the first body stays
    // first (the phone's editable body is pinned by identity).
    // Added bodies are new keys — survivors compare without them,
    // and no added body may land above the first surviving body.
    // The single moved block is exempt (order-minus-moved, like
    // the general order check above) so a text section may be
    // reordered past another text section (multi-body plan).
    const bodyKeys = (blocks: BlockData[]) =>
      keySequence(blocks.filter((b) => b.type === "body"));
    const beforeBodies = bodyKeys(before);
    const afterBodiesAll = bodyKeys(after);
    const stripMovedBody = (keys: string[]) =>
      movedId ? keys.filter((k) => k !== `id:${movedId}`) : keys;
    const afterBodies = stripMovedBody(
      afterBodiesAll.filter(
        (k) => !(k.startsWith("id:") && added.has(k.slice(3)))
      )
    );
    const beforeBodiesCmp = stripMovedBody(beforeBodies);
    if (
      beforeBodiesCmp.length !== afterBodies.length ||
      beforeBodiesCmp.some((k, i) => k !== afterBodies[i])
    ) {
      throw new Error("preservation: body blocks changed order");
    }
    if (
      beforeBodies.length > 0 &&
      afterBodiesAll[0] !== beforeBodies[0]
    ) {
      throw new Error("preservation: first body changed identity");
    }
  }
}

/**
 * Envelope guard: a phone patch must never change the post's
 * templateId or its required-section snapshot (pass4-seams R6).
 * applyPhonePatch rebuilds the envelope from the classified shape,
 * so this holds by construction — the check exists so a future
 * regression is a loud 500, not silent drift.
 */
export function assertTemplatePreserved(
  beforeContent: string,
  afterContent: string
): void {
  const before = classifyForPhone(beforeContent);
  const after = classifyForPhone(afterContent);
  if (before.templateId !== after.templateId) {
    throw new Error("preservation: templateId changed");
  }
  if (
    JSON.stringify(before.requiredSections) !==
    JSON.stringify(after.requiredSections)
  ) {
    throw new Error("preservation: requiredSections changed");
  }
}

/**
 * Required sections for the default phone create: it seeds exactly
 * a title + body (not a template's block set), so those two are
 * its required sections — the same bar the phone has always
 * applied (title + words), now recorded as the post's snapshot
 * (pass4-seams R6). Labels match the story starter's.
 */
const DEFAULT_REQUIRED_SECTIONS: RequiredSection[] = [
  { type: "title", label: "Article Title" },
  { type: "body", label: "Main Content" },
];

/** Content for a brand-new phone-created post. */
export function createMobilePostContent(title: string): string {
  const parsed = parseMobilePostContent("");
  if (parsed.kind !== "blocks") {
    // Unreachable: "" always parses as blocks.
    return JSON.stringify({
      blocks: [],
      templateId: "story",
      requiredSections: DEFAULT_REQUIRED_SECTIONS,
    });
  }
  return withRequiredSections(
    buildMobilePostContent(parsed, {
      title,
      doc: emptyDoc(),
      featuredImageUrl: null,
    }),
    DEFAULT_REQUIRED_SECTIONS
  );
}

// ---------------------------------------------------------------------
// Round-trip guard
// ---------------------------------------------------------------------

let cachedSchema: ReturnType<typeof getSchema> | null = null;

function editorSchema() {
  if (!cachedSchema) {
    cachedSchema = getSchema(buildExtensions({ forEditor: true }));
  }
  return cachedSchema;
}

/** Canonical form for comparison: sorted keys, null attrs dropped. */
function canonical(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        const val = (v as Record<string, unknown>)[key];
        if (val === null || val === undefined) continue;
        const walked = walk(val);
        if (
          key === "attrs" &&
          walked &&
          typeof walked === "object" &&
          Object.keys(walked as Record<string, unknown>).length === 0
        ) {
          continue;
        }
        out[key] = walked;
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

/**
 * Parse a TipTap doc through the shared editor schema and serialize
 * it back. Returns the schema-clean doc, or null when the doc uses
 * nodes/marks the schema doesn't know (fromJSON throws) — the signal
 * to show the post read-only instead of editing it.
 */
export function sanitizeDoc(doc: unknown): TipTapDoc | null {
  const asDocValue = asDoc(doc);
  if (!asDocValue) return null;
  try {
    const node = PMNode.fromJSON(editorSchema(), asDocValue);
    return node.toJSON() as TipTapDoc;
  } catch {
    return null;
  }
}

/**
 * True when a doc survives a parse→serialize round-trip through the
 * shared schema unchanged (modulo null attrs). The editor uses this
 * as its runtime guard before enabling editing.
 */
export function isRoundTripStable(doc: unknown): boolean {
  const clean = sanitizeDoc(doc);
  if (!clean) return false;
  return canonical(clean) === canonical(doc);
}

/**
 * Canonical comparison form of a TipTap doc (sorted keys, null
 * attrs dropped) — the body sheet's dirty guard compares the live
 * doc against the opened doc in this form, so TipTap re-serialization
 * noise (key order, null attrs) never counts as an edit.
 */
export function canonicalDocJson(doc: unknown): string {
  return canonical(doc);
}

/** Plain text of a TipTap doc (for excerpts + emptiness checks). */
export function docPlainText(doc: unknown): string {
  const INLINE = new Set(["text", "hardBreak"]);
  const walk = (node: any): string => {
    if (!node || typeof node !== "object") return "";
    if (typeof node.text === "string") return node.text;
    if (!Array.isArray(node.content)) return "";
    const parts = node.content.map(walk);
    const hasBlockChild = node.content.some(
      (child: any) => child?.type && !INLINE.has(child.type)
    );
    return parts.join(hasBlockChild ? " " : "");
  };
  return walk(doc).replace(/\s+/g, " ").trim();
}

/** Auto-excerpt: first ~160 chars of body text, cut on a word edge. */
export function autoExcerpt(doc: unknown): string {
  const text = docPlainText(doc);
  if (text.length <= 160) return text;
  const cut = text.slice(0, 160);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trim() + "…";
}

/** 320px thumb URL for a stored featured image (library paths only). */
export function featuredThumb320(featuredImage: string | null): string | null {
  if (!featuredImage) return null;
  if (/\/api\/uploads\/itinerary-photos\/[A-Za-z0-9_-]+\.webp$/.test(featuredImage)) {
    return featuredImage.replace(/\.webp$/, "-320.webp");
  }
  return featuredImage;
}
