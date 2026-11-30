// Mobile post content shape handling (/m/posts, migration 0042;
// templates dual-version plan, 2026-11-30).
//
// posts.content is block JSON — { blocks: BlockData[], templateId } —
// where a "body" block carries TipTap JSON in a versioned envelope
// (see lib/editor/body-content.ts). The phone editor edits the FIRST
// body block's TipTap doc plus the title and cover. Every other
// block (gallery, pros/cons, verdict, later body blocks, unknown
// future types) is preserved untouched — the phone never drops,
// reorders, or mutates a block it doesn't own.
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

export type TipTapDoc = {
  type: "doc";
  content?: unknown[];
  [key: string]: unknown;
};

export type MobileContentParse =
  | {
      kind: "blocks";
      templateId: string;
      blocks: BlockData[];
      bodyIndex: number;
      doc: TipTapDoc;
    }
  | { kind: "legacy-doc"; doc: TipTapDoc }
  | { kind: "unsupported"; reason: string };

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

  const titleCount = blocks.filter((b) => b.type === "title").length;
  const heroCount = blocks.filter((b) => b.type === "hero").length;
  const bodyIndex = blocks.findIndex((b) => b.type === "body");

  if (titleCount > 1) {
    return { ...base, reason: "multiple_title", templateId, blocks };
  }
  if (heroCount > 1) {
    return { ...base, reason: "multiple_hero", templateId, blocks };
  }
  if (bodyIndex < 0) {
    return { ...base, reason: "no_body", templateId, blocks };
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
      blocks: shape.blocks,
      bodyIndex: shape.bodyIndex,
      doc: shape.doc,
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

  return JSON.stringify({ blocks, templateId: parsed.templateId });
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
  return buildBlocksCore(input.baseBlocks, {
    title: input.title,
    bodyDoc: clean,
    bodyTarget,
    featuredImageUrl: input.featuredImageUrl,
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
}

export interface AppliedPhonePatch {
  content: string;
  before: BlockData[];
  after: BlockData[];
  editedIndices: number[];
  insertedIndex: number | null;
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
    };
  }
  if (!shape.editable || !shape.blocks || shape.bodyIndex === null) {
    throw new Error(`not phone-editable: ${shape.reason}`);
  }

  const result = buildBlocksCore(shape.blocks, {
    title: patch.title,
    bodyDoc: patch.bodyDoc ?? null,
    bodyTarget: shape.bodyIndex,
    featuredImageUrl: patch.featuredImageUrl,
  });

  return {
    content: JSON.stringify({
      blocks: result.blocks,
      templateId: shape.templateId ?? "story",
    }),
    before: shape.blocks,
    after: result.blocks,
    editedIndices: result.editedIndices,
    insertedIndex: result.insertedIndex,
  };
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
 * Runtime invariant (templates plan, Slice 2): a phone patch may
 * only change the blocks it owns. Every other block must survive
 * deep-equal, in the same relative order; the only length change
 * allowed is one inserted hero. Throws on violation — the save
 * route turns that into a loud 500 and writes nothing.
 */
export function assertPreserved(
  before: BlockData[],
  after: BlockData[],
  editedIndices: number[],
  insertedIndex: number | null
): void {
  const expectedLength = before.length + (insertedIndex !== null ? 1 : 0);
  if (after.length !== expectedLength) {
    throw new Error(
      `preservation: length changed ${before.length} -> ${after.length}`
    );
  }
  if (insertedIndex !== null && after[insertedIndex]?.type !== "hero") {
    throw new Error("preservation: inserted block is not a hero");
  }
  const edited = new Set(editedIndices);
  for (let afterIdx = 0; afterIdx < after.length; afterIdx++) {
    if (afterIdx === insertedIndex) continue;
    const beforeIdx =
      insertedIndex !== null && afterIdx > insertedIndex
        ? afterIdx - 1
        : afterIdx;
    if (edited.has(afterIdx)) continue;
    if (strictCanonical(before[beforeIdx]) !== strictCanonical(after[afterIdx])) {
      throw new Error(
        `preservation: block ${beforeIdx} (${before[beforeIdx]?.type}) mutated`
      );
    }
  }
}

/** Content for a brand-new phone-created post. */
export function createMobilePostContent(title: string): string {
  const parsed = parseMobilePostContent("");
  if (parsed.kind !== "blocks") {
    // Unreachable: "" always parses as blocks.
    return JSON.stringify({ blocks: [], templateId: "story" });
  }
  return buildMobilePostContent(parsed, {
    title,
    doc: emptyDoc(),
    featuredImageUrl: null,
  });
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
