import { sqlite } from "@/lib/db";

// Public search DTO (bug hunt R1, 2026-12-01): results must never carry
// the raw `content` column — for block posts that is the full block JSON
// (internal ids/structure, ~1.5KB per hit) handed to anonymous callers.
// The UI only needs title + a plain-text snippet + slug for the link.
export interface SearchResult {
  rowid: number;
  title: string;
  contentType: string;
  contentId: number;
  slug: string | null;
  snippet: string;
}

interface SearchRow extends Omit<SearchResult, "snippet"> {
  /** Raw indexed content — server-side only, stripped before return. */
  rawContent: string;
}

function sanitizeFtsQuery(query: string): string {
  return `"${query.replace(/"/g, '""')}"`;
}

// Mirrors extractTextFromTipTap in lib/content (kept local so this module
// does not pull in the whole content module): inline nodes join with no
// separator, block-level siblings join with a space.
function tiptapToText(json: string): string {
  try {
    const doc = JSON.parse(json);
    const INLINE_TYPES = new Set(["text", "hardBreak"]);
    function extractFromNode(node: any): string {
      if (typeof node?.text === "string") return node.text;
      if (!node?.content || !Array.isArray(node.content)) return "";
      const parts = node.content.map(extractFromNode);
      const hasBlockChild = node.content.some(
        (child: any) => child?.type && !INLINE_TYPES.has(child.type)
      );
      return parts.join(hasBlockChild ? " " : "");
    }
    if (doc.content && Array.isArray(doc.content)) {
      return doc.content
        .map(extractFromNode)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    }
    return "";
  } catch {
    return "";
  }
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
}

function blockToText(block: any): string {
  const data = (block?.data ?? {}) as Record<string, unknown>;
  switch (block?.type) {
    case "title":
    case "quote":
    case "callout":
    case "verdict":
      return str(data.text);
    case "body":
      return typeof data.tiptapJson === "string" ? tiptapToText(data.tiptapJson) : "";
    case "quickFacts": {
      const facts = Array.isArray(data.facts) ? data.facts : [];
      return facts
        .map((f: any) => [str(f?.label), str(f?.value)].filter(Boolean).join(": "))
        .filter(Boolean)
        .join(" ");
    }
    case "prosCons":
      return [...strList(data.pros), ...strList(data.cons)].join(" ");
    case "hero":
    case "image":
      return [str(data.caption), str(data.alt)].filter(Boolean).join(" ");
    case "gallery": {
      const images = Array.isArray(data.images) ? data.images : [];
      return images.map((img: any) => str(img?.caption)).filter(Boolean).join(" ");
    }
    default:
      // Unknown/future block: only a plain text field, never raw JSON.
      return str(data.text);
  }
}

/**
 * Plain-text rendering of a post/guide/review content column, for search
 * snippets. Block JSON → concatenated block text; legacy TipTap doc →
 * its text; anything else → tags stripped. Unrecognised JSON yields ""
 * rather than leaking structure.
 */
export function plainTextFromContent(content: string): string {
  if (!content) return "";
  try {
    const parsed = JSON.parse(content);
    if (parsed && Array.isArray(parsed.blocks)) {
      return parsed.blocks
        .map(blockToText)
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    }
    if (parsed && Array.isArray(parsed.content)) {
      return tiptapToText(content);
    }
    return "";
  } catch {
    return content
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
}

/** ~160-char window around the first match (full phrase, else first word). */
export function buildSnippet(text: string, query: string, maxLen = 160): string {
  if (!text) return "";
  const lower = text.toLowerCase();
  const phrase = query.trim().toLowerCase();
  let idx = phrase ? lower.indexOf(phrase) : -1;
  if (idx < 0 && phrase) {
    const firstWord = phrase.split(/\s+/)[0];
    if (firstWord) idx = lower.indexOf(firstWord);
  }
  if (idx < 0) {
    return text.length <= maxLen ? text : text.slice(0, maxLen).trimEnd() + "…";
  }
  const start = Math.max(0, idx - 60);
  const end = Math.min(text.length, start + maxLen);
  let slice = text.slice(start, end).trim();
  // Don't start/end mid-word when the window cut into one.
  if (start > 0) {
    const sp = slice.indexOf(" ");
    if (sp > 0) slice = slice.slice(sp + 1);
  }
  if (end < text.length) {
    const sp = slice.lastIndexOf(" ");
    if (sp > 0) slice = slice.slice(0, sp);
  }
  return (start > 0 ? "…" : "") + slice + (end < text.length ? "…" : "");
}

export async function searchContent(
  query: string,
  options?: {
    contentType?: string;
    limit?: number;
  }
): Promise<SearchResult[]> {
  try {
    const limit = options?.limit || 20;
    const safeQuery = sanitizeFtsQuery(query.trim());

    const sqlQuery = `
      SELECT
        rowid,
        title,
        content AS rawContent,
        content_type AS contentType,
        content_id AS contentId,
        (SELECT slug FROM posts WHERE posts.id = search_index.content_id AND search_index.content_type = 'post') AS slug
      FROM search_index
      WHERE search_index MATCH ?
      ${options?.contentType ? 'AND content_type = ?' : ''}
      ORDER BY rank
      LIMIT ?
    `;

    const params: any[] = options?.contentType
      ? [safeQuery, options.contentType, limit]
      : [safeQuery, limit];

    const rows = sqlite.prepare(sqlQuery).all(...params) as SearchRow[];
    return (rows || []).map((row) => ({
      rowid: row.rowid,
      title: row.title,
      contentType: row.contentType,
      contentId: row.contentId,
      slug: row.slug,
      snippet: buildSnippet(plainTextFromContent(row.rawContent ?? ""), query),
    }));
  } catch (error) {
    console.error("Search failed:", error);
    return [];
  }
}

export async function searchAllContent(query: string): Promise<SearchResult[]> {
  return searchContent(query);
}

export async function searchByType(query: string, contentType: string): Promise<SearchResult[]> {
  return searchContent(query, { contentType });
}
