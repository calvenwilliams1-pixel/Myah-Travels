/**
 * Client-side filter + rank for prefetched suggestion memory
 * (suggestions on /m, 2026-11-30). Pure and testable.
 *
 * Ranking: prefix match > word-start match > substring match;
 * within a tier, entities (remembered hotels with identity) beat
 * plain remembered values, then use_count, then recency.
 */

export interface RankableSuggestion {
  label: string;
  useCount: number;
  lastUsedAt: string;
  source: "entity" | "value";
}

function tier(label: string, q: string): number {
  const lower = label.toLowerCase();
  if (lower.startsWith(q)) return 0;
  if (lower.split(/[\s\-]+/).some((w) => w.startsWith(q))) return 1;
  if (lower.includes(q)) return 2;
  return -1;
}

export function filterAndRank<T extends RankableSuggestion>(
  items: T[],
  query: string,
  max = 5
): T[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const scored: { item: T; tier: number }[] = [];
  for (const item of items) {
    const t = tier(item.label, q);
    if (t >= 0) scored.push({ item, tier: t });
  }
  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const sa = a.item.source === "entity" ? 0 : 1;
    const sb = b.item.source === "entity" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (a.item.useCount !== b.item.useCount) return b.item.useCount - a.item.useCount;
    if (a.item.lastUsedAt !== b.item.lastUsedAt) {
      return a.item.lastUsedAt < b.item.lastUsedAt ? 1 : -1;
    }
    return a.item.label.localeCompare(b.item.label);
  });
  return scored.slice(0, max).map((s) => s.item);
}
