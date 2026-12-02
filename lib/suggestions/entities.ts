import { db } from "@/lib/db";
import { entities } from "@/drizzle/schema";
import { eq, and, like, desc, lt, lte, sql } from "drizzle-orm";

export interface Entity {
  id: number;
  kind: string;
  canonicalName: string;
  identity: Record<string, string>;
  defaults: Record<string, string> | null;
  source: string;
  useCount: number;
  lastUsedAt: string;
  createdAt: string | null;
}

interface UpsertEntityInput {
  kind: string;
  canonicalName: string;
  identity: Record<string, string>;
  defaults?: Record<string, string>;
  source?: "migration" | "user";
}

export async function upsertEntity(input: UpsertEntityInput): Promise<void> {
  const now = new Date().toISOString();
  const existing = await db
    .select()
    .from(entities)
    .where(and(eq(entities.kind, input.kind), eq(entities.canonicalName, input.canonicalName)))
    .limit(1);

  if (existing.length === 0) {
    await db.insert(entities).values({
      kind: input.kind,
      canonicalName: input.canonicalName,
      identity: JSON.stringify(input.identity),
      defaults: input.defaults ? JSON.stringify(input.defaults) : null,
      source: input.source ?? "user",
      useCount: 1,
      lastUsedAt: now,
    });
    return;
  }

  const current = existing[0];
  let mergedIdentity: Record<string, string> = {};
  let mergedDefaults: Record<string, string> = {};
  try {
    mergedIdentity = { ...JSON.parse(current.identity), ...input.identity };
  } catch {
    mergedIdentity = input.identity;
  }
  if (current.defaults) {
    try {
      mergedDefaults = JSON.parse(current.defaults);
    } catch {
      mergedDefaults = {};
    }
  }
  if (input.defaults) {
    mergedDefaults = { ...mergedDefaults, ...input.defaults };
  }

  await db
    .update(entities)
    .set({
      identity: JSON.stringify(mergedIdentity),
      defaults: Object.keys(mergedDefaults).length > 0 ? JSON.stringify(mergedDefaults) : null,
      useCount: current.useCount + 1,
      lastUsedAt: now,
    })
    .where(eq(entities.id, current.id));
}

export async function searchEntities(kind: string, query: string, limit = 5): Promise<Entity[]> {
  const pattern = `%${query}%`;
  const rows = await db
    .select()
    .from(entities)
    .where(and(eq(entities.kind, kind), like(entities.canonicalName, pattern)))
    .orderBy(desc(entities.useCount), desc(entities.lastUsedAt))
    .limit(limit);
  return rows.map(hydrate);
}

export async function getRecentEntities(kind: string, limit = 5): Promise<Entity[]> {
  const rows = await db
    .select()
    .from(entities)
    .where(eq(entities.kind, kind))
    .orderBy(desc(entities.lastUsedAt))
    .limit(limit);
  return rows.map(hydrate);
}

export async function deleteEntity(id: number): Promise<void> {
  await db.delete(entities).where(eq(entities.id, id));
}

/**
 * The stale rule both cleanup surfaces list by: used at most once
 * and untouched for 90+ days (desktop stale-entities page and
 * listStaleEntitiesForMobile use the same predicate).
 */
export function staleEntityCutoff(now: Date = new Date()): string {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 90);
  return cutoff.toISOString();
}

/**
 * Delete one entity only if it still meets the stale rule right
 * now (bug-hunt pass1-booking R7). The staleness predicate rides
 * in the DELETE itself, so an entity used again after the cleanup
 * list loaded can never be pruned by a stale screen. Returns true
 * when a row was removed; false when the id is missing or the
 * entity is no longer stale.
 */
export async function deleteEntityIfStale(id: number): Promise<boolean> {
  const result = await db
    .delete(entities)
    .where(
      and(
        eq(entities.id, id),
        lte(entities.useCount, 1),
        lt(entities.lastUsedAt, staleEntityCutoff())
      )
    );
  return (result.changes ?? 0) === 1;
}

/**
 * Phone prefetch (suggestions on /m, 2026-11-30): the whole memory
 * for one kind, capped, so the sheet can filter + rank on-device
 * with zero keystroke latency. use_count 0 rows (renamed away)
 * are excluded.
 */
export async function listEntitiesForPrefetch(kind: string, limit = 200): Promise<Entity[]> {
  const rows = await db
    .select()
    .from(entities)
    .where(and(eq(entities.kind, kind), sql`${entities.useCount} > 0`))
    .orderBy(desc(entities.useCount), desc(entities.lastUsedAt))
    .limit(limit);
  return rows.map(hydrate);
}

/**
 * Rename support (mobile record-on-save): when a stay is renamed, the
 * old entity loses one use. Floors at 0 and never deletes the row.
 */
export async function decrementEntity(kind: string, canonicalName: string): Promise<void> {
  const trimmed = canonicalName.trim();
  if (!trimmed) return;
  const now = new Date().toISOString();
  await db
    .update(entities)
    .set({
      useCount: sql`MAX(${entities.useCount} - 1, 0)`,
      lastUsedAt: now,
    })
    .where(and(eq(entities.kind, kind), eq(entities.canonicalName, trimmed)));
}

function hydrate(row: typeof entities.$inferSelect): Entity {
  let identity: Record<string, string> = {};
  let defaults: Record<string, string> | null = null;
  try {
    identity = JSON.parse(row.identity);
  } catch {}
  if (row.defaults) {
    try {
      defaults = JSON.parse(row.defaults);
    } catch {
      defaults = null;
    }
  }
  return {
    id: row.id,
    kind: row.kind,
    canonicalName: row.canonicalName,
    identity,
    defaults,
    source: row.source,
    useCount: row.useCount,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}
