import { z } from "zod";
import { db } from "@/lib/db";
import { suggestionEvents } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { isAutocompleteEnabled } from "@/lib/suggestions/config";
import { listEntitiesForPrefetch } from "@/lib/suggestions/entities";
import { listAllFieldValues } from "@/lib/suggestions/field-values";
import { ENTITY_KINDS, FIELD_KEYS } from "@/lib/suggestions/field-keys";

/**
 * Suggestions for /api/m (2026-11-30): the phone prefetches the
 * whole capped memory for one field at sheet open, then filters
 * and ranks on-device (zero keystroke latency over the Funnel).
 * Thin wrapper over the desktop lib query functions.
 */

export const SUGGESTION_FIELDS = ["stay_name", "segment_title", "segment_location"] as const;
export type SuggestionField = (typeof SUGGESTION_FIELDS)[number];

export interface MobileSuggestionItem {
  id: string;
  label: string;
  sub: string | null;
  fill: { address: string } | null;
  useCount: number;
  lastUsedAt: string;
  source: "entity" | "value";
}

export const suggestionsQuerySchema = z
  .object({
    field: z.enum(SUGGESTION_FIELDS),
  })
  .strict();

export function parseSuggestionsQuery(params: Record<string, string>): SuggestionField {
  const parsed = suggestionsQuerySchema.safeParse(params);
  if (!parsed.success) {
    throw new MobileApiError(422, "validation_failed", "Something went wrong. Please try again.");
  }
  return parsed.data.field;
}

const PREFETCH_CAP = 200;

export async function getMobileSuggestions(
  field: SuggestionField,
  cap: number = PREFETCH_CAP
): Promise<{ items: MobileSuggestionItem[] }> {
  if (!isAutocompleteEnabled()) return { items: [] };

  const items: MobileSuggestionItem[] = [];

  if (field === "stay_name") {
    const ents = await listEntitiesForPrefetch(ENTITY_KINDS.HOTEL, cap);
    for (const e of ents) {
      const address = e.identity?.address ?? null;
      items.push({
        id: `e${e.id}`,
        label: e.canonicalName,
        sub: address,
        fill: address ? { address } : null,
        useCount: e.useCount,
        lastUsedAt: e.lastUsedAt,
        source: "entity",
      });
    }
  }

  const fieldKey =
    field === "stay_name"
      ? FIELD_KEYS.STAY_HOTEL_NAME
      : field === "segment_title"
        ? FIELD_KEYS.SEGMENT_TITLE
        : FIELD_KEYS.SEGMENT_LOCATION;
  const values = await listAllFieldValues(fieldKey, cap);
  const seen = new Set(items.map((i) => i.label.toLowerCase()));
  for (const v of values) {
    if (v.useCount <= 0) continue;
    if (seen.has(v.value.toLowerCase())) continue; // entity wins
    seen.add(v.value.toLowerCase());
    items.push({
      id: `f${v.id}`,
      label: v.value,
      sub: null,
      fill: null,
      useCount: v.useCount,
      lastUsedAt: v.lastUsedAt,
      source: "value",
    });
  }

  items.sort(
    (a, b) =>
      b.useCount - a.useCount ||
      (a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : 0)
  );
  return { items: items.slice(0, cap) };
}

// ---------------------------------------------------------------------
// Telemetry: rides the save payload (`sugg` field), same
// Idempotency-Key, non-fatal. Mirrors POST /api/suggestions/telemetry.
// ---------------------------------------------------------------------

const suggEntrySchema = z
  .object({
    field: z.string().min(1).max(60),
    event: z.enum(["accepted", "typed_fresh"]),
    value: z.string().max(200).optional(),
  })
  .strict();

export const suggSchema = z.array(suggEntrySchema).max(4).optional();

export type SuggEntry = z.infer<typeof suggEntrySchema>;

export async function recordSuggestionTelemetry(
  entries: SuggEntry[] | undefined
): Promise<void> {
  if (!entries || entries.length === 0) return;
  try {
    await db.insert(suggestionEvents).values(
      entries.map((e) => ({
        fieldKey: e.field,
        event: e.event,
        valuePreview: e.value ? e.value.slice(0, 60) : null,
      }))
    );
  } catch (err) {
    console.warn("[suggestion-telemetry] insert failed:", (err as Error).message);
  }
}
