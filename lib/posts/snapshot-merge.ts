// Required-section snapshot handling for desktop saves
// (bug-hunt pass4-seams R6).
//
// The desktop editor serializes content as { blocks, templateId }
// and knows nothing about the snapshot, so the server is the
// authority: it stamps the snapshot at create, carries the stored
// snapshot forward on every save, and re-snapshots only on an
// explicit template switch (templateId changed AND blocks reset —
// save-as-template changes the id but keeps the blocks, so it
// keeps the snapshot, per the finding's rule that save-as-template
// must not rewrite existing posts' snapshots). A client-sent
// requiredSections is always discarded in favour of the server's.

import {
  envelopeFromContent,
  requiredSectionsOf,
  type RequiredSection,
} from "@/lib/blocks/validate";
import type { Template } from "@/types/blocks";

function templateFor(
  templates: Template[],
  templateId: string | null
): Template | null {
  // Same lookup as the desktop publish check: missing templateId
  // means "story"; unknown id means no template (no section rules).
  const id = templateId ?? "story";
  return templates.find((t) => t.id === id) ?? null;
}

/** Stamp a new post's content with its template's required sections. */
export function stampSnapshotForCreate(
  content: string,
  templates: Template[]
): string {
  const env = envelopeFromContent(content);
  if (!env) return content;
  const sections = requiredSectionsOf(templateFor(templates, env.templateId));
  const parsed = JSON.parse(content) as Record<string, unknown>;
  parsed.requiredSections = sections;
  return JSON.stringify(parsed);
}

/**
 * The content a desktop save should store: the incoming blocks
 * with the server-authoritative snapshot merged in. Posts without
 * a stored snapshot stay without one (legacy fallback applies).
 */
export function mergeSnapshotForSave(
  incoming: string,
  stored: string | null,
  templates: Template[]
): string {
  const inc = envelopeFromContent(incoming);
  if (!inc) return incoming;
  const sto = stored ? envelopeFromContent(stored) : null;

  let sections: RequiredSection[] | null = null;
  if (
    sto &&
    inc.templateId !== sto.templateId &&
    JSON.stringify(inc.blocks) !== JSON.stringify(sto.blocks)
  ) {
    // Explicit template switch: the editor reset the content to
    // the new template's starting blocks, so the new template's
    // required sections govern from here.
    sections = requiredSectionsOf(templateFor(templates, inc.templateId));
  } else if (sto?.requiredSections) {
    sections = sto.requiredSections;
  }

  const parsed = JSON.parse(incoming) as Record<string, unknown>;
  delete parsed.requiredSections;
  if (sections) parsed.requiredSections = sections;
  return JSON.stringify(parsed);
}
