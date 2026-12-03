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

import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { posts, templates } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  getEditorTemplates,
  loadDbTemplateSlugs,
  countPostsUsingTemplate,
  type StoredTemplateMetadata,
} from "@/lib/blocks/template-store";
import { STARTER_TEMPLATES } from "@/lib/blocks/templates";
import { getBlockDefinition } from "@/lib/blocks/registry";
import { isValidLayout, sectionsFromLayout } from "@/lib/blocks/layout";
import { emptyDoc } from "@/lib/posts/mobile-content";
import { serializeBodyContent } from "@/lib/editor/body-content";
import {
  seedBlocksForTemplate,
  templateSeedTypes,
} from "@/lib/templates/seed";
import { requiredSectionsOf } from "@/lib/blocks/validate";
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
  /** Built-in starter (can be reset, never deleted). */
  isStarter: boolean;
  /** A starter the owner saved her own version of (resettable). */
  hasOverride: boolean;
  /** Posts currently using this template (delete guard). */
  postCount: number;
  themeVariant: string;
  /** The arrangement: ordered block types a new post opens with. */
  layout: BlockType[];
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
  const dbSlugs = await loadDbTemplateSlugs();
  const starterIds = new Set(STARTER_TEMPLATES.map((s) => s.id));
  const templates: MobileTemplate[] = [];
  for (const t of all) {
    const info = getTemplatePhoneInfo(templateSeedTypes(t));
    templates.push({
      id: t.id,
      name: t.name,
      description: t.description ?? "",
      isStarter: starterIds.has(t.id),
      hasOverride: starterIds.has(t.id) && dbSlugs.includes(t.id),
      postCount: await countPostsUsingTemplate(t.id),
      themeVariant: t.themeVariant ?? "minimal",
      // Same arrangement rule as the desktop Template Manager:
      // the saved layout when there is one, else section types.
      layout:
        t.layout && t.layout.length > 0
          ? t.layout
          : (t.sections || []).map((s) => s.type),
      phoneEditable: info.startable,
      startable: info.startable,
      extraSections: info.extraSections,
    });
  }
  return { templates };
}

// ---------------------------------------------------------------------
// Template Manager writes (parity slice B) — tx mirrors of the
// desktop saveTemplateAction / deleteTemplateAction semantics:
// same slug rules, same name/description/theme/layout validation,
// same in-use delete guard, starter delete = reset to original.
// ---------------------------------------------------------------------

const VALID_THEMES = ["minimal", "travel", "review"] as const;

export const templateWriteSchema = z.object({
  name: z.string().trim().min(1, "Give the template a name first.").max(100),
  description: z.string().max(500).optional(),
  themeVariant: z.enum(VALID_THEMES).optional(),
  layout: z.array(z.string().max(32)).max(60).optional(),
});
export type TemplateWriteInput = z.infer<typeof templateWriteSchema>;

export function parseTemplateWrite(body: unknown): TemplateWriteInput {
  const parsed = templateWriteSchema.safeParse(body);
  if (!parsed.success) {
    throw new MobileApiError(
      422,
      "validation_failed",
      parsed.error.issues[0]?.message ?? GENERIC
    );
  }
  return parsed.data;
}

function checkedLayout(input: TemplateWriteInput): BlockType[] {
  if (!isValidLayout(input.layout)) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "Add at least one section."
    );
  }
  return input.layout;
}

function upsertTemplateTx(
  tx: Tx,
  slug: string,
  name: string,
  metadata: StoredTemplateMetadata
): void {
  const existing = tx
    .select()
    .from(templates)
    .where(and(eq(templates.slug, slug), eq(templates.contentType, "post")))
    .get();
  if (existing) {
    tx.update(templates)
      .set({
        name,
        layoutData: JSON.stringify(metadata),
        updatedAt: nowIso(),
      })
      .where(eq(templates.id, existing.id))
      .run();
    return;
  }
  tx.insert(templates)
    .values({
      name,
      slug,
      contentType: "post",
      layoutData: JSON.stringify(metadata),
      version: 1,
      isBuiltIn: false,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    })
    .run();
}

export function createTemplateComposite(
  tx: Tx,
  input: TemplateWriteInput
): { status: number; payload: unknown } {
  const layout = checkedLayout(input);
  const slug = slugify(input.name);
  if (!SLUG_REGEX.test(slug)) {
    throw new MobileApiError(
      422,
      "validation_failed",
      "That name can't be used. Try another."
    );
  }
  const isStarter = STARTER_TEMPLATES.some((s) => s.id === slug);
  const existing = tx
    .select()
    .from(templates)
    .where(eq(templates.slug, slug))
    .get();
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
    description: input.description ?? "",
    themeVariant: input.themeVariant ?? "minimal",
    sections: sectionsFromLayout(layout),
    layout,
  };
  upsertTemplateTx(tx, slug, input.name, metadata);
  return {
    status: 201,
    payload: { template: { id: slug, name: input.name } },
  };
}

interface CurrentTemplate {
  name: string;
  description: string;
  themeVariant: "minimal" | "travel" | "review";
  sections: Template["sections"];
  layout?: BlockType[];
}

function loadCurrentTemplateTx(tx: Tx, slug: string): CurrentTemplate {
  const anyRow = tx
    .select()
    .from(templates)
    .where(eq(templates.slug, slug))
    .get();
  if (anyRow && anyRow.contentType !== "post") {
    throw new MobileApiError(404, "template_not_found", "That template is gone.");
  }
  if (anyRow) {
    try {
      const meta = JSON.parse(anyRow.layoutData) as StoredTemplateMetadata;
      if (!Array.isArray(meta.sections)) throw new Error("not a block template");
      return {
        name: anyRow.name,
        description: meta.description || anyRow.name,
        themeVariant:
          meta.themeVariant === "travel" || meta.themeVariant === "review"
            ? meta.themeVariant
            : "minimal",
        sections: meta.sections,
        ...(isValidLayout(meta.layout) ? { layout: meta.layout } : {}),
      };
    } catch {
      throw new MobileApiError(404, "template_not_found", "That template is gone.");
    }
  }
  const starter = STARTER_TEMPLATES.find((s) => s.id === slug);
  if (!starter) {
    throw new MobileApiError(404, "template_not_found", "That template is gone.");
  }
  return {
    name: starter.name,
    description: starter.description ?? "",
    themeVariant: starter.themeVariant ?? "minimal",
    sections: starter.sections,
    ...(starter.layout ? { layout: starter.layout } : {}),
  };
}

export function updateTemplateComposite(
  tx: Tx,
  slug: string,
  input: TemplateWriteInput
): { status: number; payload: unknown } {
  if (!SLUG_REGEX.test(slug)) {
    throw new MobileApiError(422, "validation_failed", "That template is gone.");
  }
  const current = loadCurrentTemplateTx(tx, slug);
  const layout =
    input.layout !== undefined ? checkedLayout(input) : current.layout;
  const metadata: StoredTemplateMetadata = {
    version: 1,
    name: input.name,
    description: input.description ?? current.description,
    themeVariant: input.themeVariant ?? current.themeVariant,
    // A new arrangement re-derives the rules layer from the layout
    // but preserves the template's existing per-type rules
    // (optional/labels/caps set on the desktop) — the phone only
    // edits the arrangement, so it must not silently tighten
    // publish validation. Without a layout, sections stay as they
    // were.
    sections:
      input.layout !== undefined && layout
        ? sectionsFromLayout(layout, current.sections)
        : current.sections,
    ...(layout && layout.length > 0 ? { layout } : {}),
  };
  upsertTemplateTx(tx, slug, input.name, metadata);
  return {
    status: 200,
    payload: { template: { id: slug, name: input.name } },
  };
}

function countPostsUsingTemplateTx(tx: Tx, slug: string): number {
  const pattern = '%"templateId":"' + slug + '"%';
  const result = tx
    .select({ n: sql<number>`COUNT(*)` })
    .from(posts)
    .where(and(sql`${posts.content} LIKE ${pattern}`, isNull(posts.deletedAt)))
    .get();
  return Number(result?.n ?? 0);
}

export function deleteTemplateComposite(
  tx: Tx,
  slug: string
): { status: number; payload: unknown } {
  if (!SLUG_REGEX.test(slug)) {
    throw new MobileApiError(422, "validation_failed", "That template is gone.");
  }
  const isStarter = STARTER_TEMPLATES.some((s) => s.id === slug);
  // Custom templates in use by posts cannot be deleted (guard,
  // desktop parity). Starter resets are always allowed — deleting
  // the override row reverts to the built-in definition.
  if (!isStarter) {
    const usage = countPostsUsingTemplateTx(tx, slug);
    if (usage > 0) {
      throw new MobileApiError(
        409,
        "template_in_use",
        `This template is used by ${usage} post${usage === 1 ? "" : "s"}. Reassign or delete those posts first.`
      );
    }
  }
  tx.delete(templates)
    .where(
      and(
        eq(templates.slug, slug),
        eq(templates.contentType, "post"),
        eq(templates.isBuiltIn, false)
      )
    )
    .run();
  return { status: 200, payload: { ok: true, reset: isStarter } };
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
  // Snapshot the template's required sections into the post
  // (pass4-seams R6): publishability is fixed at create, so a
  // later template edit cannot change this post's bar.
  return JSON.stringify({
    blocks,
    templateId: template.id,
    requiredSections: requiredSectionsOf(template),
  });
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
  // Blank start: no required sections beyond the title + words
  // bar — recorded as an empty snapshot so the story fallback
  // never applies to it (pass4-seams R6).
  return JSON.stringify({ blocks, templateId: "blank", requiredSections: [] });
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
