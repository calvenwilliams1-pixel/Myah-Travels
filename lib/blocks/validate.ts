import type { BlockData, BlockType, Template, TemplateSection } from "@/types/blocks";

/**
 * Is this block "empty" for required-block validation purposes?
 *
 * Different block types have different emptiness criteria:
 * - Text-based: any non-whitespace content counts as filled
 * - Image-based: imageUrl must be present
 * - Array-based: at least one non-empty item
 * - Structural (title, hero, body): the primary field must be present
 */
export function isBlockEmpty(block: BlockData): boolean {
  switch (block.type) {
    case "title":
      return !block.data.text?.trim();

    case "body": {
      const raw = block.data.tiptapJson;
      if (!raw || !raw.trim()) return true;
      // Empty doc shape: {"type":"doc","content":[{"type":"paragraph"}]}
      // No content, or content is a single empty paragraph
      try {
        const parsed = JSON.parse(raw);
        // Envelope format
        const doc = parsed.content ?? parsed;
        if (!doc?.content || doc.content.length === 0) return true;
        // Single paragraph with no text
        if (doc.content.length === 1 && doc.content[0]?.type === "paragraph") {
          const inner = doc.content[0].content;
          if (!inner || inner.length === 0) return true;
          const text = inner.map((n: any) => n.text ?? "").join("").trim();
          return text.length === 0;
        }
        return false;
      } catch {
        // Unparseable — treat as empty for safety
        return true;
      }
    }

    case "hero":
    case "image":
      return !block.data.imageUrl?.trim();

    case "gallery":
      return !block.data.images?.some((img) => img.url?.trim());

    case "quickFacts":
      return !block.data.facts?.some(
        (f) => f.label?.trim() || f.value?.trim()
      );

    case "quote":
      return !block.data.text?.trim();

    case "prosCons":
      return (
        !block.data.pros?.some((p) => p?.trim()) &&
        !block.data.cons?.some((c) => c?.trim())
      );

    case "verdict":
      return !block.data.text?.trim();

    case "callout":
      return !block.data.text?.trim();

    default:
      return false;
  }
}

/**
 * One required section of a post, snapshotted into the post's
 * content envelope at create time (bug-hunt pass4-seams R6).
 * A post's publishability is fixed by the template as it was when
 * the post was created — later template edits must not change it.
 */
export interface RequiredSection {
  type: BlockType;
  label: string;
}

/** The required sections of a template, in template order. */
export function requiredSectionsOf(
  template: Template | null
): RequiredSection[] {
  if (!template) return [];
  return (template.sections ?? [])
    .filter((s) => s.state === "required")
    .map((s) => ({ type: s.type, label: s.label }));
}

/**
 * Returns an array of missing required block labels.
 * Empty array = all required blocks present and non-empty.
 *
 * "Present" = at least one block of that type exists AND is non-empty.
 */
export function missingRequiredSections(
  blocks: BlockData[],
  sections: RequiredSection[]
): string[] {
  const missing: string[] = [];

  for (const section of sections) {
    const blocksOfType = blocks.filter((b) => b.type === section.type);
    const hasNonEmpty = blocksOfType.some((b) => !isBlockEmpty(b));

    if (!hasNonEmpty) {
      missing.push(section.label);
    }
  }

  return missing;
}

/**
 * Returns an array of missing required block labels for a template.
 * Empty array = all required blocks present and non-empty.
 * Template section's state must be "required" for the block to be checked.
 */
export function validateRequiredBlocks(
  blocks: BlockData[],
  template: Template | null
): string[] {
  return missingRequiredSections(blocks, requiredSectionsOf(template));
}

/** Parse a stored requiredSections value defensively. */
export function parseRequiredSections(
  value: unknown
): RequiredSection[] | null {
  if (!Array.isArray(value)) return null;
  const sections: RequiredSection[] = [];
  for (const entry of value) {
    if (
      entry &&
      typeof entry === "object" &&
      typeof (entry as { type?: unknown }).type === "string" &&
      typeof (entry as { label?: unknown }).label === "string"
    ) {
      sections.push({
        type: (entry as { type: string }).type as BlockType,
        label: (entry as { label: string }).label,
      });
    }
  }
  return sections;
}

/** The block envelope of a post's content, or null when the content
 *  is not block-shaped (legacy doc, plain text, malformed). */
export interface PostEnvelope {
  blocks: BlockData[];
  templateId: string | null;
  /** Required-section snapshot written at create; null = no snapshot
   *  (post predates the snapshot, or content carries none). */
  requiredSections: RequiredSection[] | null;
}

export function envelopeFromContent(content: string): PostEnvelope | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { blocks?: unknown }).blocks)
  ) {
    return null;
  }
  const env = parsed as {
    blocks: BlockData[];
    templateId?: unknown;
    requiredSections?: unknown;
  };
  return {
    blocks: env.blocks,
    templateId: typeof env.templateId === "string" ? env.templateId : null,
    requiredSections: parseRequiredSections(env.requiredSections),
  };
}

/** The required-section snapshot stored in a post's content, if any. */
export function snapshotFromContent(
  content: string
): RequiredSection[] | null {
  return envelopeFromContent(content)?.requiredSections ?? null;
}

/** Content with the given required-section snapshot stamped in.
 *  Non-block-shaped content is returned unchanged. */
export function withRequiredSections(
  content: string,
  sections: RequiredSection[]
): string {
  if (!envelopeFromContent(content)) return content;
  const parsed = JSON.parse(content) as Record<string, unknown>;
  parsed.requiredSections = sections;
  return JSON.stringify(parsed);
}
