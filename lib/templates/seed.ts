// Shared template seeding (templates dual-version plan, Slice 1).
//
// One seed path for both surfaces: starting a post from a template
// on the desktop BlockEditor and on the phone produce the same
// starting blocks. The phone passes the post title + an empty
// TipTap doc (in the v1 envelope so the phone editor round-trips
// it); the desktop passes nothing and gets registry defaults,
// exactly as its old inline loader did.

import { getBlockDefinition } from "@/lib/blocks/registry";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData, BlockType, Template } from "@/types/blocks";

/** Block types a new post would start with (mirrors BlockEditor). */
export function templateSeedTypes(template: Template): BlockType[] {
  if (Array.isArray(template.layout) && template.layout.length > 0) {
    return [...template.layout];
  }
  const sections = Array.isArray(template.sections) ? template.sections : [];
  return sections.filter((s) => s.state === "required").map((s) => s.type);
}

/** Empty TipTap doc — same shape as lib/posts/mobile-content's emptyDoc. */
function emptyBodyDoc(): unknown {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

export interface SeedOptions {
  /** When given, the title block carries this text (phone create). */
  title?: string;
  /**
   * When given, body blocks carry this TipTap doc in the v1
   * envelope (phone create passes an empty doc). When omitted,
   * body blocks keep the registry default (desktop behaviour).
   */
  bodyDoc?: unknown;
}

/**
 * Seed every starting block of a template with registry defaults.
 * Unknown block types are skipped (with a warning) rather than
 * crashing the editor — same guard the desktop loader had.
 */
export function seedBlocksForTemplate(
  template: Template,
  opts: SeedOptions = {}
): BlockData[] {
  const blocks: BlockData[] = [];
  for (const type of templateSeedTypes(template)) {
    const def = getBlockDefinition(type);
    if (!def || typeof def.getDefaultData !== "function") {
      console.warn(
        "[seed] unknown block type in template " + template.id + ":",
        type
      );
      continue;
    }
    const block = def.getDefaultData();
    if (block.type === "title" && opts.title !== undefined) {
      blocks.push({ ...block, data: { text: opts.title, level: 1 } });
    } else if (block.type === "body" && opts.bodyDoc !== undefined) {
      blocks.push({
        ...block,
        data: { tiptapJson: serializeBodyContent(JSON.stringify(opts.bodyDoc)) },
      });
    } else {
      blocks.push(block);
    }
  }
  return blocks;
}

/** Empty body doc for phone-created posts (exported for callers). */
export function emptySeedBodyDoc(): unknown {
  return emptyBodyDoc();
}
