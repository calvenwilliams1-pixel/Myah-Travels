/**
 * Settings group reads/writes (settings surface, 2026-11-30).
 *
 * Writes are diff-only: a key whose new value equals the stored
 * raw value is never rewritten, so a no-op PATCH leaves the
 * table byte-identical and a phone save can never clobber a
 * desktop-only value it didn't change. The activity log rides
 * in the same transaction (one row per save that changed
 * something; values truncated to 200 characters).
 *
 * Callers run inside withIdempotency's transaction; the
 * compare+write is therefore atomic in-process.
 */

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog, settings } from "@/drizzle/schema";
import { groupKeys, type SettingsGroup } from "./groups";
import { normalizeSettingValue } from "./normalize";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

/** The group's raw stored values (null = no row). Direct PK reads. */
export function readGroupRaw(
  exec: Exec,
  group: SettingsGroup
): Record<string, string | null> {
  const raw: Record<string, string | null> = {};
  for (const key of groupKeys(group)) {
    const row = exec
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, key))
      .get();
    raw[key] = row?.value ?? null;
  }
  return raw;
}

export interface GroupWriteResult {
  /** Keys actually written. */
  changed: string[];
  /** Raw stored values before the write. */
  previous: Record<string, string | null>;
  /** Raw stored values after the write. */
  values: Record<string, string | null>;
}

function truncate(value: string | null): string | null {
  if (value === null) return null;
  return value.length > 200 ? value.slice(0, 200) : value;
}

/**
 * Write the group's changed keys (diffed against the stored raw
 * values read inside this same executor) and log the save.
 * `writes` must already be normalized + allowlisted by the
 * caller; keys outside the group are ignored defensively.
 */
export function writeGroupSettings(
  exec: Exec,
  group: SettingsGroup,
  writes: Record<string, string>,
  userId: number
): GroupWriteResult {
  const previous = readGroupRaw(exec, group);
  const values: Record<string, string | null> = { ...previous };
  const changed: string[] = [];
  const changes: { key: string; from: string | null; to: string | null }[] = [];
  const now = new Date().toISOString();

  for (const key of groupKeys(group)) {
    if (!(key in writes)) continue;
    // Colour keys store canonical lowercase hex (bug-hunt pass2 R4).
    const next = normalizeSettingValue(key, writes[key]);
    if (next === (previous[key] ?? "")) {
      // No-op for this key (a missing row reads as "").
      values[key] = previous[key];
      continue;
    }
    exec
      .insert(settings)
      .values({ key, value: next, updatedAt: now })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: next, updatedAt: now },
      })
      .run();
    values[key] = next;
    changed.push(key);
    changes.push({ key, from: truncate(previous[key]), to: truncate(next) });
  }

  if (changed.length > 0) {
    exec
      .insert(activityLog)
      .values({
        userId,
        actionType: "update",
        entityType: "settings",
        details: JSON.stringify({ group, via: "m", changes }),
      })
      .run();
  }

  return { changed, previous, values };
}
