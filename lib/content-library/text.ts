import DOMPurify from "isomorphic-dompurify";
import { PURIFY_CONFIG } from "@/lib/editor/extensions";

/**
 * Plain-text ↔ library HTML conversion (2026-11-30).
 *
 * Desktop writes library text items in TipTap, so `textContent`
 * holds HTML and the client wall sanitizes it on read
 * (WallItemRenderer). The phone writes plain text instead: the
 * server converts it to the same simple HTML shape (paragraphs +
 * line breaks) and sanitizes on write with the same config, so a
 * phone-written note renders identically to a desktop one.
 *
 * Editing goes the other way only when the stored HTML is nothing
 * but paragraphs and line breaks — anything richer (headings,
 * lists, links, bold) would lose formatting in a plain textarea,
 * so the phone shows it read-only instead.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Plain text (phone textarea) → sanitized paragraph HTML. */
export function plainTextToHtml(plain: string): string {
  const paragraphs = plain
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const html = paragraphs
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return DOMPurify.sanitize(html, PURIFY_CONFIG);
}

const SIMPLE_TAG_RE = /^<\/?(p|br)\b[^>]*>$/i;

/**
 * HTML → plain text, but only when every tag in it is a paragraph
 * or line break. Returns null for anything richer (the phone must
 * not flatten formatting it can't represent).
 */
export function htmlToPlainText(html: string): string | null {
  const tags = html.match(/<[^>]+>/g) ?? [];
  for (const tag of tags) {
    if (!SIMPLE_TAG_RE.test(tag)) return null;
  }
  const plain = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n\n")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<\/p>/gi, "");
  return unescapeHtml(plain).trim();
}

/** Can this stored textContent be edited as plain text on the phone? */
export function isPlainEditable(html: string | null): boolean {
  if (html == null) return true;
  return htmlToPlainText(html) !== null;
}
