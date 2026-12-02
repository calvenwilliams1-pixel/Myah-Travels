// Publish-readiness for posts: the one check shared by the phone
// Publish/Schedule composites, the /m edit guard, and the scheduled
// publish job (bug-hunt pass1-booking R4). A post is ready when it
// has a title and its content carries words — the same bar the
// Schedule button has always applied, now also enforced at edit
// time and again by the job before anything goes live.

import { isBlockEmpty } from "@/lib/blocks/validate";
import { docPlainText, parseMobilePostContent } from "@/lib/posts/mobile-content";
import type { BlockData } from "@/types/blocks";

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

/** Title present + content has words — the publish/schedule bar. */
export function postReadyToPublish(row: {
  title: string;
  content: string;
}): boolean {
  return row.title.trim().length > 0 && postContentHasWords(row.content);
}
