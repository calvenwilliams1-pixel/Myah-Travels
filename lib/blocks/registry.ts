import { BlockType, BlockData } from "@/types/blocks";
import { deserializeBodyContent } from "@/lib/editor/body-content";

export interface BlockDefinition {
  type: BlockType;
  label: string;
  icon: string;
  description: string;
  getDefaultData: () => BlockData;
  /**
   * True when the block carries no user-authored content (templates
   * dual-version plan, Slice 0). PostRenderer skips empty blocks so
   * a post published from the phone never shows placeholder boxes
   * for sections that wait for the computer. Conservative: any
   * authored content — a verdict rating with no text, hero overlay
   * text with no image — counts as NOT empty.
   */
  isEmpty: (data: BlockData["data"]) => boolean;
}

/** Any non-whitespace text anywhere in a TipTap doc? */
function docHasText(doc: unknown): boolean {
  if (!doc || typeof doc !== "object") return false;
  const node = doc as { text?: unknown; content?: unknown };
  if (typeof node.text === "string" && node.text.trim().length > 0) {
    return true;
  }
  if (Array.isArray(node.content)) {
    return node.content.some(docHasText);
  }
  return false;
}

const nonEmpty = (v: unknown): boolean =>
  typeof v === "string" && v.trim().length > 0;

export const BLOCK_REGISTRY: Record<BlockType, BlockDefinition> = {
  title: {
    type: "title",
    label: "Title",
    icon: "📝",
    description: "Section heading",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "title",
      data: { text: "", level: 2 },
    }),
    isEmpty: (data) => !nonEmpty((data as { text?: unknown }).text),
  },
  body: {
    type: "body",
    label: "Body",
    icon: "📄",
    description: "Rich text content",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "body",
      data: { tiptapJson: "" },
    }),
    isEmpty: (data) => {
      const raw = (data as { tiptapJson?: unknown }).tiptapJson;
      if (typeof raw !== "string" || !raw.trim()) return true;
      return !docHasText(deserializeBodyContent(raw));
    },
  },
  hero: {
    type: "hero",
    label: "Hero Image",
    icon: "🖼️",
    description: "Large featured image",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "hero",
      data: { imageUrl: "", alt: "", size: "large" as const },
    }),
    isEmpty: (data) => {
      const d = data as {
        imageUrl?: unknown;
        caption?: unknown;
        overlayTitle?: unknown;
        overlaySubtitle?: unknown;
        overlayCaption?: unknown;
      };
      return (
        !nonEmpty(d.imageUrl) &&
        !nonEmpty(d.caption) &&
        !nonEmpty(d.overlayTitle) &&
        !nonEmpty(d.overlaySubtitle) &&
        !nonEmpty(d.overlayCaption)
      );
    },
  },
  image: {
    type: "image",
    label: "Image",
    icon: "🖼️",
    description: "Single image with caption",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "image",
      data: { imageUrl: "", alt: "" },
    }),
    isEmpty: (data) => !nonEmpty((data as { imageUrl?: unknown }).imageUrl),
  },
  gallery: {
    type: "gallery",
    label: "Gallery",
    icon: "📸",
    description: "Multiple images",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "gallery",
      data: { images: [] },
    }),
    isEmpty: (data) => {
      const images = (data as { images?: unknown }).images;
      if (!Array.isArray(images)) return true;
      return !images.some(
        (img) =>
          img &&
          typeof img === "object" &&
          nonEmpty((img as { url?: unknown }).url)
      );
    },
  },
  quickFacts: {
    type: "quickFacts",
    label: "Quick Facts",
    icon: "⚡",
    description: "Label/value pairs",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "quickFacts",
      data: { facts: [] },
    }),
    isEmpty: (data) => {
      const facts = (data as { facts?: unknown }).facts;
      if (!Array.isArray(facts)) return true;
      return !facts.some(
        (f) =>
          f &&
          typeof f === "object" &&
          (nonEmpty((f as { label?: unknown }).label) ||
            nonEmpty((f as { value?: unknown }).value))
      );
    },
  },
  quote: {
    type: "quote",
    label: "Quote",
    icon: "💬",
    description: "Quotation with attribution",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "quote",
      data: { text: "", author: "" },
    }),
    isEmpty: (data) => {
      const d = data as { text?: unknown; author?: unknown };
      return !nonEmpty(d.text) && !nonEmpty(d.author);
    },
  },
  prosCons: {
    type: "prosCons",
    label: "Pros & Cons",
    icon: "⚖️",
    description: "Two-column comparison",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "prosCons",
      data: { pros: [], cons: [] },
    }),
    isEmpty: (data) => {
      const d = data as { pros?: unknown; cons?: unknown };
      const anyFilled = (v: unknown) =>
        Array.isArray(v) && v.some(nonEmpty);
      return !anyFilled(d.pros) && !anyFilled(d.cons);
    },
  },
  verdict: {
    type: "verdict",
    label: "Verdict",
    icon: "⭐",
    description: "Final conclusion with rating",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "verdict",
      data: { text: "" },
    }),
    isEmpty: (data) => {
      const d = data as { text?: unknown; rating?: unknown };
      // A rating with no text is still authored content.
      const hasRating = typeof d.rating === "number" && d.rating > 0;
      return !nonEmpty(d.text) && !hasRating;
    },
  },
  callout: {
    type: "callout",
    label: "Callout",
    icon: "📢",
    description: "Highlight tip, warning, or info",
    getDefaultData: () => ({
      id: crypto.randomUUID(),
      type: "callout",
      data: { variant: "tip", text: "" },
    }),
    isEmpty: (data) => !nonEmpty((data as { text?: unknown }).text),
  },
};

export function getBlockDefinition(type: BlockType): BlockDefinition {
  return BLOCK_REGISTRY[type];
}

export function getAllBlockDefinitions(): BlockDefinition[] {
  return Object.values(BLOCK_REGISTRY);
}

/**
 * Is this block empty for public-rendering purposes? Unknown block
 * types (future data) are never treated as empty — renderers decide.
 */
export function isBlockDataEmpty(block: BlockData): boolean {
  const def = BLOCK_REGISTRY[block.type as BlockType];
  if (!def) return false;
  return def.isEmpty(block.data);
}
