// The deals band on the homepage is fed by promo flyers synced from
// Myah's agency storefront (dslaptravel.com). The sync script stores a
// JSON array in the `promo_deals` setting; this module is the only
// reader, and it is deliberately strict: anything that isn't a clean
// {image, href, title} with https URLs is dropped, so a bad sync can
// shrink the band but can never break the page or inject markup.

export interface PromoDeal {
  image: string;
  href: string;
  title: string;
}

export const MAX_PROMOS = 8;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function parsePromoDeals(raw: string | null | undefined): PromoDeal[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: PromoDeal[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const { image, href, title } = item as Record<string, unknown>;
    if (typeof image !== "string" || typeof href !== "string") continue;
    if (!isHttpsUrl(image) || !isHttpsUrl(href)) continue;
    out.push({
      image,
      href,
      title: typeof title === "string" ? title.trim().slice(0, 140) : "",
    });
    if (out.length >= MAX_PROMOS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sync staleness (bug-hunt pass4-jobs R6): the daily sync script stamps
// `promo_synced_at` on every successful run, but nothing read it — a
// broken sync left aging promos on the homepage with no signal anywhere.
// These helpers turn the stamp into a plain-words status for the admin
// dashboard and the phone home. The sync runs daily, so two missed days
// (48h) means something is wrong.

export const PROMO_STALE_AFTER_MS = 48 * 60 * 60 * 1000;

export type PromoSyncState = "never" | "fresh" | "stale";

export interface PromoSyncStatus {
  state: PromoSyncState;
  syncedAt: Date | null;
  ageMs: number | null;
}

export function getPromoSyncStatus(
  rawSyncedAt: string | null | undefined,
  now: Date = new Date()
): PromoSyncStatus {
  if (!rawSyncedAt) return { state: "never", syncedAt: null, ageMs: null };
  const syncedAt = new Date(rawSyncedAt);
  if (Number.isNaN(syncedAt.getTime())) {
    return { state: "never", syncedAt: null, ageMs: null };
  }
  const ageMs = now.getTime() - syncedAt.getTime();
  // A future stamp (clock skew) reads as fresh, never stale.
  return {
    state: ageMs > PROMO_STALE_AFTER_MS ? "stale" : "fresh",
    syncedAt,
    ageMs,
  };
}

/**
 * Plain-words sync time, pinned to en-CA + Toronto time so the server
 * render and any client re-render agree (fix #41's hydration lesson).
 */
export function formatPromoSyncTime(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Toronto",
  }).format(date);
}

/** One plain sentence for both admin surfaces (desktop + /m parity). */
export function describePromoSync(status: PromoSyncStatus, dealCount: number): string {
  if (status.state === "never" || !status.syncedAt) {
    return "Promos haven't synced yet.";
  }
  const when = formatPromoSyncTime(status.syncedAt);
  if (status.state === "stale") {
    return `Promos last synced ${when} — that's over 2 days ago, so the homepage deals may be out of date.`;
  }
  const deals = dealCount === 1 ? "1 deal showing" : `${dealCount} deals showing`;
  return `Promos last synced ${when} · ${deals}.`;
}
