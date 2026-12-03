/**
 * Portal offline service worker source.
 *
 * The worker ships as a plain-JS string (PORTAL_SW_SOURCE) served by
 * the /portal/sw.js route handler. That string is a VERBATIM template
 * literal — never assemble it from live functions via .toString().
 * Production minification strips/mangles function names, so a
 * .toString()-built worker can come out with anonymous function
 * statements (`function(){...}`), which is a SyntaxError in every
 * browser and the worker never registers. String literal contents
 * survive minification untouched, so what is written here is exactly
 * what ships.
 *
 * The pure helpers below are exported as normal TS functions for unit
 * tests; the same logic is written out again as plain JS inside
 * PORTAL_SW_SOURCE. Tests evaluate the string and pin the two copies
 * to identical behaviour. Helpers must never close over module state
 * or use imports — service worker globals only.
 *
 * Cache discipline: this worker only ever touches caches named
 * mct-portal-*. The /m worker owns mct-m-*.
 */

export interface PortalPrecacheJson {
  v: number;
  portalId: number;
  slug: string;
  purgeAfter: string | null;
  departureDate: string | null;
  pages: string[];
  documents: { url: string; size: number | null }[];
  photos: string[];
  hero: string | null;
  itineraries: { id: number; url: string; revision: number | null; updatedAt: string | null }[];
  caps: { perFile: number; perPortal: number };
}

export type PortalStateAction = "update" | "keep-ribbon" | "purge" | "passthrough";

/**
 * Cache key for a URL: origin + pathname, query and hash stripped.
 * Relative URLs resolve against the current origin (the worker's own
 * origin in the SW copy below) so precached pages land under the real
 * origin keys offline navigations look up. The placeholder base only
 * applies where no location exists (bare Node).
 */
export function stripQueryKey(url: string): string {
  try {
    const parsed = new URL(
      url,
      (globalThis as any).location?.origin ?? "https://mct.invalid"
    );
    return parsed.origin + parsed.pathname;
  } catch {
    return url.split("?")[0].split("#")[0];
  }
}

/** Portal slug from a pathname, or null for reserved/non-portal paths. */
export function parsePortalSlug(pathname: string): string | null {
  const reserved = ["access", "consume", "logout", "sw.js", "ended", "offline"];
  const match = /^\/portal\/([^/]+)(?:\/.*)?$/.exec(pathname);
  if (!match) return null;
  const slug = match[1];
  if (reserved.indexOf(slug) !== -1) return null;
  return slug;
}

/** True for wall and itinerary page URLs (full URL or bare pathname). */
export function isPortalPageUrl(url: string): boolean {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split("?")[0].split("#")[0];
  }
  const wall = /^\/portal\/([^/]+)\/?$/.exec(pathname);
  const itinerary = /^\/portal\/([^/]+)\/itinerary\/\d+\/?$/.exec(pathname);
  const slug = wall ? wall[1] : itinerary ? itinerary[1] : null;
  if (!slug) return false;
  const reserved = ["access", "consume", "logout", "sw.js", "ended", "offline"];
  return reserved.indexOf(slug) === -1;
}

/** Document precache caps: per-file and running per-portal total. */
export function withinCaps(
  size: number | null | undefined,
  caps: { perFile: number; perPortal: number },
  currentTotal: number
): boolean {
  if (size == null) return true;
  if (size > caps.perFile) return false;
  return currentTotal + size <= caps.perPortal;
}

/**
 * What the worker does with a navigation response, by portal state.
 * "ok" only updates the cache when the page also carries
 * mct-portal-pwa="1" (installable portals); the promo portal omits
 * it and passes through untouched. `pwa === undefined` (legacy
 * one-arg calls) is treated as enabled.
 */
export function stateAction(
  state: string | null | undefined,
  pwa?: string | null
): PortalStateAction {
  if (state === "ok") {
    if (pwa === undefined) return "update";
    return pwa === "1" ? "update" : "passthrough";
  }
  if (state === "expired" || state === "paused") return "keep-ribbon";
  if (state === "banned" || state === "removed") return "purge";
  return "passthrough";
}

/** Itinerary id from a portal itinerary URL/path, or null. */
export function parseItineraryId(url: string): number | null {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split("?")[0].split("#")[0];
  }
  const match = /^\/portal\/[^/]+\/itinerary\/(\d+)\/?$/.exec(pathname);
  return match ? Number(match[1]) : null;
}

export interface PortalItineraryRevision {
  id: number;
  revision: number | null;
}

/**
 * Merge itinerary revision reports by id (incoming wins), deduped.
 * The wall precache lists one itinerary several times (full +
 * glance + today rows); the registry and the offline-ready beacon
 * want one entry per itinerary (bugfix slice E).
 */
export function mergeItineraryRevisions(
  existing: PortalItineraryRevision[] | null | undefined,
  incoming: PortalItineraryRevision[] | null | undefined
): PortalItineraryRevision[] {
  const byId = new Map<number, number | null>();
  for (const list of [existing, incoming]) {
    for (const item of list ?? []) {
      if (!item || typeof item.id !== "number" || !Number.isInteger(item.id) || item.id <= 0) {
        continue;
      }
      const revision =
        typeof item.revision === "number" && Number.isInteger(item.revision) && item.revision >= 0
          ? item.revision
          : null;
      if (!byId.has(item.id) || revision !== null) byId.set(item.id, revision);
    }
  }
  return Array.from(byId.entries()).map(([id, revision]) => ({ id, revision }));
}

/**
 * True when a YYYY-MM-DD purge date has passed (strictly before
 * today) — the same comparison the activate orphan sweep uses.
 * Null/empty means no purge date (indefinite retention).
 */
export function isPurgeExpired(
  purgeAfter: string | null | undefined,
  today: string
): boolean {
  return !!purgeAfter && String(purgeAfter) < today;
}

/**
 * Registry states that end offline access: banned (Pause), removed
 * (admin removed the traveller), and ended (purge date passed).
 * All serve /portal/ended and refuse uploads; expired/paused
 * deliberately keep the offline copy.
 */
export function isEndedState(state: string | null | undefined): boolean {
  return state === "banned" || state === "removed" || state === "ended";
}

/**
 * Cache key of a portal's "removed from this device" tombstone in
 * the registry cache (bug-hunt pwa R11). The tombstone lives under
 * its own key — NOT inside the registry entry — so no registry
 * write (navigation update, keep-ribbon, purge, orphan sweep,
 * quota eviction) can clobber the member's choice, and listRegistry
 * never mistakes it for a portal entry. While a tombstone exists
 * the worker must not cache that portal, serve it offline, or
 * report it ready; only an explicit member re-enable clears it.
 */
export function optOutKey(slug: string): string {
  return "/__optout__/" + slug;
}

/** True for a well-formed opt-out tombstone record. */
export function isOptOutEntry(raw: unknown): boolean {
  return (
    !!raw &&
    typeof raw === "object" &&
    (raw as { optedOut?: unknown }).optedOut === true
  );
}

/**
 * Why an offline save failed (bug-hunt pwa R8). The worker reports
 * the class only — never raw errors — and the page maps it to
 * plain-words copy: "network" (a core fetch threw or timed out),
 * "http" (a core page came back non-200), "no-precache" (the wall
 * HTML carried no save manifest, the expired-sign-in first-launch
 * case), "incomplete" (the fill ran but the wall/itinerary pages
 * did not all land, e.g. quota or a refused snapshot). Optional
 * assets (photos/documents) never fail a save on their own — only
 * the core pages decide, same as readiness (pwa R5/R6).
 */
export type PrecacheFailureReason =
  | "network"
  | "http"
  | "no-precache"
  | "incomplete";

export const PRECACHE_FAILURE_REASONS: readonly PrecacheFailureReason[] = [
  "network",
  "http",
  "no-precache",
  "incomplete",
];

/** True for a well-formed worker-reported failure reason. */
export function isPrecacheFailureReason(
  value: unknown
): value is PrecacheFailureReason {
  return (
    typeof value === "string" &&
    (PRECACHE_FAILURE_REASONS as readonly string[]).indexOf(value) !== -1
  );
}

/**
 * The single reason reported for a fill whose core pages failed
 * more than one way: a thrown fetch (connection gone) outranks an
 * HTTP error, which outranks a page that simply never landed.
 */
export function dominantPrecacheFailure(flags: {
  network?: boolean;
  http?: boolean;
}): PrecacheFailureReason {
  if (flags.network) return "network";
  if (flags.http) return "http";
  return "incomplete";
}

/**
 * Per-fetch bound for precache fills (bug-hunt pwa R8): a stalled
 * connection must fail the save — with a retry offered — instead
 * of hanging the fill (and the "Saving your trip…" spinner)
 * forever. Generous enough for a large photo on slow Wi-Fi; the
 * 3 s navigation timeout stays separate.
 */
export const PRECACHE_TIMEOUT_MS = 30000;

/**
 * True for a storage-quota failure thrown by Cache.put. Browsers
 * surface it as a DOMException named "QuotaExceededError" — the
 * name check is the portable signal the worker has always used.
 */
export function isQuotaError(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    (err as { name?: unknown }).name === "QuotaExceededError"
  );
}

/**
 * Cache.put with one quota recovery (bug-hunt pwa R6). The retry
 * copy is cloned BEFORE the first put: Cache.put consumes the body
 * it is given, so cloning after a failed put clones a disturbed
 * body and throws — the old retry could never store anything. On a
 * quota failure `evict` frees space (the worker passes its
 * oldest-ended-portal eviction) and the retry stores the pre-put
 * clone, so a recovered entry always holds the full original body,
 * never an empty one. Never throws: any failure returns false and
 * the caller skips the entry; a previous good copy under the same
 * key is left untouched, since a failed put replaces nothing.
 */
export async function putWithQuotaRetry(
  cache: { put: (key: string, response: Response) => Promise<void> },
  key: string,
  response: Response,
  evict: () => Promise<boolean>
): Promise<boolean> {
  const retryCopy = response.clone();
  try {
    await cache.put(key, response);
    return true;
  } catch (err) {
    if (!isQuotaError(err)) return false;
    let evicted = false;
    try {
      evicted = await evict();
    } catch {
      return false;
    }
    if (!evicted) return false;
    try {
      await cache.put(key, retryCopy);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Declared offline cache caps (bug-hunt pwa R5). The precache JSON
 * carries these per portal (app/portal/[portalSlug]/page.tsx:
 * perFile 5242880 = 5 MiB, perPortal 26214400 = 25 MiB, from the
 * PWA plan's "~5 MB/file, ~25-30 MB/portal"); these defaults cover
 * write paths with no precache context (runtime upload/shared
 * caching). No separate shared-cache number was ever declared, so
 * the shared bucket is bounded by the same 25 MiB scale.
 */
export const DEFAULT_PORTAL_CAPS = { perFile: 5242880, perPortal: 26214400 };
export const SHARED_CACHE_CAP = 26214400;

/**
 * Trim priority of a cache entry. "core" (wall + itinerary page
 * HTML — the readiness entries) and "protected" (the shared
 * ended/offline fallback pages) are never trimmed. Everything else
 * trims oldest-first within its kind, photos before other uploads
 * before plain assets, so a photo-heavy portal sheds photos long
 * before it could touch a page or a document.
 */
export type CacheEntryKind = "core" | "photo" | "upload" | "asset" | "protected";

/** Pathname of a cache key (full URL or bare path). */
export function cacheKeyPathname(key: string): string {
  try {
    return new URL(key).pathname;
  } catch {
    return key.split("?")[0].split("#")[0];
  }
}

/** Trim kind of an entry in a per-portal content cache. */
export function classifyPortalCacheEntry(key: string): CacheEntryKind {
  if (isPortalPageUrl(key)) return "core";
  const pathname = cacheKeyPathname(key);
  if (pathname.indexOf("/api/uploads/itinerary-photos/") === 0) return "photo";
  if (pathname.indexOf("/api/uploads/") === 0) return "upload";
  return "asset";
}

/** Trim kind of an entry in the shared cache. */
export function classifySharedCacheEntry(key: string): CacheEntryKind {
  const pathname = cacheKeyPathname(key);
  if (pathname === "/portal/ended" || pathname === "/portal/offline") {
    return "protected";
  }
  return "asset";
}

export interface CacheEntryInfo {
  key: string;
  size: number;
  kind: CacheEntryKind;
}

/**
 * Which entries to delete so `incomingSize` more bytes fit under
 * `cap` (bug-hunt pwa R5). `entries` is in cache.keys() order
 * (oldest first). Trimming walks photos oldest-first, then other
 * uploads, then assets; core/protected entries and the incoming
 * key itself are never trimmed (replacing a key frees its old
 * size). `fits` is false when even trimming everything trimmable
 * cannot make room — non-core callers then skip the write instead
 * of evicting a page or another portal.
 */
export function planCacheTrim(
  entries: CacheEntryInfo[],
  incomingKey: string,
  incomingSize: number,
  cap: number
): { trim: string[]; fits: boolean } {
  const incomingId = stripQueryKey(incomingKey);
  let total = 0;
  let replaced = 0;
  for (const entry of entries) {
    total += entry.size;
    if (stripQueryKey(entry.key) === incomingId) replaced = entry.size;
  }
  let projected = total - replaced + incomingSize;
  if (projected <= cap) return { trim: [], fits: true };
  const trim: string[] = [];
  const order: CacheEntryKind[] = ["photo", "upload", "asset"];
  for (const kind of order) {
    for (const entry of entries) {
      if (projected <= cap) break;
      if (entry.kind !== kind) continue;
      if (stripQueryKey(entry.key) === incomingId) continue;
      trim.push(entry.key);
      projected -= entry.size;
    }
    if (projected <= cap) break;
  }
  return { trim, fits: projected <= cap };
}

/**
 * Stored byte size of a response, measured on a clone so the
 * original stays undisturbed for the put. Blob size first: Cache
 * Storage holds the decoded body, and the trim accounting
 * (cacheTotalBytes / listCacheEntries) sums blob sizes, so the
 * incoming size must be measured the same way. Null when the size
 * cannot be measured at all.
 */
export async function responseByteSize(response: Response): Promise<number | null> {
  try {
    return (await response.clone().blob()).size;
  } catch {
    const len = response.headers.get("content-length");
    if (len) {
      const size = Number(len);
      if (!Number.isNaN(size) && size >= 0) return size;
    }
    return null;
  }
}

/** Minimal Cache surface the cap helpers need (mockable in tests). */
export interface CapCache {
  put: (key: string, response: Response) => Promise<void>;
  match: (key: string) => Promise<Response | undefined>;
  keys: () => Promise<{ url: string }[]>;
  delete: (key: string) => Promise<boolean>;
}

/** Every entry in a cache with its stored size and trim kind. */
export async function listCacheEntries(
  cache: CapCache,
  classify: (key: string) => CacheEntryKind
): Promise<CacheEntryInfo[]> {
  const out: CacheEntryInfo[] = [];
  const keys = await cache.keys();
  for (const key of keys) {
    const hit = await cache.match(key.url);
    if (!hit) continue;
    let size = 0;
    try {
      size = (await hit.clone().blob()).size;
    } catch {
      // Unreadable entry counts as 0 (same as cacheTotalBytes).
    }
    out.push({ key: key.url, size, kind: classify(key.url) });
  }
  return out;
}

export interface PutWithCapsOptions {
  /** Total byte cap for the target cache. */
  cap: number;
  /** Per-file cap for precache writes; null/omitted = no per-file skip. */
  perFileCap?: number | null;
  classify: (key: string) => CacheEntryKind;
  /**
   * Core writes (page HTML) trim whatever they can, then store
   * anyway: readiness depends on the page landing, and core bytes
   * are small. Non-core writes that cannot fit are skipped.
   */
  core?: boolean;
  /** Quota backstop, passed through to putWithQuotaRetry. */
  evict: () => Promise<boolean>;
}

/**
 * Cache write that enforces the declared caps before storing
 * (bug-hunt pwa R5): measure the response, skip it when it breaks
 * the per-file cap, trim this cache's own oldest photos/uploads/
 * assets until it fits under the total cap, then store through
 * putWithQuotaRetry (the quota path stays the backstop, so cap
 * trimming makes QuotaExceededError rarer, never replaces its
 * recovery). Trimming only ever touches the target cache, so one
 * portal can never shed another portal's offline copy to fit.
 * Never throws; false means the entry was skipped.
 */
export async function putWithCaps(
  cache: CapCache,
  key: string,
  response: Response,
  opts: PutWithCapsOptions
): Promise<boolean> {
  const size = await responseByteSize(response);
  if (size == null) {
    // Unmeasurable body: fall back to the plain quota-safe put
    // rather than blocking the write on accounting.
    return putWithQuotaRetry(cache, key, response, opts.evict);
  }
  if (opts.perFileCap != null && size > opts.perFileCap) return false;
  let entries: CacheEntryInfo[] | null = null;
  try {
    entries = await listCacheEntries(cache, opts.classify);
  } catch {
    entries = null;
  }
  if (entries) {
    const plan = planCacheTrim(entries, key, size, opts.cap);
    for (const doomed of plan.trim) {
      try {
        await cache.delete(doomed);
      } catch {
        // Best-effort: a failed delete just leaves the entry.
      }
    }
    if (!plan.fits && !opts.core) return false;
  }
  return putWithQuotaRetry(cache, key, response, opts.evict);
}

/** Content of <meta name="..."> in an HTML string, either attr order. */
export function extractMeta(html: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nameFirst = new RegExp(
    "<meta[^>]*\\bname\\s*=\\s*[\"']" + escaped + "[\"'][^>]*\\bcontent\\s*=\\s*[\"']([^\"']*)[\"']",
    "i"
  );
  const contentFirst = new RegExp(
    "<meta[^>]*\\bcontent\\s*=\\s*[\"']([^\"']*)[\"'][^>]*\\bname\\s*=\\s*[\"']" + escaped + "[\"']",
    "i"
  );
  const match = nameFirst.exec(html) || contentFirst.exec(html);
  return match ? match[1] : null;
}

/** Same-origin asset URLs referenced by an HTML string. */
export function extractAssetUrls(html: string): string[] {
  const prefixes = ["/_next/static/", "/api/uploads/", "/images/", "/icons/portal/"];
  const found: string[] = [];
  const seen: Record<string, boolean> = {};
  const push = (candidate: string) => {
    const url = candidate.trim();
    if (!url || seen[url]) return;
    for (const prefix of prefixes) {
      if (url.indexOf(prefix) === 0) {
        seen[url] = true;
        found.push(url);
        return;
      }
    }
  };
  const attrRe = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(html)) !== null) push(match[1]);
  const srcsetRe = /\bsrcset\s*=\s*["']([^"']+)["']/gi;
  while ((match = srcsetRe.exec(html)) !== null) {
    for (const part of match[1].split(",")) {
      push(part.trim().split(/\s+/)[0] ?? "");
    }
  }
  return found;
}

/** The embedded precache manifest from wall HTML, or null. */
export function extractPrecacheJson(html: string): PortalPrecacheJson | null {
  const match =
    /<script[^>]*\bid\s*=\s*["']mct-portal-precache["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as PortalPrecacheJson;
  } catch {
    return null;
  }
}

/**
 * The complete portal service worker as verbatim plain JS: the pure
 * helpers above written out again, then main() with the
 * install/activate/fetch/message handlers, registry, precache fill,
 * and quota eviction. Behaviour must match the TS helpers exactly;
 * the test suite evaluates this string and asserts that.
 *
 * This is a PLAIN template literal with every backslash doubled, so
 * its value is byte-identical to the worker code as written. Do not
 * switch to String.raw: the SWC production minifier cooks String.raw
 * templates (interpreting escapes), which corrupts regex literals
 * in the shipped worker. Do not replace this with .toString()
 * assembly either (see header comment).
 */
export const PORTAL_SW_SOURCE: string = `// MyCalTravels portal offline service worker (per-portal PWA).

function stripQueryKey(url) {
  try {
    const parsed = new URL(url, self.location.origin);
    return parsed.origin + parsed.pathname;
  } catch {
    return url.split("?")[0].split("#")[0];
  }
}

function parsePortalSlug(pathname) {
  const reserved = ["access", "consume", "logout", "sw.js", "ended", "offline"];
  const match = /^\\/portal\\/([^/]+)(?:\\/.*)?$/.exec(pathname);
  if (!match) return null;
  const slug = match[1];
  if (reserved.indexOf(slug) !== -1) return null;
  return slug;
}

function isPortalPageUrl(url) {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split("?")[0].split("#")[0];
  }
  const wall = /^\\/portal\\/([^/]+)\\/?$/.exec(pathname);
  const itinerary = /^\\/portal\\/([^/]+)\\/itinerary\\/\\d+\\/?$/.exec(pathname);
  const slug = wall ? wall[1] : itinerary ? itinerary[1] : null;
  if (!slug) return false;
  const reserved = ["access", "consume", "logout", "sw.js", "ended", "offline"];
  return reserved.indexOf(slug) === -1;
}

function withinCaps(size, caps, currentTotal) {
  if (size == null) return true;
  if (size > caps.perFile) return false;
  return currentTotal + size <= caps.perPortal;
}

function stateAction(state, pwa) {
  if (state === "ok") {
    if (pwa === undefined) return "update";
    return pwa === "1" ? "update" : "passthrough";
  }
  if (state === "expired" || state === "paused") return "keep-ribbon";
  if (state === "banned" || state === "removed") return "purge";
  return "passthrough";
}

function parseItineraryId(url) {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split("?")[0].split("#")[0];
  }
  const match = /^\\/portal\\/[^/]+\\/itinerary\\/(\\d+)\\/?$/.exec(pathname);
  return match ? Number(match[1]) : null;
}

function mergeItineraryRevisions(existing, incoming) {
  const byId = new Map();
  for (const list of [existing, incoming]) {
    for (const item of list ?? []) {
      if (!item || typeof item.id !== "number" || !Number.isInteger(item.id) || item.id <= 0) {
        continue;
      }
      const revision =
        typeof item.revision === "number" && Number.isInteger(item.revision) && item.revision >= 0
          ? item.revision
          : null;
      if (!byId.has(item.id) || revision !== null) byId.set(item.id, revision);
    }
  }
  return Array.from(byId.entries()).map(([id, revision]) => ({ id, revision }));
}

function isPurgeExpired(purgeAfter, today) {
  return !!purgeAfter && String(purgeAfter) < today;
}

function isEndedState(state) {
  return state === "banned" || state === "removed" || state === "ended";
}

function optOutKey(slug) {
  return "/__optout__/" + slug;
}

function isOptOutEntry(raw) {
  return !!raw && typeof raw === "object" && raw.optedOut === true;
}

function isPrecacheFailureReason(value) {
  return (
    value === "network" ||
    value === "http" ||
    value === "no-precache" ||
    value === "incomplete"
  );
}

function dominantPrecacheFailure(flags) {
  if (flags && flags.network) return "network";
  if (flags && flags.http) return "http";
  return "incomplete";
}

function isQuotaError(err) {
  return !!err && typeof err === "object" && err.name === "QuotaExceededError";
}

async function putWithQuotaRetry(cache, key, response, evict) {
  // Clone BEFORE the first put: cache.put consumes the body it is
  // given, so a clone taken after a failed put would clone a
  // disturbed body and throw (bug-hunt pwa R6). The retry copy
  // must exist while the response is still undisturbed, so a
  // recovered entry always stores the full original body. Never
  // throws: any failure returns false and the caller skips the
  // entry, leaving any previous good copy untouched.
  const retryCopy = response.clone();
  try {
    await cache.put(key, response);
    return true;
  } catch (err) {
    if (!isQuotaError(err)) return false;
    let evicted = false;
    try {
      evicted = await evict();
    } catch {
      return false;
    }
    if (!evicted) return false;
    try {
      await cache.put(key, retryCopy);
      return true;
    } catch {
      return false;
    }
  }
}

function cacheKeyPathname(key) {
  try {
    return new URL(key).pathname;
  } catch {
    return key.split("?")[0].split("#")[0];
  }
}

function classifyPortalCacheEntry(key) {
  if (isPortalPageUrl(key)) return "core";
  const pathname = cacheKeyPathname(key);
  if (pathname.indexOf("/api/uploads/itinerary-photos/") === 0) return "photo";
  if (pathname.indexOf("/api/uploads/") === 0) return "upload";
  return "asset";
}

function classifySharedCacheEntry(key) {
  const pathname = cacheKeyPathname(key);
  if (pathname === "/portal/ended" || pathname === "/portal/offline") {
    return "protected";
  }
  return "asset";
}

function planCacheTrim(entries, incomingKey, incomingSize, cap) {
  const incomingId = stripQueryKey(incomingKey);
  let total = 0;
  let replaced = 0;
  for (const entry of entries) {
    total += entry.size;
    if (stripQueryKey(entry.key) === incomingId) replaced = entry.size;
  }
  let projected = total - replaced + incomingSize;
  if (projected <= cap) return { trim: [], fits: true };
  const trim = [];
  const order = ["photo", "upload", "asset"];
  for (const kind of order) {
    for (const entry of entries) {
      if (projected <= cap) break;
      if (entry.kind !== kind) continue;
      if (stripQueryKey(entry.key) === incomingId) continue;
      trim.push(entry.key);
      projected -= entry.size;
    }
    if (projected <= cap) break;
  }
  return { trim, fits: projected <= cap };
}

async function responseByteSize(response) {
  try {
    return (await response.clone().blob()).size;
  } catch {
    const len = response.headers.get("content-length");
    if (len) {
      const size = Number(len);
      if (!Number.isNaN(size) && size >= 0) return size;
    }
    return null;
  }
}

async function listCacheEntries(cache, classify) {
  const out = [];
  const keys = await cache.keys();
  for (const key of keys) {
    const hit = await cache.match(key.url);
    if (!hit) continue;
    let size = 0;
    try {
      size = (await hit.clone().blob()).size;
    } catch {
      // Unreadable entry counts as 0 (same as cacheTotalBytes).
    }
    out.push({ key: key.url, size, kind: classify(key.url) });
  }
  return out;
}

async function putWithCaps(cache, key, response, opts) {
  // Enforce the declared caps on write (bug-hunt pwa R5): measure,
  // skip over the per-file cap, trim this cache's own oldest
  // photos/uploads/assets until the entry fits under the total
  // cap, then store through putWithQuotaRetry so the quota path
  // stays the backstop. Core writes (page HTML) trim what they
  // can and store anyway; non-core writes that cannot fit are
  // skipped. Only the target cache is ever trimmed, so one
  // portal cannot shed another portal's offline copy. Never
  // throws; false means the entry was skipped.
  const size = await responseByteSize(response);
  if (size == null) {
    return putWithQuotaRetry(cache, key, response, opts.evict);
  }
  if (opts.perFileCap != null && size > opts.perFileCap) return false;
  let entries = null;
  try {
    entries = await listCacheEntries(cache, opts.classify);
  } catch {
    entries = null;
  }
  if (entries) {
    const plan = planCacheTrim(entries, key, size, opts.cap);
    for (const doomed of plan.trim) {
      try {
        await cache.delete(doomed);
      } catch {
        // Best-effort: a failed delete just leaves the entry.
      }
    }
    if (!plan.fits && !opts.core) return false;
  }
  return putWithQuotaRetry(cache, key, response, opts.evict);
}

function extractMeta(html, name) {
  const escaped = name.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
  const nameFirst = new RegExp(
    "<meta[^>]*\\\\bname\\\\s*=\\\\s*[\\"']" + escaped + "[\\"'][^>]*\\\\bcontent\\\\s*=\\\\s*[\\"']([^\\"']*)[\\"']",
    "i"
  );
  const contentFirst = new RegExp(
    "<meta[^>]*\\\\bcontent\\\\s*=\\\\s*[\\"']([^\\"']*)[\\"'][^>]*\\\\bname\\\\s*=\\\\s*[\\"']" + escaped + "[\\"']",
    "i"
  );
  const match = nameFirst.exec(html) || contentFirst.exec(html);
  return match ? match[1] : null;
}

function extractAssetUrls(html) {
  const prefixes = ["/_next/static/", "/api/uploads/", "/images/", "/icons/portal/"];
  const found = [];
  const seen = {};
  const push = (candidate) => {
    const url = candidate.trim();
    if (!url || seen[url]) return;
    for (const prefix of prefixes) {
      if (url.indexOf(prefix) === 0) {
        seen[url] = true;
        found.push(url);
        return;
      }
    }
  };
  const attrRe = /\\b(?:src|href)\\s*=\\s*["']([^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(html)) !== null) push(match[1]);
  const srcsetRe = /\\bsrcset\\s*=\\s*["']([^"']+)["']/gi;
  while ((match = srcsetRe.exec(html)) !== null) {
    for (const part of match[1].split(",")) {
      push(part.trim().split(/\\s+/)[0] ?? "");
    }
  }
  return found;
}

function extractPrecacheJson(html) {
  const match =
    /<script[^>]*\\bid\\s*=\\s*["']mct-portal-precache["'][^>]*>([\\s\\S]*?)<\\/script>/i.exec(html);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function main() {
  const sw = self;
  const REGISTRY_CACHE = "mct-portal-registry";
  const SHARED_CACHE = "mct-portal-shared";
  // Declared offline caps (bug-hunt pwa R5): the precache JSON
  // carries perFile/perPortal per portal; these defaults cover
  // runtime writes with no precache context. No separate
  // shared-cache number was ever declared, so the shared bucket
  // is bounded by the same 25 MiB scale.
  const DEFAULT_CAPS = { perFile: 5242880, perPortal: 26214400 };
  const SHARED_CACHE_CAP = 26214400;
  const NETWORK_TIMEOUT_MS = 3000;
  const PRECACHE_TIMEOUT_MS = 30000;
  const SW_VERSION = 1;
  void SW_VERSION;
  const contentCacheName = (id) => "mct-portal-" + id + "-content";
  const todayKey = () => new Date().toISOString().slice(0, 10);

  const registryKey = (slug) => "/__registry__/" + slug;

  async function getRegistry(slug) {
    try {
      const cache = await caches.open(REGISTRY_CACHE);
      const hit = await cache.match(registryKey(slug));
      if (!hit) return null;
      return await hit.json();
    } catch {
      return null;
    }
  }

  async function setRegistry(slug, entry) {
    const cache = await caches.open(REGISTRY_CACHE);
    // Best-effort (pwa R6): registry bookkeeping must never throw
    // through a navigation or abort a precache fill on quota.
    await putWithQuotaRetry(
      cache,
      registryKey(slug),
      new Response(JSON.stringify(entry), {
        headers: { "Content-Type": "application/json" },
      }),
      () => evictOldestEnded(entry?.portalId ?? null)
    );
  }

  async function deleteRegistry(slug) {
    const cache = await caches.open(REGISTRY_CACHE);
    await cache.delete(registryKey(slug));
  }

  async function listRegistry() {
    const out = [];
    try {
      const cache = await caches.open(REGISTRY_CACHE);
      const keys = await cache.keys();
      for (const key of keys) {
        const pathname = new URL(key.url).pathname;
        const match = /^\\/__registry__\\/(.+)$/.exec(pathname);
        if (!match) continue;
        const hit = await cache.match(key);
        if (!hit) continue;
        try {
          out.push({ slug: decodeURIComponent(match[1]), entry: await hit.json() });
        } catch {
          // Corrupt entry: skip it; orphan sweep will clean its cache.
        }
      }
    } catch {
      // Registry unreadable: treat as empty.
    }
    return out;
  }

  // "Removed from this device" tombstones (pwa R11): a per-portal
  // opt-out record in the registry cache under its own key. While
  // one exists, no path may (re)create that portal's offline copy —
  // the member's explicit removal sticks across visits, sign-ins,
  // and worker updates until they explicitly re-enable offline.
  async function getOptOut(slug) {
    try {
      const cache = await caches.open(REGISTRY_CACHE);
      const hit = await cache.match(optOutKey(slug));
      if (!hit) return null;
      const entry = await hit.json();
      return isOptOutEntry(entry) ? entry : null;
    } catch {
      return null;
    }
  }

  async function setOptOut(slug, portalId) {
    const cache = await caches.open(REGISTRY_CACHE);
    await putWithQuotaRetry(
      cache,
      optOutKey(slug),
      new Response(
        JSON.stringify({
          optedOut: true,
          portalId: portalId ?? null,
          optedOutAt: new Date().toISOString(),
        }),
        { headers: { "Content-Type": "application/json" } }
      ),
      () => evictOldestEnded(portalId ?? null)
    );
  }

  async function clearOptOut(slug) {
    const cache = await caches.open(REGISTRY_CACHE);
    await cache.delete(optOutKey(slug));
  }

  async function fetchWithTimeout(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
    try {
      return await fetch(url, { signal: controller.signal, credentials: "same-origin" });
    } finally {
      clearTimeout(timer);
    }
  }

  // Precache fetches get their own, longer bound (bug-hunt pwa
  // R8): a stalled connection aborts and fails the save — with a
  // retry offered — instead of hanging the fill forever.
  async function fetchPrecache(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PRECACHE_TIMEOUT_MS);
    try {
      return await fetch(url, { signal: controller.signal, credentials: "same-origin" });
    } finally {
      clearTimeout(timer);
    }
  }

  function injectStateScript(html, state) {
    const script = '<script>window.__MCT_PORTAL_STATE="' + state + '"</script>';
    if (html.indexOf("</head>") !== -1) return html.replace("</head>", script + "</head>");
    return script + html;
  }

  function htmlResponse(html) {
    return new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  async function notifyClients(message) {
    const clients = await sw.clients.matchAll({ includeUncontrolled: true });
    for (const client of clients) client.postMessage(message);
  }

  /**
   * Record a failed offline save and tell the page (bug-hunt pwa
   * R8): the registry keeps the failure (reason class + time) so
   * mct-status can report it after a reload, and open clients get
   * mct-cache-failed so the card leaves "Saving your trip…" for
   * the failure state with a retry. Never stamps readiness — the
   * offline-ready beacon fires only from mct-cache-ready. A
   * portal that already verified ready keeps its good copy: a
   * transient re-fill failure is not a save failure. Removed
   * (opted-out) portals are never recorded — callers check the
   * tombstone first, and precacheFill re-checks it.
   */
  async function recordSaveFailure(slug, reason, portalIdHint, force) {
    const existing = await getRegistry(slug);
    // Handler-level failures (a transient wall refetch) never
    // un-ready a verified copy; precacheFill's verify step passes
    // force because it has already proved the copy incomplete.
    if (!force && existing?.ready) return;
    await setRegistry(slug, {
      portalId: existing?.portalId ?? portalIdHint ?? null,
      purgeAfter: existing?.purgeAfter ?? null,
      state: existing?.state ?? null,
      updatedAt: existing?.updatedAt ?? null,
      revision: existing?.revision ?? null,
      itineraries: existing?.itineraries ?? [],
      pages: existing?.pages,
      ready: false,
      saveFailed: { reason, at: new Date().toISOString() },
    });
    await notifyClients({ type: "mct-cache-failed", slug, reason });
  }

  /** Fetch + store any missing snapshot assets, then the HTML last. */
  async function snapshotPage(cache, url, html, portalId) {
    const assets = extractAssetUrls(html);
    const precache = extractPrecacheJson(html);
    const perFileCap = precache?.caps?.perFile ?? DEFAULT_CAPS.perFile;
    const perPortalCap = precache?.caps?.perPortal ?? DEFAULT_CAPS.perPortal;
    const docKeys = new Set((precache?.documents || []).map((d) => stripQueryKey(d.url)));
    for (const asset of assets) {
      try {
        if (await cache.match(asset)) continue;
        const isUpload = asset.indexOf("/api/uploads/") === 0;
        // Uploads always land in this portal's cache: handleUpload
        // never serves them from shared, and a shared copy would
        // survive this portal's ban purge (bugfix slice E).
        if (!isUpload) {
          const shared = await caches.open(SHARED_CACHE);
          if (await shared.match(asset)) continue;
        }
        // Documents belong to the capped precache loop, never here:
        // caching one here would bypass the per-file/per-portal caps.
        if (isUpload && docKeys.has(stripQueryKey(asset))) continue;
        const res = await fetchPrecache(asset);
        if (res.status !== 200) continue;
        // Caps on write (bug-hunt pwa R5): uploads keep the
        // per-file skip; every asset counts against the
        // per-portal total and trims this portal's oldest
        // photos/uploads/assets to fit — never a page.
        await putWithCaps(cache, asset, res, {
          cap: perPortalCap,
          perFileCap: isUpload ? perFileCap : null,
          classify: classifyPortalCacheEntry,
          evict: () => evictOldestEnded(portalId),
        });
      } catch {
        // Best-effort: one bad asset never blocks the page snapshot.
      }
    }
    // HTML last, with quota recovery (pwa R6): a failed put keeps
    // the previous snapshot (a failed put replaces nothing) and
    // never throws into the navigation or the precache fill — the
    // live page was already served; only the offline copy waits
    // for the next successful snapshot. Core write (pwa R5): the
    // page trims photos/uploads/assets to fit and lands anyway —
    // readiness depends on it, and trimming never touches pages.
    await putWithCaps(cache, stripQueryKey(url), htmlResponse(html), {
      cap: perPortalCap,
      classify: classifyPortalCacheEntry,
      core: true,
      evict: () => evictOldestEnded(portalId),
    });
  }

  async function cacheTotalBytes(cache) {
    let total = 0;
    const keys = await cache.keys();
    for (const key of keys) {
      const hit = await cache.match(key);
      if (!hit) continue;
      try {
        total += (await hit.clone().blob()).size;
      } catch {
        // Unreadable entry contributes nothing.
      }
    }
    return total;
  }

  /**
   * Drop every /api/uploads/ entry from the shared cache (bugfix
   * slice E). Uploads belong in per-portal content caches only —
   * anything in shared is a legacy leak the ban purge could not
   * reach. Shared assets (chunks, fonts, ended/offline pages)
   * are untouched.
   */
  async function sweepSharedUploads() {
    try {
      const shared = await caches.open(SHARED_CACHE);
      const keys = await shared.keys();
      for (const key of keys) {
        if (new URL(key.url).pathname.indexOf("/api/uploads/") === 0) {
          await shared.delete(key);
        }
      }
    } catch {
      // Best-effort: the registry gate still refuses ended portals.
    }
  }

  /** Purge one portal's offline copy: content cache + shared uploads. */
  async function purgePortalCaches(portalId) {
    if (portalId != null) await caches.delete(contentCacheName(portalId));
    await sweepSharedUploads();
  }

  /** Evict the oldest-ended other portal to make room. Returns true if one went. */
  async function evictOldestEnded(excludePortalId) {
    const entries = await listRegistry();
    const candidates = entries
      .filter(
        (e) =>
          e.entry.portalId != null &&
          e.entry.portalId !== excludePortalId &&
          !!e.entry.purgeAfter
      )
      .sort((a, b) => String(a.entry.purgeAfter).localeCompare(String(b.entry.purgeAfter)));
    const victim = candidates[0];
    if (!victim || victim.entry.portalId == null) return false;
    await caches.delete(contentCacheName(victim.entry.portalId));
    await deleteRegistry(victim.slug);
    return true;
  }

  async function precacheFill(precache) {
    const portalId = precache.portalId;
    const slug = precache.slug;
    // Removed from this device (pwa R11): never refill a portal the
    // member explicitly removed. Only mct-enable-offline (an
    // explicit member tap) clears the tombstone and refills.
    if (await getOptOut(slug)) return;
    // Past the purge date the trip self-deletes (bugfix slice E):
    // never refill a portal whose keep-until has passed.
    if (isPurgeExpired(precache.purgeAfter, todayKey())) {
      await purgePortalCaches(portalId);
      await setRegistry(slug, {
        portalId,
        purgeAfter: precache.purgeAfter ?? null,
        state: "ended",
        updatedAt: new Date().toISOString(),
        revision: null,
        itineraries: [],
      });
      return;
    }
    const caps = precache.caps || DEFAULT_CAPS;
    const cache = await caches.open(contentCacheName(portalId));

    // Pages first (wall + itineraries): only snapshot ok+pwa pages.
    // Core-page outcomes are tracked so a fill that cannot verify
    // ready reports WHY (bug-hunt pwa R8) instead of leaving the
    // page on "Saving your trip…" forever. Documents/photos below
    // stay best-effort and never fail the save (pwa R5/R6).
    const pageUrls = Array.from(
      new Set([...(precache.pages || []), ...(precache.itineraries || []).map((i) => i.url)])
    );
    let coreNetworkFail = false;
    let coreHttpFail = false;
    for (const pageUrl of pageUrls) {
      try {
        const res = await fetchPrecache(pageUrl);
        if (res.status !== 200) {
          coreHttpFail = true;
          continue;
        }
        const html = await res.text();
        if (stateAction(extractMeta(html, "mct-portal-state"), extractMeta(html, "mct-portal-pwa")) !== "update") {
          continue;
        }
        await snapshotPage(cache, pageUrl, html, portalId);
      } catch {
        // Offline mid-fill: keep whatever landed.
        coreNetworkFail = true;
      }
    }

    // Documents under caps, full 200s only (never a Range request).
    let total = await cacheTotalBytes(cache);
    for (const doc of precache.documents || []) {
      try {
        if (!withinCaps(doc.size, caps, total)) continue;
        if (await cache.match(doc.url)) continue;
        const res = await fetchPrecache(doc.url);
        if (res.status !== 200) continue;
        const size = (await res.clone().blob()).size;
        if (!withinCaps(size, caps, total)) continue;
        if (await putWithQuotaRetry(cache, doc.url, res, () => evictOldestEnded(portalId))) total += size;
      } catch {
        // Skip this document; the marker stays "open once online".
      }
    }

    // Photos + hero, under the same caps as documents (bug-hunt
    // pwa R5): per-file skip, per-portal total enforced by
    // trimming this portal's oldest photos first — the wall and
    // itinerary pages above are core and never trimmed.
    const photoUrls = [...(precache.photos || []), ...(precache.hero ? [precache.hero] : [])];
    for (const photoUrl of photoUrls) {
      try {
        if (await cache.match(photoUrl)) continue;
        const res = await fetchPrecache(photoUrl);
        if (res.status === 200) {
          await putWithCaps(cache, photoUrl, res, {
            cap: caps.perPortal,
            perFileCap: caps.perFile,
            classify: classifyPortalCacheEntry,
            evict: () => evictOldestEnded(portalId),
          });
        }
      } catch {
        // Best-effort.
      }
    }

    // Verify the essentials landed before claiming readiness. Match by
    // the same stripped keys snapshotPage put under, or relative URLs
    // resolve differently and ready is never set.
    const wallHit = await cache.match(stripQueryKey("/portal/" + slug));
    let itinerariesOk = true;
    for (const itin of precache.itineraries || []) {
      if (!(await cache.match(stripQueryKey(itin.url)))) itinerariesOk = false;
    }
    const existing = await getRegistry(slug);
    const pages = pageUrls.map((u) => stripQueryKey(u));
    if (wallHit && itinerariesOk) {
      const updatedAt = new Date().toISOString();
      // Record which itinerary revisions this device now holds so
      // the offline-ready beacon can sync lastSeenVersion (the
      // beacon needs itineraryId + revision; revision alone was
      // ignored server-side — bugfix slice E).
      const itineraries = mergeItineraryRevisions(
        existing?.itineraries,
        (precache.itineraries || []).map((i) => ({ id: i.id, revision: i.revision ?? null }))
      );
      await setRegistry(slug, {
        portalId,
        purgeAfter: precache.purgeAfter ?? existing?.purgeAfter ?? null,
        state: "ok",
        updatedAt,
        revision:
          existing?.revision ??
          itineraries.find((i) => i.revision != null)?.revision ??
          null,
        itineraries,
        ready: true,
        pages,
      });
      await notifyClients({ type: "mct-cache-ready", slug, updatedAt, itineraries });
    } else {
      // Keep the page list fresh so mct-status can tell "not ready yet"
      // instead of falling back to a wall-only check — then record
      // the failure (bug-hunt pwa R8) so the page shows it with a
      // retry instead of spinning forever. Readiness is never
      // claimed here: ready stays false and no beacon fires.
      if (existing) {
        await setRegistry(slug, { ...existing, pages });
      }
      await recordSaveFailure(
        slug,
        dominantPrecacheFailure({ network: coreNetworkFail, http: coreHttpFail }),
        portalId,
        true
      );
    }
  }

  /**
   * Fetch the wall and run its precache fill, reporting failure
   * instead of swallowing it (bug-hunt pwa R8): a thrown fetch is
   * "network", a non-200 wall is "http", and a wall with no save
   * manifest (expired sign-in in the installed app) is
   * "no-precache". Banned/removed walls stay silent — the ended
   * page owns those states. Callers handle the opt-out tombstone
   * (mct-precache checks it, mct-enable-offline clears it first).
   */
  async function fillFromWall(slug) {
    try {
      const res = await fetchPrecache("/portal/" + slug);
      if (res.status !== 200) {
        await recordSaveFailure(slug, "http", null, false);
        return;
      }
      const html = await res.text();
      const precache = extractPrecacheJson(html);
      if (!precache) {
        const state = extractMeta(html, "mct-portal-state");
        if (state === "banned" || state === "removed") return;
        await recordSaveFailure(slug, "no-precache", null, false);
        return;
      }
      await precacheFill(precache);
    } catch {
      await recordSaveFailure(slug, "network", null, false);
    }
  }

  async function handleNavigation(request, slug, event) {
    const url = request.url;
    let networkResponse = null;
    try {
      networkResponse = await fetchWithTimeout(url);
    } catch {
      networkResponse = null;
    }

    if (networkResponse && networkResponse.status < 400) {
      const html = await networkResponse.clone().text();
      const state = extractMeta(html, "mct-portal-state");
      const pwa = extractMeta(html, "mct-portal-pwa");
      const action = stateAction(state, pwa);
      const metaPortalId = extractMeta(html, "mct-portal-id");
      const metaRevision = extractMeta(html, "mct-portal-revision");
      const revision = metaRevision ? Number(metaRevision) : null;
      // Purge-date enforcement on navigation (bugfix slice E):
      // the fresh meta wins when present (an empty meta means the
      // date was cleared server-side); otherwise fall back to the
      // registry copy. Past the date -> self-delete + ended,
      // without waiting for a service-worker update.
      const metaPurgeAfter = extractMeta(html, "mct-portal-purge-after");
      const registryBefore = await getRegistry(slug);
      // Removed from this device (pwa R11): the member's opt-out
      // wins over every refill path below. Server purge states
      // (banned/removed) still purge; the tombstone itself is
      // never touched here, so it survives even a ban/unban cycle.
      const optedOut = await getOptOut(slug);
      const effectivePurgeAfter =
        metaPurgeAfter !== null
          ? metaPurgeAfter || null
          : registryBefore?.purgeAfter ?? null;
      if (action !== "purge" && isPurgeExpired(effectivePurgeAfter, todayKey())) {
        const portalId = metaPortalId ? Number(metaPortalId) : registryBefore?.portalId ?? null;
        await purgePortalCaches(portalId);
        await setRegistry(slug, {
          portalId: portalId ?? registryBefore?.portalId ?? null,
          purgeAfter: effectivePurgeAfter,
          state: "ended",
          updatedAt: new Date().toISOString(),
          revision: null,
          itineraries: [],
        });
        const sharedEnded = await caches.open(SHARED_CACHE);
        const endedPage = await sharedEnded.match("/portal/ended");
        return endedPage || networkResponse;
      }

      if (action === "update") {
        // Opted out: serve the live page, cache nothing, write no
        // registry entry — a plain visit must not undo the removal.
        if (optedOut) return networkResponse;
        const existing = await getRegistry(slug);
        const portalId = metaPortalId ? Number(metaPortalId) : existing?.portalId ?? null;
        if (portalId != null && !Number.isNaN(portalId)) {
          const updatedAt = new Date().toISOString();
          const itinId = parseItineraryId(url);
          const itineraries =
            itinId != null
              ? mergeItineraryRevisions(existing?.itineraries, [{ id: itinId, revision }])
              : existing?.itineraries ?? [];
          await setRegistry(slug, {
            portalId,
            purgeAfter: effectivePurgeAfter,
            state: "ok",
            updatedAt,
            revision: revision ?? existing?.revision ?? null,
            itineraries,
            ready: existing?.ready,
            pages: existing?.pages,
            // A recorded save failure (pwa R8) survives navigation
            // bookkeeping until a fill verifies ready.
            saveFailed: existing?.saveFailed,
          });
          if (
            revision != null &&
            existing?.revision != null &&
            revision !== existing.revision
          ) {
            event.waitUntil(
              notifyClients({ type: "mct-itinerary-updated", slug, revision, updatedAt, itineraries })
            );
          }
          const cache = await caches.open(contentCacheName(portalId));
          event.waitUntil(snapshotPage(cache, url, html, portalId));
          const precache = extractPrecacheJson(html);
          if (precache) event.waitUntil(precacheFill(precache));
        }
        return networkResponse;
      }

      if (action === "keep-ribbon" && state) {
        // Opted out: no registry write (it would resurrect the
        // portal's offline bookkeeping) and no cached copy to
        // serve — the live expired/paused page stands.
        if (optedOut) return networkResponse;
        const existing = await getRegistry(slug);
        const portalId = metaPortalId ? Number(metaPortalId) : existing?.portalId ?? null;
        if (existing || portalId != null) {
          await setRegistry(slug, {
            portalId: portalId ?? existing?.portalId ?? null,
            purgeAfter: effectivePurgeAfter,
            state,
            updatedAt: existing?.updatedAt ?? null,
            revision: existing?.revision ?? null,
            itineraries: existing?.itineraries ?? [],
            ready: existing?.ready,
            pages: existing?.pages,
            saveFailed: existing?.saveFailed,
          });
        }
        if (portalId != null && !Number.isNaN(portalId)) {
          const cache = await caches.open(contentCacheName(portalId));
          const hit = await cache.match(stripQueryKey(url));
          if (hit) return htmlResponse(injectStateScript(await hit.text(), state));
        }
        return networkResponse;
      }

      if (action === "purge") {
        const existing = await getRegistry(slug);
        const portalId = metaPortalId ? Number(metaPortalId) : existing?.portalId ?? null;
        if (portalId != null && !Number.isNaN(portalId)) {
          await purgePortalCaches(portalId);
        } else {
          await sweepSharedUploads();
        }
        await setRegistry(slug, {
          portalId: portalId ?? existing?.portalId ?? null,
          purgeAfter: null,
          state,
          updatedAt: new Date().toISOString(),
          revision: null,
          itineraries: [],
        });
        const shared = await caches.open(SHARED_CACHE);
        const ended = await shared.match("/portal/ended");
        return ended || networkResponse;
      }

      // passthrough: promo portal, captive portal, or non-portal HTML.
      return networkResponse;
    }

    if (networkResponse) return networkResponse;

    // Network failure / timeout: serve from cache by registry state.
    const registry = await getRegistry(slug);
    const shared = await caches.open(SHARED_CACHE);
    // Purge date passed while offline: self-delete now instead of
    // serving the cached trip until the next SW update (slice E).
    if (registry && isPurgeExpired(registry.purgeAfter, todayKey())) {
      await purgePortalCaches(registry.portalId ?? null);
      await setRegistry(slug, {
        ...registry,
        state: "ended",
        revision: null,
        itineraries: [],
        updatedAt: new Date().toISOString(),
      });
      const ended = await shared.match("/portal/ended");
      if (ended) return ended;
      const offlinePage = await shared.match("/portal/offline");
      return offlinePage || Response.error();
    }
    if (isEndedState(registry?.state)) {
      const ended = await shared.match("/portal/ended");
      if (ended) return ended;
    }
    // Removed from this device (pwa R11): nothing of this portal
    // is served offline, even if a stray cache entry survived.
    if (await getOptOut(slug)) {
      const offlinePage = await shared.match("/portal/offline");
      return offlinePage || Response.error();
    }
    if (registry?.portalId != null) {
      const cache = await caches.open(contentCacheName(registry.portalId));
      const hit = await cache.match(stripQueryKey(url));
      if (hit) {
        const html = await hit.text();
        if (registry.state === "expired" || registry.state === "paused") {
          return htmlResponse(injectStateScript(html, registry.state));
        }
        return htmlResponse(html);
      }
    }
    const anyHit = await caches.match(stripQueryKey(url));
    if (anyHit) return anyHit;
    const offline = await shared.match("/portal/offline");
    return offline || Response.error();
  }

  async function handleSharedAsset(request) {
    const anyHit = await caches.match(request.url);
    if (anyHit) return anyHit;
    const res = await fetch(request);
    if (res.status === 200) {
      const shared = await caches.open(SHARED_CACHE);
      // Best-effort (pwa R6): a quota failure must never break the
      // live asset load — the network response is returned either way.
      // Shared cap (pwa R5): oldest shared assets trim first so
      // hashed chunks cannot accumulate across deploys forever;
      // the ended/offline fallback pages are protected.
      await putWithCaps(shared, request.url, res.clone(), {
        cap: SHARED_CACHE_CAP,
        classify: classifySharedCacheEntry,
        evict: () => evictOldestEnded(null),
      });
    }
    return res;
  }

  async function handleUpload(request) {
    // Registry gate (bugfix slice E): a banned or purge-expired
    // portal's files are never served, fetched, or re-stored —
    // the ban purge deletes the content cache, and this gate is
    // what stops the HTTP cache / a recreated cache from handing
    // the photos back offline. Uploads also never land in the
    // shared cache, which no purge could reach. The referrer
    // names the requesting portal.
    let referrerSlug = null;
    let referrerRegistry = null;
    try {
      referrerSlug = request.referrer
        ? parsePortalSlug(new URL(request.referrer).pathname)
        : null;
      if (referrerSlug) referrerRegistry = await getRegistry(referrerSlug);
    } catch {
      referrerRegistry = null;
    }
    const registryEnded = (entry) =>
      !!entry &&
      (isEndedState(entry.state) || isPurgeExpired(entry.purgeAfter, todayKey()));
    if (registryEnded(referrerRegistry)) {
      return new Response("This trip has ended", { status: 403 });
    }

    // Removed from this device (pwa R11): the member still views
    // the trip online, so files load from the network — but
    // nothing is served from or written to any cache for a portal
    // they removed.
    if (referrerSlug && (await getOptOut(referrerSlug))) {
      return fetch(request);
    }

    if (referrerRegistry?.portalId != null) {
      const cache = await caches.open(contentCacheName(referrerRegistry.portalId));
      const hit = await cache.match(request.url);
      if (hit) return hit;
    } else {
      // No referrer portal (direct fetch): serve only from portals
      // whose registry is still active — never from a banned or
      // purge-expired portal's cache.
      const entries = await listRegistry();
      const activeIds = new Set();
      for (const e of entries) {
        if (e.entry.portalId == null || registryEnded(e.entry)) continue;
        // Opted-out portals (pwa R11) never serve files either.
        if (await getOptOut(e.slug)) continue;
        activeIds.add(e.entry.portalId);
      }
      const keys = await caches.keys();
      for (const key of keys) {
        const match = /^mct-portal-(\\d+)-content$/.exec(key);
        if (!match || !activeIds.has(Number(match[1]))) continue;
        const cache = await caches.open(key);
        const hit = await cache.match(request.url);
        if (hit) return hit;
      }
    }

    const res = await fetch(request);
    if (res.status !== 200) return res;
    if (referrerRegistry?.portalId != null) {
      const target = await caches.open(contentCacheName(referrerRegistry.portalId));
      // Best-effort (pwa R6): a quota failure must never break the
      // live file load — the network response is returned either way.
      // Per-portal total cap (pwa R5) with no per-file skip: this
      // is the "open once online to save" path for over-cap
      // documents, so a big file the member actually opened still
      // saves — it just trims this portal's oldest photos to fit
      // under the total instead of growing the cache unbounded.
      await putWithCaps(target, request.url, res.clone(), {
        cap: DEFAULT_CAPS.perPortal,
        classify: classifyPortalCacheEntry,
        evict: () => evictOldestEnded(referrerRegistry.portalId),
      });
    }
    return res;
  }

  sw.addEventListener("install", (event) => {
    event.waitUntil(
      (async () => {
        const shared = await caches.open(SHARED_CACHE);
        for (const page of ["/portal/ended", "/portal/offline"]) {
          try {
            await shared.add(page);
          } catch {
            // Best-effort: pages may not exist yet on first deploy.
          }
        }
        await sw.skipWaiting();
      })()
    );
  });

  sw.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        await sw.clients.claim();
        // Orphan sweep: drop content caches with no registry entry or
        // a passed purgeAfter. Only ever touch mct-portal-* caches.
        const today = new Date().toISOString().slice(0, 10);
        const entries = await listRegistry();
        const byPortalId = new Map();
        for (const e of entries) {
          if (e.entry.portalId != null) byPortalId.set(e.entry.portalId, e);
        }
        const keys = await caches.keys();
        for (const key of keys) {
          const match = /^mct-portal-(\\d+)-content$/.exec(key);
          if (!match) continue;
          const portalId = Number(match[1]);
          const known = byPortalId.get(portalId);
          const expired =
            !!known?.entry.purgeAfter && String(known.entry.purgeAfter) < today;
          if (!known || expired) {
            await caches.delete(key);
            if (known) await deleteRegistry(known.slug);
          }
        }
        // Legacy uploads in shared (pre-slice-E handleUpload) are
        // unreachable by per-portal purges; clear them on update.
        await sweepSharedUploads();
      })()
    );
  });

  sw.addEventListener("fetch", (event) => {
    const { request } = event;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (request.mode === "navigate" && isPortalPageUrl(url.href)) {
      const slug = parsePortalSlug(pathname);
      if (slug) event.respondWith(handleNavigation(request, slug, event));
      return;
    }
    if (
      pathname.indexOf("/_next/static/") === 0 ||
      pathname.indexOf("/icons/portal/") === 0 ||
      pathname.indexOf("/images/") === 0
    ) {
      event.respondWith(handleSharedAsset(request));
      return;
    }
    if (pathname.indexOf("/api/uploads/") === 0) {
      event.respondWith(handleUpload(request));
      return;
    }
    // Everything else: passthrough.
  });

  sw.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data.type !== "string") return;
    const slug = typeof data.slug === "string" ? data.slug : null;

    if (data.type === "mct-precache" && slug) {
      event.waitUntil(
        (async () => {
          // Removed from this device (pwa R11): never refill, and
          // never report a failure for a portal the member removed.
          if (await getOptOut(slug)) return;
          await fillFromWall(slug);
        })()
      );
      return;
    }

    if (data.type === "mct-remove-portal" && slug) {
      event.waitUntil(
        (async () => {
          const registry = await getRegistry(slug);
          await purgePortalCaches(registry?.portalId ?? null);
          await deleteRegistry(slug);
          // Sticky removal (pwa R11): record the member's choice
          // so no later visit, sign-in, or worker update silently
          // re-caches this portal. Idempotent — the page re-sends
          // this to sync a tombstone recorded while no worker was
          // controlling.
          await setOptOut(slug, registry?.portalId ?? null);
          await notifyClients({
            type: "mct-status-reply",
            slug,
            ready: false,
            updatedAt: null,
            revision: null,
            itineraries: [],
            state: null,
            optedOut: true,
            saveFailed: null,
          });
        })()
      );
      return;
    }

    if (data.type === "mct-enable-offline" && slug) {
      event.waitUntil(
        (async () => {
          // Explicit member re-enable (pwa R11): the ONLY path
          // that clears the tombstone. Refill immediately, like
          // mct-precache; a failed refill now reports the failure
          // state (pwa R8) and the next online visit retries.
          await clearOptOut(slug);
          await fillFromWall(slug);
        })()
      );
      return;
    }

    if (data.type === "mct-status" && slug) {
      event.waitUntil(
        (async () => {
          const registry = await getRegistry(slug);
          // Purge date passed: self-delete and report ended
          // instead of ready (bugfix slice E).
          if (registry && isPurgeExpired(registry.purgeAfter, todayKey())) {
            await purgePortalCaches(registry.portalId ?? null);
            await setRegistry(slug, {
              ...registry,
              state: "ended",
              revision: null,
              itineraries: [],
              updatedAt: new Date().toISOString(),
            });
            event.source?.postMessage({
              type: "mct-status-reply",
              slug,
              ready: false,
              updatedAt: registry.updatedAt ?? null,
              revision: null,
              itineraries: [],
              state: "ended",
              optedOut: false,
              saveFailed: null,
            });
            return;
          }
          // Removed from this device (pwa R11): report not-ready
          // and opted out, and never run the beacon recovery below
          // — a removed portal must not report ready or beacon.
          if (await getOptOut(slug)) {
            event.source?.postMessage({
              type: "mct-status-reply",
              slug,
              ready: false,
              updatedAt: registry?.updatedAt ?? null,
              revision: null,
              itineraries: [],
              state: registry?.state ?? null,
              optedOut: true,
              saveFailed: null,
            });
            return;
          }
          let ready = false;
          if (registry?.portalId != null) {
            const cache = await caches.open(contentCacheName(registry.portalId));
            ready = !!(await cache.match(stripQueryKey("/portal/" + slug)));
            // Ready means every precached page is present, not just the
            // wall. Entries written before pages were stored fall back
            // to the wall-only check.
            if (ready && Array.isArray(registry.pages)) {
              for (const pageKey of registry.pages) {
                if (!(await cache.match(pageKey))) {
                  ready = false;
                  break;
                }
              }
            }
          }
          let updatedAt = registry?.updatedAt ?? null;
          if (ready && registry && !registry.ready) {
            // Beacon recovery: the cache is complete but the ready flag
            // (and its mct-cache-ready post) never landed. Set both now
            // so the page fires the offline-ready beacon.
            updatedAt = new Date().toISOString();
            // A verified copy clears any recorded save failure
            // (pwa R8): ready and failed never coexist.
            const recovered = { ...registry, ready: true, updatedAt };
            delete recovered.saveFailed;
            await setRegistry(slug, recovered);
            event.source?.postMessage({
              type: "mct-cache-ready",
              slug,
              updatedAt,
              itineraries: registry.itineraries ?? [],
            });
          }
          event.source?.postMessage({
            type: "mct-status-reply",
            slug,
            ready,
            updatedAt,
            revision: registry?.revision ?? null,
            itineraries: registry?.itineraries ?? [],
            state: registry?.state ?? null,
            optedOut: false,
            // A recorded save failure (pwa R8) rides the reply so
            // the card can show it after a reload; a verified
            // ready copy always reports no failure.
            saveFailed: ready ? null : registry?.saveFailed ?? null,
          });
        })()
      );
    }
  });
}

main();
`;

/**
 * Kill switch: serve this instead of PORTAL_SW_SOURCE to retire the
 * portal worker — clears every mct-portal-* cache, unregisters, and
 * reloads open clients onto the plain network site.
 */
export const PORTAL_SW_KILLSWITCH_SOURCE: string = `// MyCalTravels portal service worker KILL SWITCH.
const sw = self;
self.addEventListener("install", function (event) {
  event.waitUntil(sw.skipWaiting());
});
self.addEventListener("activate", function (event) {
  event.waitUntil((async function () {
    const keys = await caches.keys();
    await Promise.all(keys.filter(function (k) { return /^mct-portal-/.test(k); }).map(function (k) { return caches.delete(k); }));
    await self.registration.unregister();
    const clients = await sw.clients.matchAll({ includeUncontrolled: true });
    for (const client of clients) { if (client.navigate) client.navigate(client.url); }
  })());
});
`;
