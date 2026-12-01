// One-line preview snippets for the phone editor's manage list
// (blocks-editable plan, 2026-11-30): so Myah can see what's in a
// section without opening it. Pure + defensive — block data may be
// hand-edited or from a future desktop version.

import type { BlockData } from "@/types/blocks";
import { deserializeBodyContent } from "@/lib/editor/body-content";

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function truncate(text: string, max = 45): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}

function filledCount(v: unknown): number {
  if (!Array.isArray(v)) return 0;
  return v.filter((x) => typeof x === "string" && x.trim().length > 0).length;
}

/** First words of a TipTap doc (body preview; defensive walk). */
function docPreviewText(doc: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const n = node as { text?: unknown; content?: unknown };
    if (typeof n.text === "string") parts.push(n.text);
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(doc);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function blockPreview(block: BlockData): string {
  const data = (block.data ?? {}) as unknown as Record<string, unknown>;
  switch (block.type) {
    case "quickFacts": {
      const facts = Array.isArray(data.facts) ? data.facts : [];
      const filled = facts.filter(
        (f) =>
          f &&
          typeof f === "object" &&
          (str((f as { label?: unknown }).label) ||
            str((f as { value?: unknown }).value))
      );
      if (filled.length === 0) return "";
      const first = filled[0] as { label?: unknown; value?: unknown };
      const label = str(first.label);
      const value = str(first.value);
      const lead = label && value ? `${label}: ${value}` : label || value;
      return filled.length > 1
        ? truncate(`${lead} · ${filled.length} facts`)
        : truncate(lead);
    }
    case "prosCons": {
      const pros = filledCount(data.pros);
      const cons = filledCount(data.cons);
      if (pros === 0 && cons === 0) return "";
      return `${pros} ${pros === 1 ? "pro" : "pros"} · ${cons} ${cons === 1 ? "con" : "cons"}`;
    }
    case "verdict": {
      const rating =
        typeof data.rating === "number" && data.rating > 0
          ? Math.min(5, Math.round(data.rating))
          : 0;
      const stars = rating > 0 ? "★".repeat(rating) : "";
      const text = str(data.text);
      if (!stars && !text) return "";
      return truncate([stars, text].filter(Boolean).join(" "));
    }
    case "quote":
    case "callout":
      return truncate(str(data.text));
    case "image": {
      const caption = str(data.caption);
      if (caption) return truncate(caption);
      return str(data.imageUrl) ? "Photo" : "";
    }
    case "gallery": {
      const images = Array.isArray(data.images) ? data.images : [];
      const n = images.filter(
        (img) =>
          img &&
          typeof img === "object" &&
          str((img as { url?: unknown }).url)
      ).length;
      if (n === 0) return "";
      return `${n} ${n === 1 ? "photo" : "photos"}`;
    }
    case "body": {
      const raw = typeof data.tiptapJson === "string" ? data.tiptapJson : "";
      if (!raw) return "";
      return truncate(docPreviewText(deserializeBodyContent(raw)));
    }
    default:
      return "";
  }
}
