// Publish-readiness for posts: the one check shared by the phone
// Publish/Schedule composites, the /m edit guard, and the scheduled
// publish job (bug-hunt pass1-booking R4). A post is ready when it
// has a title, its content carries words, and every required
// section is filled (bug-hunt pass4-seams R6). The required
// sections are the snapshot written into the post at create time,
// so editing a template later never changes an existing post's
// publishability; posts without a snapshot fall back to the
// template passed by the caller (today's desktop behaviour).
// Callers that pass no template (the publish job) enforce the
// snapshot only.

import {
  envelopeFromContent,
  isBlockEmpty,
  missingRequiredSections,
  requiredSectionsOf,
} from "@/lib/blocks/validate";
import { docPlainText, parseMobilePostContent } from "@/lib/posts/mobile-content";
import type { BlockData, Template } from "@/types/blocks";

/**
 * Does this stored post content carry words? First-body words
 * count; so does any filled section (a rich post whose writing
 * waits for the computer can still publish once a section has
 * content). The title block never counts — a titled-but-empty
 * post must still refuse to publish.
 */
export function postContentHasWords(content: string): boolean {
  const parsed = parseMobilePostContent(content);
  if (parsed.kind === "blocks") {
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
    const raw = JSON.parse(content) as { blocks?: BlockData[] };
    if (Array.isArray(raw.blocks)) {
      return raw.blocks.some((b) => !isBlockEmpty(b));
    }
  } catch {
    // fall through
  }
  return content.trim().length > 0;
}

/**
 * Labels of required sections that are missing or empty.
 * Block-shaped content only — legacy docs and other non-block
 * shapes carry no sections to check (the words bar still applies).
 * The post's own snapshot wins; without one, the caller's template
 * decides; with neither, nothing is required.
 */
export function missingPublishSections(
  content: string,
  template?: Template | null
): string[] {
  const env = envelopeFromContent(content);
  if (!env) return [];
  const sections = env.requiredSections ?? requiredSectionsOf(template ?? null);
  return missingRequiredSections(env.blocks, sections);
}

/** Title present + content has words + required sections filled —
 *  the publish/schedule bar. */
export function postReadyToPublish(
  row: {
    title: string;
    content: string;
  },
  template?: Template | null
): boolean {
  return (
    row.title.trim().length > 0 &&
    postContentHasWords(row.content) &&
    missingPublishSections(row.content, template).length === 0
  );
}
