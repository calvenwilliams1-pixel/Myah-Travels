// Mobile post templates (/api/m/templates + save-as-template,
// 2026-11-30). Reuses the desktop template backend wholesale —
// same `templates` table, same metadata shape (lib/blocks/
// template-store), same slug rules as the desktop saveTemplateAction
// create path — so a template saved on the phone shows up in the
// desktop editor and vice versa. No parallel system.
//
// Templates dual-version (2026-11-30): one template record serves
// both surfaces. The phone can start a post from any template whose
// seed shape it can edit (title ≤1, hero ≤1, body ≥1); the extra
// sections seed whole and wait for the computer. Only pathological
// shapes refuse (no body, multiple titles/heroes).

import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { posts, templates } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { getEditorTemplates, type StoredTemplateMetadata } from "@/lib/blocks/template-store";
import { STARTER_TEMPLATES } from "@/lib/blocks/templates";
import { getBlockDefinition } from "@/lib/blocks/registry";
import { isValidLayout, sectionsFromLayout } from "@/lib/blocks/layout";
import { emptyDoc } from "@/lib/posts/mobile-content";
import { serializeBodyContent } from "@/lib/editor/body-content";
import {
  seedBlocksForTemplate,
  templateSeedTypes,
} from "@/lib/templates/seed";
import type { BlockType, Template } from "@/types/blocks";

export { templateSeedTypes };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const GENERIC = "Something went wrong. Please try again.";
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function nowIso(): string {
  return new Date().toISOString();
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "untitled-" + Date.now().toString(36);
}

// ---------------------------------------------------------------------
// List
// ---------------------------------------------------------------------

export interface MobileTemplate {
  id: string;
  name: string;
  description: string;
  /**
   * Legacy alias of `startable`, kept for already-cached clients.
   * (It used to mean "fully editable shape"; rich templates are
   * startable now, with their extra sections locked.)
   */
  phoneEditable: boolean;
  /** Can a post be started from this template on the phone? */
  startable: boolean;
  /** Registry labels of sections that wait for the computer. */
  extraSections: string[];
}

export type TemplatePhoneReason =
  | "ok"
  | "no_body"
  | "multiple_title"
  | "multiple_hero";

export interface TemplatePhoneInfo {
  startable: boolean;
  reason: TemplatePhoneReason;
  /** Labels of seed sections the phone can't edit (deduped, in order). */
  extraSections: string[];
}

/**
 * Phone info for a template's seed shape — computed at read time,
 * never stored (stored flags go stale). Mirrors classifyForPhone's
 * rule for posts: title ≤1, hero ≤1, body ≥1.
 */
export function getTemplatePhoneInfo(seedTypes: BlockType[]): TemplatePhoneInfo {
  const count = (t: BlockType) => seedTypes.filter((x) => x === t).length;
  const extraSections: string[] = [];
  for (const type of seedTypes) {
    if (type === "title" || type === "hero" || type === "body") continue;
    const label = getBlockDefinition(type)?.label ?? type;
    if (!extraSections.includes(label)) extraSections.push(label);
  }
  if (count("title") > 1) {
    return { startable: false, reason: "multiple_title", extraSections };
  }
  if (count("hero") > 1) {
    return { startable: false, reason: "multiple_hero", extraSections };
  }
  if (count("body") === 0) {
    return { startable: false, reason: "no_body", extraSections };
  }
  return { startable: true, reason: "ok", extraSections };
}

export async function listTemplatesForMobile(): Promise<{ templates: MobileTemplate[] }> {
  const all = await getEditorTemplates();
  return {
    templates: all.map((t) => {
      const info = getTemplatePhoneInfo(templateSeedTypes(t));
      return {
        id: t.id,
        name: t.name,
        description: t.description ?? "",
        phoneEditable: info.startable,
        startable: info.startable,
        extraSections: info.extraSections,
      };
    }),
  };
}

// ---------------------------------------------------------------------
// Create-from-template content (async prepare, runs before the tx)
// ---------------------------------------------------------------------

/**
 * Build posts.content for a new post starting from a template:
 * every starting block seeded whole (shared seedBlocksForTemplate,
 * same as the desktop editor), with the title block carrying the
 * post title and body blocks holding an empty doc in the v1
 * envelope so the phone editor round-trips them. Extra sections
 * (gallery, pros & cons, …) seed empty and wait for the computer.
 * Validated server-side with the same getTemplatePhoneInfo the
 * picker uses — never trust the client.
 */
export async function prepareTemplatePostContent(
  templateId: string,
  title: string
): Promise<string> {
  const all = await getEditorTemplates();
  const template = all.find((t) => t.id === templateId);
  if (!template) {
    throw new MobileApiError(404, "template_not_found", "That template is gone.");
  }
  const info = getTemplatePhoneInfo(templateSeedTypes(template));
  if (!info.startable) {
    throw new MobileApiError(
      422,
      "template_not_startable",
      "That template is built on the computer.",
      { reason: info.reason }
    );
  }
  const blocks = seedBlocksForTemplate(template, {
    title,
    bodyDoc: emptyDoc(),
  });
  return JSON.stringify({ blocks, templateId: template.id });
}

/**
 * Blank start (2026-11-30): exactly a title block + one body block —
 * no hero, no extras, templateId "blank" (template resolution falls
 * back to story for theme purposes; the blocks render as-is). The
 * blocks come from the registry defaults, same as seedBlocksForTemplate,
 * with the title carrying the post title and the body holding an empty
 * doc in the v1 envelope so the phone editor round-trips it.
 */
export function prepareBlankPostContent(title: string): string {
  const titleBlock = getBlockDefinition("title").getDefaultData();
  const bodyBlock = getBlockDefinition("body").getDefaultData();
  const blocks = [
    { ...titleBlock, data: { text: title, level: 1 } },
    {
      ...bodyBlock,
      data: {
        tiptapJson: serializeBodyContent(JSON.stringify(emptyDoc())),
      },
    },
  ];
  return JSON.stringify({ blocks, templateId: "blank" });
}

// ---------------------------------------------------------------------
// Save as template
// ---------------------------------------------------------------------

export const saveAsTemplateSchema = z.object({
  name: z.string().trim().min(1, "Give the template a name first.").max(100),
  expectedRevision: z.number().int().positive(),
});
export type SaveAsTemplateInput = z.infer<typeof saveAsTemplateSchema>;

export function parseSaveAsTemplate(body: unknown): SaveAsTemplateInput {
  const parsed = saveAsTemplateSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(
      422,
      "validation_failed",
      parsed.error.issues[0]?.message ?? GENERIC
    );
  }
  return parsed.data;
}

/** Ordered block types of a stored post, or null when unreadable. */
function layoutFromContent(content: string): BlockType[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const blocks = (parsed as { blocks?: unknown }).blocks;
  if (Array.isArray(blocks)) {
    const types = blocks
      .map((b) => (b as { type?: unknown })?.type)
      .filter((t): t is BlockType => typeof t === "string");
    return isValidLayout(types) ? types : null;
  }
  // Legacy bare TipTap doc — a single body block.
  if ((parsed as { type?: unknown }).type === "doc") return ["body"];
  return null;
}

function currentTemplateId(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as { templateId?: unknown };
    return typeof parsed?.templateId === "string" ? parsed.templateId : null;
  } catch {
    return null;
  }
}

/** Theme of the post's current template (desktop parity), tx-read. */
function themeForTemplateTx(tx: Tx, templateId: string | null): "minimal" | "travel" | "review" {
  if (!templateId) return "minimal";
  const row = tx
    .select()
    .from(templates)
    .where(and(eq(templates.slug, templateId), eq(templates.contentType, "post")))
    .get();
  if (row) {
    try {
      const meta = JSON.parse(row.layoutData) as StoredTemplateMetadata;
      if (meta.themeVariant === "travel" || meta.themeVariant === "review") {
        return meta.themeVariant;
      }
      return "minimal";
    } catch {
      return "minimal";
    }
  }
  const starter = STARTER_TEMPLATES.find((t) => t.id === templateId);
  return starter?.themeVariant ?? "minimal";
}

/**
 * Snapshot a post's block arrangement as a new template (desktop
 * "Save as template" parity) and point the post at the new type.
 * Revision-checked like every other phone write; the editor adopts
 * the returned revision so its next autosave doesn't 409.
 */
export function saveAsTemplateComposite(
  tx: Tx,
  postId: number,
  input: SaveAsTemplateInput
): { status: number; payload: unknown } {
  const row = tx.select().from(posts).where(eq(posts.id, postId)).get();
  if (!row || row.deletedAt) {
    throw new MobileApiError(404, "not_found", "That post is gone.");
  }
  if (row.revision !== input.expectedRevision) {
    throw new MobileApiError(409, "stale_edit", "This post changed on another device.", {
      currentRevision: String(row.revision),
      currentUpdatedAt: row.updatedAt ?? "",
    });
  }

  const layout = layoutFromContent(row.content);
  if (!layout || layout.length === 0) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "This post's layout can't be saved as a template."
    );
  }

  const slug = slugify(input.name);
  if (!SLUG_REGEX.test(slug)) {
    throw new MobileApiError(422, "validation_failed", "That name can't be used. Try another.");
  }
  const isStarter = STARTER_TEMPLATES.some((s) => s.id === slug);
  const existing = tx.select().from(templates).where(eq(templates.slug, slug)).get();
  if (isStarter || existing) {
    throw new MobileApiError(
      409,
      "template_exists",
      `A template named "${input.name}" already exists.`
    );
  }

  const metadata: StoredTemplateMetadata = {
    version: 1,
    name: input.name,
    description: "",
    themeVariant: themeForTemplateTx(tx, currentTemplateId(row.content)),
    sections: sectionsFromLayout(layout),
    layout,
  };
  tx.insert(templates)
    .values({
      name: input.name,
      slug,
      contentType: "post",
      layoutData: JSON.stringify(metadata),
      version: 1,
      isBuiltIn: false,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    })
    .run();

  // The post now belongs to the new type (desktop parity). Only
  // block-shaped content carries a templateId; legacy docs keep
  // their shape.
  let newRevision = row.revision;
  const parsedContent = (() => {
    try {
      return JSON.parse(row.content) as { blocks?: unknown; templateId?: unknown };
    } catch {
      return null;
    }
  })();
  if (parsedContent && Array.isArray(parsedContent.blocks)) {
    const newContent = JSON.stringify({ ...parsedContent, templateId: slug });
    const result = tx
      .update(posts)
      .set({ content: newContent, revision: row.revision + 1, updatedAt: nowIso() })
      .where(
        and(eq(posts.id, row.id), eq(posts.revision, row.revision), isNull(posts.deletedAt))
      )
      .run();
    if (result.changes !== 1) {
      throw new MobileApiError(409, "stale_edit", "This post changed on another device.");
    }
    newRevision = row.revision + 1;
  }

  return {
    status: 201,
    payload: { template: { id: slug, name: input.name }, revision: newRevision },
  };
}
