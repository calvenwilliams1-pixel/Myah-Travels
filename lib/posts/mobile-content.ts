// Mobile post content shape handling (/m/posts, migration 0042).
//
// posts.content is block JSON — { blocks: BlockData[], templateId } —
// where a "body" block carries TipTap JSON in a versioned envelope
// (see lib/editor/body-content.ts). The phone editor edits exactly one
// body block's TipTap doc. Everything else about the post (title
// block, hero block, template) is preserved structurally.
//
// Editable rule: the post is editable on the phone only when its
// blocks are a subset of { title (≤1), hero (≤1), body (exactly 1) }
// — the shape the phone itself creates. Anything richer (galleries,
// quotes, pros/cons, multiple body blocks) is "desktop layout": the
// phone shows it read-only rather than risk mangling it. Legacy bare
// TipTap docs (pre-block content) are editable and stay in that shape.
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

/** Parse posts.content into the shape the phone editor works with. */
export function parseMobilePostContent(raw: string): MobileContentParse {
  if (!raw || !raw.trim()) {
    // Brand-new/empty content: treat as a fresh single-body post.
    return {
      kind: "blocks",
      templateId: "story",
      blocks: [
        { id: newBlockId(), type: "title", data: { text: "", level: 1 } },
        {
          id: newBlockId(),
          type: "body",
          data: { tiptapJson: serializeBodyContent(JSON.stringify(emptyDoc())) },
        },
      ],
      bodyIndex: 1,
      doc: emptyDoc(),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unsupported", reason: "not-json" };
  }

  // Legacy bare TipTap doc.
  const bareDoc = asDoc(parsed);
  if (bareDoc) {
    return { kind: "legacy-doc", doc: bareDoc };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { blocks?: unknown }).blocks)
  ) {
    return { kind: "unsupported", reason: "unknown-shape" };
  }

  const blocks = (parsed as { blocks: BlockData[] }).blocks;
  const templateId =
    typeof (parsed as { templateId?: unknown }).templateId === "string"
      ? ((parsed as { templateId: string }).templateId as string)
      : "story";

  const bodyIndexes = blocks
    .map((b, i) => (b.type === "body" ? i : -1))
    .filter((i) => i >= 0);
  const titleCount = blocks.filter((b) => b.type === "title").length;
  const heroCount = blocks.filter((b) => b.type === "hero").length;
  const hasOtherTypes = blocks.some(
    (b) => b.type !== "title" && b.type !== "hero" && b.type !== "body"
  );

  if (hasOtherTypes || bodyIndexes.length !== 1 || titleCount > 1 || heroCount > 1) {
    return { kind: "unsupported", reason: "desktop-layout" };
  }

  const bodyIndex = bodyIndexes[0];
  const bodyBlock = blocks[bodyIndex];
  const doc =
    bodyBlock.type === "body"
      ? asDoc(deserializeBodyContent(bodyBlock.data.tiptapJson)) ?? emptyDoc()
      : emptyDoc();

  return { kind: "blocks", templateId, blocks, bodyIndex, doc };
}

/**
 * Shared block-building core for save AND preview (preview plan
 * Slice 1). Given the post's existing blocks, sync the title block
 * to the post title, replace the edited body block's TipTap doc
 * (bodyBlockId null = every body block — the save path, where the
 * phone shape has exactly one), and sync the hero block to the
 * featured image (inserted after the title when missing, removed
 * when cleared). Every other block is preserved untouched.
 */
function buildBlocks(
  baseBlocks: BlockData[],
  input: {
    title: string;
    bodyDoc: TipTapDoc | null;
    bodyBlockId: string | null;
    featuredImageUrl: string | null;
  }
): BlockData[] {
  const blocks: BlockData[] = baseBlocks.map((block) => {
    if (block.type === "title") {
      return { ...block, data: { ...block.data, text: input.title } };
    }
    if (
      block.type === "body" &&
      input.bodyDoc &&
      (input.bodyBlockId === null || block.id === input.bodyBlockId)
    ) {
      return {
        ...block,
        data: {
          tiptapJson: serializeBodyContent(JSON.stringify(input.bodyDoc)),
        },
      };
    }
    return block;
  });

  const heroIndex = blocks.findIndex((b) => b.type === "hero");
  if (input.featuredImageUrl) {
    if (heroIndex >= 0) {
      const hero = blocks[heroIndex];
      if (hero.type === "hero") {
        blocks[heroIndex] = {
          ...hero,
          data: { ...hero.data, imageUrl: input.featuredImageUrl },
        };
      }
    } else {
      const titleIndex = blocks.findIndex((b) => b.type === "title");
      const hero: BlockData = {
        id: newBlockId(),
        type: "hero",
        data: { imageUrl: input.featuredImageUrl, alt: "" },
      };
      blocks.splice(titleIndex >= 0 ? titleIndex + 1 : 0, 0, hero);
    }
  } else if (heroIndex >= 0) {
    blocks.splice(heroIndex, 1);
  }

  return blocks;
}

/**
 * Serialize the phone editor's state back into posts.content.
 * For block posts: title block text follows the post title, the hero
 * block follows the featured image (inserted after the title when
 * missing, removed when the featured image is cleared), and the body
 * block gets the new TipTap doc in the v1 envelope. Other blocks are
 * preserved untouched.
 */
export function buildMobilePostContent(
  parsed: Extract<MobileContentParse, { kind: "blocks" | "legacy-doc" }>,
  input: { title: string; doc: TipTapDoc; featuredImageUrl: string | null }
): string {
  if (parsed.kind === "legacy-doc") {
    return JSON.stringify(input.doc);
  }

  const blocks = buildBlocks(parsed.blocks, {
    title: input.title,
    bodyDoc: input.doc,
    bodyBlockId: null,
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
 * she previews is what a save would store. (If sanitization ever
 * rejected an editor-produced doc, fall back to the raw doc rather
 * than previewing nothing; editor docs are schema-clean by
 * construction.)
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
  return buildBlocks(input.baseBlocks, {
    title: input.title,
    bodyDoc: clean,
    bodyBlockId: input.bodyBlockId,
    featuredImageUrl: input.featuredImageUrl,
  });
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
