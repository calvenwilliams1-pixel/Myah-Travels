import { db } from "@/lib/db";
import { templates } from "@/drizzle/schema/templates";
import { and, eq } from "drizzle-orm";
import { Template } from "@/types/blocks";
import { STARTER_TEMPLATES } from "./templates";
import { isValidLayout } from "./layout";

export interface StoredTemplateMetadata {
  version: number;
  name: string;
  description: string;
  themeVariant: "minimal" | "travel" | "review";
  sections: Template["sections"];
  /** Ordered block types saved from a real post (see lib/blocks/layout). */
  layout?: Template["layout"];
}

export async function saveTemplateToDb(template: Template): Promise<number> {
  const metadata: StoredTemplateMetadata = {
    version: 1,
    name: template.name,
    description: template.description,
    themeVariant: template.themeVariant || "minimal",
    sections: template.sections,
    ...(template.layout && template.layout.length > 0 ? { layout: template.layout } : {}),
  };

  const existing = await db
    .select()
    .from(templates)
    .where(and(eq(templates.slug, template.id), eq(templates.contentType, "post")))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(templates)
      .set({
        name: template.name,
        layoutData: JSON.stringify(metadata),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(templates.id, existing[0].id));
    return existing[0].id;
  }

  const result = await db.insert(templates).values({
    name: template.name,
    slug: template.id,
    contentType: "post",
    layoutData: JSON.stringify(metadata),
    version: 1,
    isBuiltIn: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  return Number(result.lastInsertRowid);
}

export type TemplateRow = typeof templates.$inferSelect;

/** Pure merge of stored template rows over the starters — shared by
 *  the async loader and the synchronous resolver used inside
 *  publish/schedule transactions (bug-hunt pass4-seams R6). */
export function templatesFromDbRows(result: TemplateRow[]): Template[] {
  const dbTemplates: Template[] = result
    .map((t): Template | null => {
      try {
        const parsed = JSON.parse(t.layoutData) as StoredTemplateMetadata;
        // Block templates always have a sections array. Legacy Canvas
        // templates (schemaVersion/canvas/elements) do not — skip them.
        if (!Array.isArray(parsed.sections)) return null;
        return {
          id: t.slug,
          name: t.name,
          description: parsed.description || t.name,
          sections: parsed.sections,
          themeVariant: parsed.themeVariant || "minimal",
          ...(isValidLayout(parsed.layout) ? { layout: parsed.layout } : {}),
        };
      } catch {
        return null;
      }
    })
    .filter((t): t is Template => t !== null);

  const starterIds = new Set(STARTER_TEMPLATES.map((t) => t.id));
  const dbIds = new Set(dbTemplates.map((t) => t.id));

  const overriddenStarters = STARTER_TEMPLATES.map((starter) => {
    const dbOverride = dbTemplates.find((t) => t.id === starter.id);
    return dbOverride || starter;
  });

  const customTemplates = dbTemplates.filter((t) => !starterIds.has(t.id));

  return [...overriddenStarters, ...customTemplates];
}

export async function loadTemplatesFromDb(): Promise<Template[]> {
  const result = await db
    .select()
    .from(templates)
    .where(eq(templates.contentType, "post"));

  return templatesFromDbRows(result);
}

/**
 * Resolve one template from rows already loaded (e.g. inside a
 * transaction), with the same starter fallback as
 * getEditorTemplates. Unknown ids resolve to null — the desktop
 * publish check's behaviour (no template = no section rules).
 */
export function resolveTemplateFromRows(
  rows: TemplateRow[],
  templateId: string | null
): Template | null {
  if (!templateId) return null;
  const merged = templatesFromDbRows(rows);
  const all = merged.length > 0 ? merged : STARTER_TEMPLATES;
  return all.find((t) => t.id === templateId) ?? null;
}

export async function deleteTemplateFromDb(templateId: string): Promise<void> {
  await db.delete(templates).where(
    and(
      eq(templates.slug, templateId),
      eq(templates.contentType, "post"),
      eq(templates.isBuiltIn, false)
    )
  );
}

/** Slugs of the post-template rows actually stored in the DB. The
 * Template Manager uses this to tell which built-in starters the
 * owner has saved her own version of (those can be reset). */
export async function loadDbTemplateSlugs(): Promise<string[]> {
  const rows = await db
    .select({ slug: templates.slug })
    .from(templates)
    .where(eq(templates.contentType, "post"));
  return rows.map((r) => r.slug);
}

/**
 * Returns the contentType of the row for this slug, or null if no row exists.
 * Used to detect collisions with non-post templates (e.g. canvas rows) that
 * share the slug namespace.
 */
export async function getTemplateSlugContentType(slug: string): Promise<string | null> {
  const rows = await db
    .select({ contentType: templates.contentType })
    .from(templates)
    .where(eq(templates.slug, slug))
    .limit(1);
  return rows[0]?.contentType ?? null;
}

/**
 * Counts how many posts reference a template. The template id lives
 * inside the content JSON blob, so this uses a LIKE query.
 */
export async function countPostsUsingTemplate(slug: string): Promise<number> {
  const { posts } = await import("@/drizzle/schema/posts");
  const { sql, and, isNull } = await import("drizzle-orm");
  const pattern = '%"templateId":"' + slug + '"%';
  const result = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(posts)
    .where(and(sql`${posts.content} LIKE ${pattern}`, isNull(posts.deletedAt)));
  return Number(result[0]?.n ?? 0);
}

/**
 * Server-side helper for the post editor. Loads DB templates and falls
 * back to static starters if the DB is empty.
 */
export async function getEditorTemplates(): Promise<import("@/types/blocks").Template[]> {
  const { STARTER_TEMPLATES } = await import("./templates");
  const dbTemplates = await loadTemplatesFromDb();
  return dbTemplates.length > 0 ? dbTemplates : STARTER_TEMPLATES;
}
