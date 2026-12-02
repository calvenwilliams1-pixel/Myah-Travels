import type { BlockType, Template, TemplateSection } from "@/types/blocks";

/**
 * Saved-layout support for block templates (type overhaul, Nov 23,
 * 2026). A template saved from a real post carries `layout`: the
 * ordered block types of that post, duplicates included — the exact
 * arrangement the writer set up. `sections` (the rules layer) is
 * derived from it so both views of the template stay consistent.
 */

export const LAYOUT_BLOCK_TYPES: BlockType[] = [
  "title", "body", "hero", "image", "gallery",
  "quickFacts", "quote", "prosCons", "verdict", "callout",
];

export const MAX_LAYOUT_BLOCKS = 60;

/**
 * A template with a layout is an arrangement, not a rulebook (Cal,
 * 2026-11-24): it says what a new post starts with, in what order,
 * and after that the writer can add or remove any block. Templates
 * without a layout (the built-in starters) keep the older rules
 * behaviour in the post editor until they are saved from the builder.
 */
export function isLayoutTemplate(
  template: Pick<Template, "layout"> | null | undefined
): boolean {
  return Array.isArray(template?.layout) && template.layout.length > 0;
}

export function isValidLayout(value: unknown): value is BlockType[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_LAYOUT_BLOCKS &&
    value.every((v) => typeof v === "string" && (LAYOUT_BLOCK_TYPES as string[]).includes(v))
  );
}

/**
 * Derive the rules layer from a saved layout: one section per block
 * type, in first-appearance order.
 *
 * When the template already has rules (`existingSections`), they are
 * preserved per block type — state (required/optional), label and
 * maxCount carry over, so re-arranging a template (e.g. from the
 * phone) never silently tightens publish validation. The one
 * adjustment: maxCount is raised to the layout's own count when the
 * layout now uses more of a type than the old cap allowed, so the
 * arrangement itself stays valid. Types new to the layout default
 * to required with a blank label; types dropped from the layout
 * lose their rules. Without existing sections every section is
 * required, capped at how many of that type the layout uses.
 */
export function sectionsFromLayout(
  layout: BlockType[],
  existingSections?: TemplateSection[]
): TemplateSection[] {
  const order: BlockType[] = [];
  const counts = new Map<BlockType, number>();
  for (const type of layout) {
    if (!counts.has(type)) order.push(type);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const existingByType = new Map<BlockType, TemplateSection>();
  for (const section of existingSections ?? []) {
    if (section && !existingByType.has(section.type)) {
      existingByType.set(section.type, section);
    }
  }
  return order.map((type) => {
    const layoutCount = counts.get(type)!;
    const prev = existingByType.get(type);
    if (!prev) {
      return {
        id: `layout-${type}`,
        type,
        label: "",
        state: "required" as const,
        maxCount: layoutCount,
      };
    }
    const prevMax =
      Number.isInteger(prev.maxCount) && prev.maxCount >= 1
        ? prev.maxCount
        : layoutCount;
    return {
      id:
        typeof prev.id === "string" && prev.id ? prev.id : `layout-${type}`,
      type,
      label: typeof prev.label === "string" ? prev.label : "",
      // Stored sections only ever carry required/optional (the
      // desktop save drops "disabled"); anything else defaults to
      // required since the layout explicitly includes the type.
      state: prev.state === "optional" ? ("optional" as const) : ("required" as const),
      maxCount: Math.max(prevMax, layoutCount),
    };
  });
}
