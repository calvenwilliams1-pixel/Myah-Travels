import { describe, it, expect } from "vitest";
import {
  stripQueryKey,
  parsePortalSlug,
  isPortalPageUrl,
  withinCaps,
  stateAction,
  parseItineraryId,
  mergeItineraryRevisions,
  isPurgeExpired,
  isEndedState,
  optOutKey,
  isOptOutEntry,
  isQuotaError,
  isPrecacheFailureReason,
  dominantPrecacheFailure,
  PRECACHE_TIMEOUT_MS,
  putWithQuotaRetry,
  DEFAULT_PORTAL_CAPS,
  SHARED_CACHE_CAP,
  cacheKeyPathname,
  classifyPortalCacheEntry,
  classifySharedCacheEntry,
  planCacheTrim,
  responseByteSize,
  listCacheEntries,
  putWithCaps,
  extractMeta,
  extractAssetUrls,
  extractPrecacheJson,
  PORTAL_SW_SOURCE,
  PORTAL_SW_KILLSWITCH_SOURCE,
} from "./index";

describe("stripQueryKey", () => {
  it("strips query string", () => {
    expect(stripQueryKey("https://example.com/portal/trip?source=pwa")).toBe(
      "https://example.com/portal/trip"
    );
  });

  it("strips hash", () => {
    expect(stripQueryKey("https://example.com/portal/trip#day-3")).toBe(
      "https://example.com/portal/trip"
    );
  });

  it("strips query and hash together", () => {
    expect(stripQueryKey("https://example.com/portal/trip?a=1#top")).toBe(
      "https://example.com/portal/trip"
    );
  });

  it("leaves a clean URL alone", () => {
    expect(stripQueryKey("https://example.com/portal/trip/itinerary/7")).toBe(
      "https://example.com/portal/trip/itinerary/7"
    );
  });

  it("resolves relative URLs against the current origin", () => {
    // jsdom's location is non-configurable, so assert against its own
    // origin rather than a stub. The point: never the mct.invalid
    // placeholder, which precached pages under unreachable keys.
    const key = stripQueryKey("/portal/trip/itinerary/7?source=pwa#day-2");
    expect(key).toBe(window.location.origin + "/portal/trip/itinerary/7");
    expect(key).not.toContain("mct.invalid");
    expect(stripQueryKey("/portal/trip")).toBe(window.location.origin + "/portal/trip");
  });
});

describe("parsePortalSlug", () => {
  it("parses the wall path", () => {
    expect(parsePortalSlug("/portal/japan-2026")).toBe("japan-2026");
  });

  it("parses an itinerary path", () => {
    expect(parsePortalSlug("/portal/japan-2026/itinerary/12")).toBe("japan-2026");
  });

  it("rejects reserved segments", () => {
    expect(parsePortalSlug("/portal/access/abc")).toBeNull();
    expect(parsePortalSlug("/portal/consume")).toBeNull();
    expect(parsePortalSlug("/portal/logout")).toBeNull();
    expect(parsePortalSlug("/portal/sw.js")).toBeNull();
    expect(parsePortalSlug("/portal/ended")).toBeNull();
    expect(parsePortalSlug("/portal/offline")).toBeNull();
  });

  it("rejects non-portal paths", () => {
    expect(parsePortalSlug("/m/portals")).toBeNull();
    expect(parsePortalSlug("/")).toBeNull();
    expect(parsePortalSlug("/portal")).toBeNull();
  });
});

describe("isPortalPageUrl", () => {
  it("matches wall and itinerary URLs", () => {
    expect(isPortalPageUrl("https://example.com/portal/trip")).toBe(true);
    expect(isPortalPageUrl("https://example.com/portal/trip/itinerary/3")).toBe(true);
    expect(isPortalPageUrl("/portal/trip?source=pwa")).toBe(true);
  });

  it("rejects reserved and deeper paths", () => {
    expect(isPortalPageUrl("https://example.com/portal/access/x")).toBe(false);
    expect(isPortalPageUrl("https://example.com/portal/trip/manifest.webmanifest")).toBe(false);
    expect(isPortalPageUrl("https://example.com/m")).toBe(false);
  });
});

describe("withinCaps", () => {
  const caps = { perFile: 5242880, perPortal: 26214400 };

  it("allows a file exactly at the per-file cap", () => {
    expect(withinCaps(5242880, caps, 0)).toBe(true);
  });

  it("rejects a file over the per-file cap", () => {
    expect(withinCaps(5242881, caps, 0)).toBe(false);
  });

  it("allows filling exactly to the per-portal cap", () => {
    expect(withinCaps(1000, caps, 26214400 - 1000)).toBe(true);
  });

  it("rejects a file that would exceed the per-portal cap", () => {
    expect(withinCaps(1001, caps, 26214400 - 1000)).toBe(false);
  });

  it("allows unknown sizes (checked again after fetch)", () => {
    expect(withinCaps(null, caps, 0)).toBe(true);
    expect(withinCaps(undefined, caps, 0)).toBe(true);
  });
});

describe("stateAction", () => {
  it("ok + pwa=1 updates the cache", () => {
    expect(stateAction("ok", "1")).toBe("update");
  });

  it("ok without pwa meta passes through (promo portal)", () => {
    expect(stateAction("ok", null)).toBe("passthrough");
    expect(stateAction("ok", "0")).toBe("passthrough");
  });

  it("ok with no pwa argument updates (legacy one-arg call)", () => {
    expect(stateAction("ok")).toBe("update");
  });

  it("expired and paused keep the cache with a ribbon", () => {
    expect(stateAction("expired", "1")).toBe("keep-ribbon");
    expect(stateAction("paused", "1")).toBe("keep-ribbon");
  });

  it("banned purges", () => {
    expect(stateAction("banned", "1")).toBe("purge");
  });

  it("removed purges (admin removal revokes the offline copy, pwa R2)", () => {
    expect(stateAction("removed", "1")).toBe("purge");
    expect(stateAction("removed", "0")).toBe("purge");
  });

  it("missing or unknown state passes through", () => {
    expect(stateAction(null, "1")).toBe("passthrough");
    expect(stateAction(undefined, "1")).toBe("passthrough");
    expect(stateAction("weird", "1")).toBe("passthrough");
  });
});

describe("parseItineraryId", () => {
  it("reads the id from itinerary URLs and paths", () => {
    expect(parseItineraryId("https://example.com/portal/trip/itinerary/12")).toBe(12);
    expect(parseItineraryId("/portal/trip/itinerary/3")).toBe(3);
    expect(parseItineraryId("/portal/trip/itinerary/3?source=pwa")).toBe(3);
  });

  it("returns null for wall and non-portal URLs", () => {
    expect(parseItineraryId("https://example.com/portal/trip")).toBeNull();
    expect(parseItineraryId("/portal/trip")).toBeNull();
    expect(parseItineraryId("/m/portals")).toBeNull();
  });
});

describe("mergeItineraryRevisions", () => {
  it("dedupes repeated precache entries by id", () => {
    expect(
      mergeItineraryRevisions(null, [
        { id: 9, revision: 129 },
        { id: 9, revision: 129 },
        { id: 9, revision: 129 },
      ])
    ).toEqual([{ id: 9, revision: 129 }]);
  });

  it("incoming revision wins; null never erases a known revision", () => {
    expect(
      mergeItineraryRevisions(
        [{ id: 9, revision: 100 }],
        [{ id: 9, revision: 129 }, { id: 10, revision: null }]
      )
    ).toEqual([
      { id: 9, revision: 129 },
      { id: 10, revision: null },
    ]);
    expect(
      mergeItineraryRevisions([{ id: 9, revision: 129 }], [{ id: 9, revision: null }])
    ).toEqual([{ id: 9, revision: 129 }]);
  });

  it("drops malformed entries", () => {
    expect(
      mergeItineraryRevisions(
        [{ id: 0, revision: 1 }, { id: -2, revision: 1 }],
        [{ id: 5, revision: -1 }]
      )
    ).toEqual([{ id: 5, revision: null }]);
    expect(mergeItineraryRevisions(undefined, undefined)).toEqual([]);
  });
});

describe("isPurgeExpired / isEndedState", () => {
  it("expires strictly before today; today itself is kept", () => {
    expect(isPurgeExpired("2026-12-01", "2026-12-02")).toBe(true);
    expect(isPurgeExpired("2026-12-02", "2026-12-02")).toBe(false);
    expect(isPurgeExpired("2027-03-01", "2026-12-02")).toBe(false);
  });

  it("null/empty purge dates never expire", () => {
    expect(isPurgeExpired(null, "2026-12-02")).toBe(false);
    expect(isPurgeExpired(undefined, "2026-12-02")).toBe(false);
    expect(isPurgeExpired("", "2026-12-02")).toBe(false);
  });

  it("banned and ended end offline access; expired/paused do not", () => {
    expect(isEndedState("banned")).toBe(true);
    expect(isEndedState("ended")).toBe(true);
    expect(isEndedState("expired")).toBe(false);
    expect(isEndedState("paused")).toBe(false);
    expect(isEndedState("ok")).toBe(false);
    expect(isEndedState(null)).toBe(false);
  });

  it("removed ends offline access like banned (pwa R2)", () => {
    expect(isEndedState("removed")).toBe(true);
  });
});

describe("opt-out tombstone (pwa R11)", () => {
  it("keys the tombstone per portal, outside the registry keys", () => {
    expect(optOutKey("japan-2026")).toBe("/__optout__/japan-2026");
    // listRegistry only matches /__registry__/<slug>, so a tombstone
    // can never be mistaken for (or clobbered as) a registry entry.
    expect(optOutKey("japan-2026")).not.toContain("__registry__");
    expect(optOutKey("a-trip")).not.toBe(optOutKey("b-trip"));
  });

  it("accepts only a well-formed optedOut record", () => {
    expect(isOptOutEntry({ optedOut: true, portalId: 7, optedOutAt: "2026-12-02T00:00:00Z" })).toBe(true);
    expect(isOptOutEntry({ optedOut: false })).toBe(false);
    expect(isOptOutEntry({})).toBe(false);
    expect(isOptOutEntry({ optedOut: "true" })).toBe(false);
    expect(isOptOutEntry(null)).toBe(false);
    expect(isOptOutEntry(undefined)).toBe(false);
    expect(isOptOutEntry("optedOut")).toBe(false);
  });

  it("an opt-out is not an ended state (member keeps online access)", () => {
    // The tombstone is device-local bookkeeping, never a server
    // state: it must not route the member to /portal/ended.
    expect(isEndedState("opted-out")).toBe(false);
    expect(stateAction("opted-out", "1")).toBe("passthrough");
  });
});

describe("putWithQuotaRetry / isQuotaError (pwa R6)", () => {
  function quotaError() {
    const err = new Error("quota exceeded");
    err.name = "QuotaExceededError";
    return err;
  }

  // Mock Cache whose put consumes the body (like the real Cache
  // API) and can be told to fail with quota errors.
  function mockCache(opts: { failTimes?: number; alwaysFail?: boolean; failWith?: Error } = {}) {
    const store = new Map<string, string>();
    let puts = 0;
    return {
      store,
      get puts() {
        return puts;
      },
      async put(key: string, response: Response) {
        puts++;
        const body = await response.text(); // consume, like Cache.put
        if (opts.failWith) throw opts.failWith;
        if (opts.alwaysFail || puts <= (opts.failTimes ?? 0)) throw quotaError();
        store.set(key, body);
      },
      async match(key: string) {
        return store.has(key) ? new Response(store.get(key)) : undefined;
      },
    };
  }

  it("stores the full body on first success without evicting", async () => {
    const cache = mockCache();
    let evictions = 0;
    const ok = await putWithQuotaRetry(cache, "/doc.pdf", new Response("FULL-BODY"), async () => {
      evictions++;
      return true;
    });
    expect(ok).toBe(true);
    expect(evictions).toBe(0);
    expect(await (await cache.match("/doc.pdf"))!.text()).toBe("FULL-BODY");
  });

  it("quota retry stores the FULL original body, never a consumed/empty one", async () => {
    const cache = mockCache({ failTimes: 1 }); // first put consumes + quota
    const ok = await putWithQuotaRetry(
      cache,
      "/doc.pdf",
      new Response("FULL-DOCUMENT-BODY-12345"),
      async () => true // eviction freed space
    );
    expect(ok).toBe(true);
    expect(cache.puts).toBe(2);
    expect(await (await cache.match("/doc.pdf"))!.text()).toBe("FULL-DOCUMENT-BODY-12345");
  });

  it("permanent quota failure skips the entry without throwing", async () => {
    const cache = mockCache({ alwaysFail: true });
    const ok = await putWithQuotaRetry(cache, "/doc.pdf", new Response("X"), async () => true);
    expect(ok).toBe(false);
    expect(await cache.match("/doc.pdf")).toBeUndefined();
  });

  it("no eviction available means no retry", async () => {
    const cache = mockCache({ failTimes: 1 });
    const ok = await putWithQuotaRetry(cache, "/doc.pdf", new Response("X"), async () => false);
    expect(ok).toBe(false);
    expect(cache.puts).toBe(1);
  });

  it("non-quota errors return false without evicting", async () => {
    const cache = mockCache({ failWith: new Error("boom") });
    let evictions = 0;
    const ok = await putWithQuotaRetry(cache, "/doc.pdf", new Response("X"), async () => {
      evictions++;
      return true;
    });
    expect(ok).toBe(false);
    expect(evictions).toBe(0);
  });

  it("an eviction failure returns false without throwing", async () => {
    const cache = mockCache({ failTimes: 1 });
    const ok = await putWithQuotaRetry(cache, "/doc.pdf", new Response("X"), async () => {
      throw new Error("eviction broke");
    });
    expect(ok).toBe(false);
  });

  it("a failed put keeps the previous good copy under the same key", async () => {
    // Snapshot semantics: quota failure on the new HTML must leave
    // the old snapshot in place (a failed put replaces nothing).
    const cache = mockCache({ alwaysFail: true });
    cache.store.set("/portal/trip", "<html>OLD GOOD</html>");
    const ok = await putWithQuotaRetry(
      cache,
      "/portal/trip",
      new Response("<html>NEW</html>"),
      async () => false
    );
    expect(ok).toBe(false);
    expect(await (await cache.match("/portal/trip"))!.text()).toBe("<html>OLD GOOD</html>");
  });

  it("isQuotaError matches only QuotaExceededError", () => {
    expect(isQuotaError(quotaError())).toBe(true);
    expect(isQuotaError({ name: "QuotaExceededError" })).toBe(true);
    expect(isQuotaError(new Error("nope"))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
    expect(isQuotaError(undefined)).toBe(false);
    expect(isQuotaError("QuotaExceededError")).toBe(false);
  });
});

describe("cache caps (pwa R5)", () => {
  const ORIGIN = "https://example.test";
  const wallKey = `${ORIGIN}/portal/trip`;
  const itinKey = `${ORIGIN}/portal/trip/itinerary/3`;
  const photoKey = (n: number) => `${ORIGIN}/api/uploads/itinerary-photos/p${n}-1100.webp`;
  const docKey = (n: number) => `${ORIGIN}/api/uploads/docs/d${n}.pdf`;
  const assetKey = (n: number) => `${ORIGIN}/_next/static/chunks/c${n}.js`;

  // Mock Cache with the full CapCache surface: insertion-ordered
  // keys (like cache.keys()), body-consuming put (like Cache.put).
  function capCache() {
    const store = new Map<string, string>();
    return {
      store,
      async put(key: string, response: Response) {
        store.set(key, await response.text());
      },
      async match(key: string) {
        return store.has(key) ? new Response(store.get(key)) : undefined;
      },
      async keys() {
        return Array.from(store.keys()).map((url) => ({ url }));
      },
      async delete(key: string) {
        return store.delete(key);
      },
      totalBytes() {
        let n = 0;
        for (const v of store.values()) n += v.length;
        return n;
      },
    };
  }

  const noEvict = async () => false;
  const body = (ch: string, n: number) => new Response(ch.repeat(n));

  it("declared caps are the precache JSON values (5 MiB / 25 MiB)", () => {
    expect(DEFAULT_PORTAL_CAPS).toEqual({ perFile: 5242880, perPortal: 26214400 });
    expect(SHARED_CACHE_CAP).toBe(26214400);
  });

  it("classifies core pages, photos, uploads, assets, protected fallbacks", () => {
    expect(classifyPortalCacheEntry(wallKey)).toBe("core");
    expect(classifyPortalCacheEntry(itinKey)).toBe("core");
    expect(classifyPortalCacheEntry("/portal/trip")).toBe("core");
    expect(classifyPortalCacheEntry(photoKey(1))).toBe("photo");
    expect(classifyPortalCacheEntry(docKey(1))).toBe("upload");
    expect(classifyPortalCacheEntry(`${ORIGIN}/api/uploads/hero.webp`)).toBe("upload");
    expect(classifyPortalCacheEntry(assetKey(1))).toBe("asset");
    expect(classifyPortalCacheEntry(`${ORIGIN}/images/welcome-banner.jpg`)).toBe("asset");
    expect(classifySharedCacheEntry(`${ORIGIN}/portal/ended`)).toBe("protected");
    expect(classifySharedCacheEntry(`${ORIGIN}/portal/offline`)).toBe("protected");
    expect(classifySharedCacheEntry(assetKey(1))).toBe("asset");
    expect(cacheKeyPathname(`${ORIGIN}/portal/trip?x=1`)).toBe("/portal/trip");
    expect(cacheKeyPathname("/portal/trip#top")).toBe("/portal/trip");
  });

  it("planCacheTrim: under-cap writes trim nothing", () => {
    const entries = [
      { key: wallKey, size: 100, kind: "core" as const },
      { key: photoKey(1), size: 200, kind: "photo" as const },
    ];
    expect(planCacheTrim(entries, photoKey(2), 300, 1000)).toEqual({ trim: [], fits: true });
    // Exactly at the cap still fits.
    expect(planCacheTrim(entries, photoKey(2), 700, 1000)).toEqual({ trim: [], fits: true });
  });

  it("planCacheTrim: trims oldest photos first, never core pages", () => {
    const entries = [
      { key: photoKey(1), size: 400, kind: "photo" as const },
      { key: wallKey, size: 100, kind: "core" as const },
      { key: photoKey(2), size: 400, kind: "photo" as const },
      { key: itinKey, size: 100, kind: "core" as const },
    ];
    // 1000 stored + 300 incoming vs 1000 cap: oldest photo (400) goes.
    const plan = planCacheTrim(entries, photoKey(3), 300, 1000);
    expect(plan).toEqual({ trim: [photoKey(1)], fits: true });
    expect(plan.trim).not.toContain(wallKey);
    expect(plan.trim).not.toContain(itinKey);
  });

  it("planCacheTrim: photos before other uploads before assets", () => {
    const entries = [
      { key: assetKey(1), size: 300, kind: "asset" as const },
      { key: docKey(1), size: 300, kind: "upload" as const },
      { key: photoKey(1), size: 300, kind: "photo" as const },
    ];
    // 900 + 500 vs 1000: photo goes first, then the document.
    expect(planCacheTrim(entries, photoKey(2), 500, 1000)).toEqual({
      trim: [photoKey(1), docKey(1)],
      fits: true,
    });
  });

  it("planCacheTrim: cannot fit when only core remains", () => {
    const entries = [
      { key: wallKey, size: 600, kind: "core" as const },
      { key: itinKey, size: 400, kind: "core" as const },
    ];
    const plan = planCacheTrim(entries, photoKey(1), 100, 1000);
    expect(plan.fits).toBe(false);
    expect(plan.trim).toEqual([]);
  });

  it("planCacheTrim: replacing a key frees its old size", () => {
    const entries = [
      { key: photoKey(1), size: 800, kind: "photo" as const },
      { key: wallKey, size: 100, kind: "core" as const },
    ];
    // Replacing the 800-byte photo with 900 bytes: 900+100 = cap.
    expect(planCacheTrim(entries, photoKey(1), 900, 1000)).toEqual({ trim: [], fits: true });
    // The incoming key itself is never in the trim list.
    const plan = planCacheTrim(entries, photoKey(1), 950, 1000);
    expect(plan.trim).not.toContain(photoKey(1));
    expect(plan.fits).toBe(false); // only core left to trim, and it never trims
  });

  it("responseByteSize measures the stored body, clone-safe", async () => {
    const res = new Response("hello world");
    expect(await responseByteSize(res)).toBe(11);
    // Original undisturbed: still readable after measuring.
    expect(await res.text()).toBe("hello world");
  });

  it("putWithCaps: photo writes beyond the cap trim oldest photos, pages stay", async () => {
    const cache = capCache();
    const opts = {
      cap: 1000,
      perFileCap: 5000,
      classify: classifyPortalCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(cache, wallKey, body("W", 100), { ...opts, core: true });
    await putWithCaps(cache, itinKey, body("I", 100), { ...opts, core: true });
    // Four 300-byte photos against a 1000 cap with 200 of pages:
    // only two fit at a time; each new photo sheds the oldest.
    for (let i = 1; i <= 4; i++) {
      const ok = await putWithCaps(cache, photoKey(i), body("P", 300), opts);
      expect(ok).toBe(true);
      expect(cache.totalBytes()).toBeLessThanOrEqual(1000);
    }
    expect(cache.store.has(wallKey)).toBe(true);
    expect(cache.store.has(itinKey)).toBe(true);
    expect(cache.store.has(photoKey(1))).toBe(false);
    expect(cache.store.has(photoKey(2))).toBe(false);
    expect(cache.store.has(photoKey(3))).toBe(true);
    expect(cache.store.has(photoKey(4))).toBe(true);
  });

  it("putWithCaps: per-portal isolation — trimming A never touches B", async () => {
    const a = capCache();
    const b = capCache();
    const opts = {
      cap: 500,
      perFileCap: 5000,
      classify: classifyPortalCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(b, photoKey(9), body("B", 400), opts);
    await putWithCaps(a, photoKey(1), body("P", 400), opts);
    await putWithCaps(a, photoKey(2), body("P", 400), opts); // trims A's p1
    expect(a.store.has(photoKey(1))).toBe(false);
    expect(a.store.has(photoKey(2))).toBe(true);
    expect(b.store.has(photoKey(9))).toBe(true);
    expect(b.totalBytes()).toBe(400);
  });

  it("putWithCaps: under-cap writes are untouched (no deletes)", async () => {
    const cache = capCache();
    let deletes = 0;
    const origDelete = cache.delete.bind(cache);
    cache.delete = async (key: string) => {
      deletes++;
      return origDelete(key);
    };
    const opts = {
      cap: 10000,
      perFileCap: 5000,
      classify: classifyPortalCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(cache, wallKey, body("W", 100), { ...opts, core: true });
    await putWithCaps(cache, photoKey(1), body("P", 200), opts);
    await putWithCaps(cache, docKey(1), body("D", 300), opts);
    expect(deletes).toBe(0);
    expect(cache.totalBytes()).toBe(600);
  });

  it("putWithCaps: per-file cap skips the write without trimming", async () => {
    const cache = capCache();
    const opts = {
      cap: 100000,
      perFileCap: 100,
      classify: classifyPortalCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(cache, photoKey(1), body("P", 50), opts);
    const ok = await putWithCaps(cache, photoKey(2), body("P", 101), opts);
    expect(ok).toBe(false);
    expect(cache.store.has(photoKey(2))).toBe(false);
    expect(cache.store.has(photoKey(1))).toBe(true);
  });

  it("putWithCaps: core HTML trims photos to fit and always lands", async () => {
    const cache = capCache();
    const opts = {
      cap: 1000,
      perFileCap: 5000,
      classify: classifyPortalCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(cache, photoKey(1), body("P", 600), opts);
    await putWithCaps(cache, photoKey(2), body("P", 300), opts);
    // 900 stored; 200-byte wall page needs 100 freed: oldest photo goes.
    const ok = await putWithCaps(cache, wallKey, body("W", 200), { ...opts, core: true });
    expect(ok).toBe(true);
    expect(cache.store.has(wallKey)).toBe(true);
    expect(cache.store.has(photoKey(1))).toBe(false);
    expect(cache.store.has(photoKey(2))).toBe(true);
    expect(cache.totalBytes()).toBeLessThanOrEqual(1000);
  });

  it("putWithCaps: non-core write that cannot fit is skipped, pages kept", async () => {
    const cache = capCache();
    const opts = {
      cap: 1000,
      perFileCap: 5000,
      classify: classifyPortalCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(cache, wallKey, body("W", 600), { ...opts, core: true });
    await putWithCaps(cache, itinKey, body("I", 400), { ...opts, core: true });
    // Cache is all core: a photo cannot fit without evicting a page.
    const ok = await putWithCaps(cache, photoKey(1), body("P", 10), opts);
    expect(ok).toBe(false);
    expect(cache.store.has(photoKey(1))).toBe(false);
    expect(cache.store.has(wallKey)).toBe(true);
    expect(cache.store.has(itinKey)).toBe(true);
  });

  it("putWithCaps: shared cap evicts oldest assets, protects fallback pages", async () => {
    const shared = capCache();
    const opts = {
      cap: 1000,
      classify: classifySharedCacheEntry,
      evict: noEvict,
    };
    await putWithCaps(shared, `${ORIGIN}/portal/ended`, body("E", 100), opts);
    await putWithCaps(shared, `${ORIGIN}/portal/offline`, body("O", 100), opts);
    for (let i = 1; i <= 4; i++) {
      await putWithCaps(shared, assetKey(i), body("C", 300), opts);
      expect(shared.totalBytes()).toBeLessThanOrEqual(1000);
    }
    expect(shared.store.has(`${ORIGIN}/portal/ended`)).toBe(true);
    expect(shared.store.has(`${ORIGIN}/portal/offline`)).toBe(true);
    expect(shared.store.has(assetKey(1))).toBe(false);
    expect(shared.store.has(assetKey(2))).toBe(false);
    expect(shared.store.has(assetKey(3))).toBe(true);
    expect(shared.store.has(assetKey(4))).toBe(true);
  });

  it("listCacheEntries reports sizes and kinds in keys order", async () => {
    const cache = capCache();
    cache.store.set(photoKey(1), "PPP");
    cache.store.set(wallKey, "WWWWW");
    const entries = await listCacheEntries(cache, classifyPortalCacheEntry);
    expect(entries).toEqual([
      { key: photoKey(1), size: 3, kind: "photo" },
      { key: wallKey, size: 5, kind: "core" },
    ]);
  });
});

describe("extractMeta", () => {
  const html = [
    "<html><head>",
    '<meta name="mct-portal-state" content="ok">',
    '<meta content="1" name="mct-portal-pwa">',
    "<meta name='mct-portal-id' content='42'>",
    "</head><body></body></html>",
  ].join("\n");

  it("reads name-first metas", () => {
    expect(extractMeta(html, "mct-portal-state")).toBe("ok");
  });

  it("reads content-first metas", () => {
    expect(extractMeta(html, "mct-portal-pwa")).toBe("1");
  });

  it("reads single-quoted metas", () => {
    expect(extractMeta(html, "mct-portal-id")).toBe("42");
  });

  it("returns null when absent", () => {
    expect(extractMeta(html, "mct-portal-slug")).toBeNull();
    expect(extractMeta("<p>no head</p>", "mct-portal-state")).toBeNull();
  });
});

describe("extractAssetUrls", () => {
  const html = [
    '<link rel="stylesheet" href="/_next/static/css/app.css">',
    '<script src="/_next/static/chunks/main.js"></script>',
    '<img src="/api/uploads/itinerary-photos/abc-1100.webp">',
    '<img src="/images/welcome-banner.jpg">',
    '<link rel="icon" href="/icons/portal/japan-192.png">',
    '<img src="https://cdn.example.com/external.png">',
    '<a href="https://example.com/elsewhere">x</a>',
    '<img src="/api/uploads/itinerary-photos/abc-1100.webp">',
    '<img srcset="/api/uploads/itinerary-photos/def-1100.webp 1100w, /api/uploads/itinerary-photos/def.webp 1600w">',
  ].join("\n");

  it("finds same-origin asset prefixes", () => {
    const urls = extractAssetUrls(html);
    expect(urls).toContain("/_next/static/css/app.css");
    expect(urls).toContain("/_next/static/chunks/main.js");
    expect(urls).toContain("/api/uploads/itinerary-photos/abc-1100.webp");
    expect(urls).toContain("/images/welcome-banner.jpg");
    expect(urls).toContain("/icons/portal/japan-192.png");
    expect(urls).toContain("/api/uploads/itinerary-photos/def-1100.webp");
    expect(urls).toContain("/api/uploads/itinerary-photos/def.webp");
  });

  it("ignores external URLs", () => {
    const urls = extractAssetUrls(html);
    expect(urls.some((u) => u.includes("example.com"))).toBe(false);
  });

  it("dedupes repeats", () => {
    const urls = extractAssetUrls(html);
    expect(urls.filter((u) => u === "/api/uploads/itinerary-photos/abc-1100.webp")).toHaveLength(1);
  });
});

describe("extractPrecacheJson", () => {
  const precache = {
    v: 1,
    portalId: 7,
    slug: "japan-2026",
    purgeAfter: "2027-03-01",
    departureDate: "2026-12-20",
    pages: ["/portal/japan-2026"],
    documents: [{ url: "/api/uploads/docs/pass.pdf", size: 1234 }],
    photos: ["/api/uploads/itinerary-photos/a-1100.webp"],
    hero: "/api/uploads/hero.webp",
    itineraries: [{ id: 3, url: "/portal/japan-2026/itinerary/3", revision: 5, updatedAt: "2026-12-01T00:00:00Z" }],
    caps: { perFile: 5242880, perPortal: 26214400 },
  };

  it("parses the embedded manifest", () => {
    const html = `<script type="application/json" id="mct-portal-precache">${JSON.stringify(precache)}</script>`;
    expect(extractPrecacheJson(html)).toEqual(precache);
  });

  it("returns null when the script is absent", () => {
    expect(extractPrecacheJson("<html><body>hi</body></html>")).toBeNull();
  });

  it("returns null on malformed JSON", () => {
    const html = `<script type="application/json" id="mct-portal-precache">{not json</script>`;
    expect(extractPrecacheJson(html)).toBeNull();
  });
});

describe("SW sources", () => {
  it("main source carries helpers, main(), and cache names", () => {
    expect(PORTAL_SW_SOURCE).toContain("stripQueryKey");
    expect(PORTAL_SW_SOURCE).toContain("stateAction");
    expect(PORTAL_SW_SOURCE).toContain("main();");
    expect(PORTAL_SW_SOURCE).toContain("mct-portal-registry");
    expect(PORTAL_SW_SOURCE).toContain("mct-portal-shared");
    expect(PORTAL_SW_SOURCE).toContain("mct-portal-pwa");
  });

  it("kill switch unregisters and clears portal caches", () => {
    expect(PORTAL_SW_KILLSWITCH_SOURCE).toContain("unregister");
    expect(PORTAL_SW_KILLSWITCH_SOURCE).toContain("mct-portal-");
  });

  it("worker resolves relative URLs against its own origin, never mct.invalid", () => {
    expect(PORTAL_SW_SOURCE).toContain("self.location.origin");
    expect(PORTAL_SW_SOURCE).not.toContain("mct.invalid");
  });

  it("slice E gates ship in the worker string", () => {
    // B1: registry + messages carry itinerary revisions.
    expect(PORTAL_SW_SOURCE).toContain("mergeItineraryRevisions");
    expect(PORTAL_SW_SOURCE).toContain("parseItineraryId");
    // B2: upload gate + shared sweep; uploads never stored shared.
    expect(PORTAL_SW_SOURCE).toContain("isEndedState");
    expect(PORTAL_SW_SOURCE).toContain("sweepSharedUploads");
    expect(PORTAL_SW_SOURCE).toContain("purgePortalCaches");
    expect(PORTAL_SW_SOURCE).not.toContain("target = await caches.open(SHARED_CACHE)");
    // B3: purge date enforced outside activate too.
    expect(PORTAL_SW_SOURCE).toContain("isPurgeExpired");
    expect(PORTAL_SW_SOURCE).toContain('state: "ended"');
  });

  it("sticky-removal gates ship in the worker string (pwa R11)", () => {
    // Tombstone helpers + storage key.
    expect(PORTAL_SW_SOURCE).toContain("optOutKey");
    expect(PORTAL_SW_SOURCE).toContain("isOptOutEntry");
    expect(PORTAL_SW_SOURCE).toContain("/__optout__/");
    expect(PORTAL_SW_SOURCE).toContain("getOptOut");
    expect(PORTAL_SW_SOURCE).toContain("setOptOut");
    expect(PORTAL_SW_SOURCE).toContain("clearOptOut");
    // Remove writes the tombstone; only the explicit re-enable
    // message clears it.
    expect(PORTAL_SW_SOURCE).toContain("mct-remove-portal");
    expect(PORTAL_SW_SOURCE).toContain("mct-enable-offline");
    // Every refill path consults it: precache fill, navigation
    // update/keep-ribbon/offline serve, uploads, status (no
    // beacon recovery while opted out).
    expect(PORTAL_SW_SOURCE).toContain("if (await getOptOut(slug)) return;");
    expect(PORTAL_SW_SOURCE).toContain("if (optedOut) return networkResponse;");
    expect(PORTAL_SW_SOURCE).toContain("optedOut: true");
    expect(PORTAL_SW_SOURCE).toContain("optedOut: false");
    // Exactly one tombstone deletion exists — clearOptOut, reached
    // only from mct-enable-offline. The activate orphan sweep,
    // quota eviction, and registry writes never delete one, so the
    // opt-out survives worker updates.
    expect(PORTAL_SW_SOURCE.split("delete(optOutKey").length - 1).toBe(1);
    expect(PORTAL_SW_SOURCE).toContain("cache.delete(optOutKey(slug))");
  });

  it("cache caps ship in the worker string (pwa R5)", () => {
    // Trim helpers + classification, both copies present.
    expect(PORTAL_SW_SOURCE).toContain("function classifyPortalCacheEntry(key)");
    expect(PORTAL_SW_SOURCE).toContain("function classifySharedCacheEntry(key)");
    expect(PORTAL_SW_SOURCE).toContain("function planCacheTrim(entries, incomingKey, incomingSize, cap)");
    expect(PORTAL_SW_SOURCE).toContain("async function putWithCaps(cache, key, response, opts)");
    expect(PORTAL_SW_SOURCE).toContain("async function listCacheEntries(cache, classify)");
    expect(PORTAL_SW_SOURCE).toContain("async function responseByteSize(response)");
    // Declared cap values, no invented numbers.
    expect(PORTAL_SW_SOURCE).toContain("const DEFAULT_CAPS = { perFile: 5242880, perPortal: 26214400 };");
    expect(PORTAL_SW_SOURCE).toContain("const SHARED_CACHE_CAP = 26214400;");
    // Photos + hero capped like documents (per-file + per-portal).
    expect(PORTAL_SW_SOURCE).toContain("cap: caps.perPortal,");
    expect(PORTAL_SW_SOURCE).toContain("perFileCap: caps.perFile,");
    // Snapshot assets: per-file for uploads, per-portal total for all.
    expect(PORTAL_SW_SOURCE).toContain("perFileCap: isUpload ? perFileCap : null,");
    expect(PORTAL_SW_SOURCE).toContain("cap: perPortalCap,");
    // Page HTML is a core write: trims, then lands anyway.
    expect(PORTAL_SW_SOURCE).toContain("core: true,");
    // Shared assets bounded by the shared cap; runtime uploads by
    // the per-portal total (no per-file skip — open-once path).
    expect(PORTAL_SW_SOURCE).toContain("cap: SHARED_CACHE_CAP,");
    expect(PORTAL_SW_SOURCE).toContain("cap: DEFAULT_CAPS.perPortal,");
    // Trim order: photos, then uploads, then assets; core and
    // protected are absent from the trim order by construction.
    expect(PORTAL_SW_SOURCE).toContain('const order = ["photo", "upload", "asset"];');
    expect(PORTAL_SW_SOURCE).toContain('if (isPortalPageUrl(key)) return "core";');
    expect(PORTAL_SW_SOURCE).toContain('pathname === "/portal/ended" || pathname === "/portal/offline"');
    // Readiness still requires wall + itineraries actually landed.
    expect(PORTAL_SW_SOURCE).toContain("if (wallHit && itinerariesOk)");
  });

  it("precache verify matches pages by stripped key", () => {
    expect(PORTAL_SW_SOURCE).toContain("cache.match(stripQueryKey(itin.url))");
    expect(PORTAL_SW_SOURCE).toContain('cache.match(stripQueryKey("/portal/" + slug))');
  });

  it("quota recovery ships clone-before-put on every cache write (pwa R6)", () => {
    // The retry copy is cloned before the first put consumes the body.
    const cloneAt = PORTAL_SW_SOURCE.indexOf("const retryCopy = response.clone();");
    const firstPutAt = PORTAL_SW_SOURCE.indexOf("await cache.put(key, response);");
    expect(cloneAt).toBeGreaterThan(-1);
    expect(firstPutAt).toBeGreaterThan(cloneAt);
    expect(PORTAL_SW_SOURCE).toContain("await cache.put(key, retryCopy);");
    // The old post-put clone (of a disturbed body) is gone.
    expect(PORTAL_SW_SOURCE).not.toContain("cache.put(key, response.clone())");
    // Every cache write in the worker goes through the helper:
    // the only bare puts are the helper's own first put + retry,
    // so no write path can throw quota through a navigation/fetch.
    expect(PORTAL_SW_SOURCE.split(".put(").length - 1).toBe(2);
    // Snapshot HTML + assets, documents, photos, shared assets,
    // uploads, registry and tombstone writes all use it — since
    // pwa R5 the capped writes reach it through putWithCaps
    // (trim-then-put), documents and bookkeeping directly.
    expect(PORTAL_SW_SOURCE).toContain("putWithCaps(cache, stripQueryKey(url), htmlResponse(html)");
    expect(PORTAL_SW_SOURCE).toContain("putWithCaps(cache, asset, res,");
    expect(PORTAL_SW_SOURCE).toContain("putWithQuotaRetry(cache, doc.url, res,");
    expect(PORTAL_SW_SOURCE).toContain("putWithCaps(cache, photoUrl, res,");
    expect(PORTAL_SW_SOURCE).toContain("putWithCaps(shared, request.url, res.clone(),");
    expect(PORTAL_SW_SOURCE).toContain("putWithCaps(target, request.url, res.clone(),");
    // putWithCaps itself stores through the quota helper — the
    // caps layer composes with R6 recovery, never bypasses it.
    expect(PORTAL_SW_SOURCE).toContain("return putWithQuotaRetry(cache, key, response, opts.evict);");
    expect(PORTAL_SW_SOURCE).toContain("evictOldestEnded(entry?.portalId ?? null)");
    expect(PORTAL_SW_SOURCE).toContain("evictOldestEnded(portalId ?? null)");
    // Snapshot callers pass the portal id for eviction scoping.
    expect(PORTAL_SW_SOURCE).toContain("snapshotPage(cache, pageUrl, html, portalId)");
    expect(PORTAL_SW_SOURCE).toContain("snapshotPage(cache, url, html, portalId)");
    // Readiness stays honest: ready only when wall + itineraries
    // actually landed, so a quota-skipped page never claims ready
    // and a quota-skipped optional asset never blocks it.
    expect(PORTAL_SW_SOURCE).toContain("if (wallHit && itinerariesOk)");
  });
});

describe("SW sources (shipped string)", () => {
  it("main source parses as JS", () => {
    expect(() => new Function(PORTAL_SW_SOURCE)).not.toThrow();
  });

  it("kill switch source parses as JS", () => {
    expect(() => new Function(PORTAL_SW_KILLSWITCH_SOURCE)).not.toThrow();
  });

  it("kill switch defines sw before use", () => {
    expect(PORTAL_SW_KILLSWITCH_SOURCE).toContain("const sw = self");
    expect(PORTAL_SW_KILLSWITCH_SOURCE.indexOf("const sw = self")).toBeLessThan(
      PORTAL_SW_KILLSWITCH_SOURCE.indexOf("sw.skipWaiting")
    );
  });

  it("string helpers behave like the TS helpers", () => {
    const stubSelf = {
      addEventListener: () => {},
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
      location: { origin: "https://example.test" },
    };
    const factory = new Function(
      "self",
      PORTAL_SW_SOURCE +
        "\n;return { stripQueryKey, stateAction, withinCaps, parsePortalSlug, parseItineraryId, mergeItineraryRevisions, isPurgeExpired, isEndedState, optOutKey, isOptOutEntry };"
    );
    const fns = factory(stubSelf) as {
      stripQueryKey: typeof stripQueryKey;
      stateAction: typeof stateAction;
      withinCaps: typeof withinCaps;
      parsePortalSlug: typeof parsePortalSlug;
      parseItineraryId: typeof parseItineraryId;
      mergeItineraryRevisions: typeof mergeItineraryRevisions;
      isPurgeExpired: typeof isPurgeExpired;
      isEndedState: typeof isEndedState;
      optOutKey: typeof optOutKey;
      isOptOutEntry: typeof isOptOutEntry;
    };

    expect(fns.stripQueryKey("https://example.com/portal/trip?a=1#top")).toBe(
      "https://example.com/portal/trip"
    );
    expect(fns.stripQueryKey("https://example.com/portal/trip/itinerary/7")).toBe(
      "https://example.com/portal/trip/itinerary/7"
    );
    // Relative URLs resolve against the worker's own origin (the stub
    // self.location.origin), matching the keys offline navigations use.
    expect(fns.stripQueryKey("/portal/trip/itinerary/7?source=pwa#day-2")).toBe(
      "https://example.test/portal/trip/itinerary/7"
    );
    expect(fns.stripQueryKey("/portal/trip")).toBe("https://example.test/portal/trip");

    expect(fns.stateAction("ok", "1")).toBe("update");
    expect(fns.stateAction("ok", "0")).toBe("passthrough");
    expect(fns.stateAction("ok", null)).toBe("passthrough");
    expect(fns.stateAction("banned", "1")).toBe("purge");
    expect(fns.stateAction("removed", "1")).toBe("purge");
    expect(fns.stateAction("expired", "1")).toBe("keep-ribbon");
    expect(fns.stateAction(null, "1")).toBe("passthrough");

    const caps = { perFile: 5242880, perPortal: 26214400 };
    expect(fns.withinCaps(5242880, caps, 0)).toBe(true);
    expect(fns.withinCaps(5242881, caps, 0)).toBe(false);
    expect(fns.withinCaps(1000, caps, 26214400 - 1000)).toBe(true);
    expect(fns.withinCaps(1001, caps, 26214400 - 1000)).toBe(false);
    expect(fns.withinCaps(null, caps, 0)).toBe(true);

    expect(fns.parsePortalSlug("/portal/japan-2026/itinerary/12")).toBe("japan-2026");
    expect(fns.parsePortalSlug("/portal/sw.js")).toBeNull();

    expect(fns.parseItineraryId("/portal/trip/itinerary/12")).toBe(12);
    expect(fns.parseItineraryId("/portal/trip")).toBeNull();
    expect(
      fns.mergeItineraryRevisions([{ id: 9, revision: 100 }], [{ id: 9, revision: 129 }])
    ).toEqual([{ id: 9, revision: 129 }]);
    expect(fns.isPurgeExpired("2026-12-01", "2026-12-02")).toBe(true);
    expect(fns.isPurgeExpired("2026-12-02", "2026-12-02")).toBe(false);
    expect(fns.isPurgeExpired(null, "2026-12-02")).toBe(false);
    expect(fns.isEndedState("banned")).toBe(true);
    expect(fns.isEndedState("removed")).toBe(true);
    expect(fns.isEndedState("ended")).toBe(true);
    expect(fns.isEndedState("expired")).toBe(false);

    expect(fns.optOutKey("japan-2026")).toBe("/__optout__/japan-2026");
    expect(fns.isOptOutEntry({ optedOut: true })).toBe(true);
    expect(fns.isOptOutEntry({ optedOut: false })).toBe(false);
    expect(fns.isOptOutEntry(null)).toBe(false);
  });

  it("string cap helpers behave like the TS helpers (pwa R5)", async () => {
    const stubSelf = {
      addEventListener: () => {},
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
      location: { origin: "https://example.test" },
    };
    const factory = new Function(
      "self",
      PORTAL_SW_SOURCE +
        "\n;return { cacheKeyPathname, classifyPortalCacheEntry, classifySharedCacheEntry, planCacheTrim, responseByteSize, listCacheEntries, putWithCaps };"
    );
    const fns = factory(stubSelf) as {
      cacheKeyPathname: typeof cacheKeyPathname;
      classifyPortalCacheEntry: typeof classifyPortalCacheEntry;
      classifySharedCacheEntry: typeof classifySharedCacheEntry;
      planCacheTrim: typeof planCacheTrim;
      responseByteSize: typeof responseByteSize;
      listCacheEntries: typeof listCacheEntries;
      putWithCaps: typeof putWithCaps;
    };

    const ORIGIN = "https://example.test";
    expect(fns.cacheKeyPathname(`${ORIGIN}/portal/trip?x=1`)).toBe("/portal/trip");
    expect(fns.classifyPortalCacheEntry(`${ORIGIN}/portal/trip`)).toBe("core");
    expect(fns.classifyPortalCacheEntry(`${ORIGIN}/portal/trip/itinerary/3`)).toBe("core");
    expect(fns.classifyPortalCacheEntry(`${ORIGIN}/api/uploads/itinerary-photos/a-1100.webp`)).toBe("photo");
    expect(fns.classifyPortalCacheEntry(`${ORIGIN}/api/uploads/docs/a.pdf`)).toBe("upload");
    expect(fns.classifyPortalCacheEntry(`${ORIGIN}/_next/static/chunks/a.js`)).toBe("asset");
    expect(fns.classifySharedCacheEntry(`${ORIGIN}/portal/ended`)).toBe("protected");
    expect(fns.classifySharedCacheEntry(`${ORIGIN}/portal/offline`)).toBe("protected");
    expect(fns.classifySharedCacheEntry(`${ORIGIN}/_next/static/chunks/a.js`)).toBe("asset");

    const entries = [
      { key: `${ORIGIN}/api/uploads/itinerary-photos/p1-1100.webp`, size: 400, kind: "photo" as const },
      { key: `${ORIGIN}/portal/trip`, size: 100, kind: "core" as const },
      { key: `${ORIGIN}/api/uploads/itinerary-photos/p2-1100.webp`, size: 400, kind: "photo" as const },
    ];
    expect(
      fns.planCacheTrim(entries, `${ORIGIN}/api/uploads/itinerary-photos/p3-1100.webp`, 300, 1000)
    ).toEqual({
      trim: [`${ORIGIN}/api/uploads/itinerary-photos/p1-1100.webp`],
      fits: true,
    });
    expect(fns.planCacheTrim(entries, `${ORIGIN}/portal/trip`, 100, 1000)).toEqual({
      trim: [],
      fits: true,
    });

    expect(await fns.responseByteSize(new Response("hello world"))).toBe(11);

    // End-to-end through the shipped putWithCaps: photos beyond
    // the cap shed the oldest photo; the wall page is never shed.
    const store = new Map<string, string>();
    const cache = {
      store,
      async put(key: string, response: Response) {
        store.set(key, await response.text());
      },
      async match(key: string) {
        return store.has(key) ? new Response(store.get(key)) : undefined;
      },
      async keys() {
        return Array.from(store.keys()).map((url) => ({ url }));
      },
      async delete(key: string) {
        return store.delete(key);
      },
    };
    const opts = {
      cap: 1000,
      perFileCap: 5000,
      classify: fns.classifyPortalCacheEntry,
      evict: async () => false,
    };
    await fns.putWithCaps(cache, `${ORIGIN}/portal/trip`, new Response("W".repeat(200)), {
      ...opts,
      core: true,
    });
    for (let i = 1; i <= 3; i++) {
      await fns.putWithCaps(
        cache,
        `${ORIGIN}/api/uploads/itinerary-photos/p${i}-1100.webp`,
        new Response("P".repeat(400)),
        opts
      );
    }
    expect(store.has(`${ORIGIN}/portal/trip`)).toBe(true);
    expect(store.has(`${ORIGIN}/api/uploads/itinerary-photos/p1-1100.webp`)).toBe(false);
    expect(store.has(`${ORIGIN}/api/uploads/itinerary-photos/p2-1100.webp`)).toBe(true);
    expect(store.has(`${ORIGIN}/api/uploads/itinerary-photos/p3-1100.webp`)).toBe(true);
    let total = 0;
    for (const v of store.values()) total += v.length;
    expect(total).toBeLessThanOrEqual(1000);
  });

  it("string putWithQuotaRetry behaves like the TS helper (pwa R6)", async () => {
    const stubSelf = {
      addEventListener: () => {},
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
      location: { origin: "https://example.test" },
    };
    const factory = new Function(
      "self",
      PORTAL_SW_SOURCE + "\n;return { isQuotaError, putWithQuotaRetry };"
    );
    const fns = factory(stubSelf) as {
      isQuotaError: typeof isQuotaError;
      putWithQuotaRetry: typeof putWithQuotaRetry;
    };

    const quota = () => {
      const err = new Error("quota exceeded");
      err.name = "QuotaExceededError";
      return err;
    };
    const mockCache = (failTimes: number) => {
      const store = new Map<string, string>();
      let puts = 0;
      return {
        store,
        async put(key: string, response: Response) {
          puts++;
          const body = await response.text(); // consume, like Cache.put
          if (puts <= failTimes) throw quota();
          store.set(key, body);
        },
      };
    };

    expect(fns.isQuotaError(quota())).toBe(true);
    expect(fns.isQuotaError(new Error("nope"))).toBe(false);

    // Retry after eviction stores the full original body.
    const recovered = mockCache(1);
    const ok = await fns.putWithQuotaRetry(
      recovered,
      "/doc.pdf",
      new Response("FULL-DOCUMENT-BODY-12345"),
      async () => true
    );
    expect(ok).toBe(true);
    expect(recovered.store.get("/doc.pdf")).toBe("FULL-DOCUMENT-BODY-12345");

    // Permanent quota failure: false, nothing stored, no throw —
    // and a previous good snapshot under the key survives.
    const full = mockCache(Number.MAX_SAFE_INTEGER);
    full.store.set("/portal/trip", "<html>OLD GOOD</html>");
    const skipped = await fns.putWithQuotaRetry(
      full,
      "/portal/trip",
      new Response("<html>NEW</html>"),
      async () => true
    );
    expect(skipped).toBe(false);
    expect(full.store.get("/portal/trip")).toBe("<html>OLD GOOD</html>");
  });
});

describe("precache failure reporting (pwa R8)", () => {
  it("isPrecacheFailureReason accepts only the four worker reasons", () => {
    expect(isPrecacheFailureReason("network")).toBe(true);
    expect(isPrecacheFailureReason("http")).toBe(true);
    expect(isPrecacheFailureReason("no-precache")).toBe(true);
    expect(isPrecacheFailureReason("incomplete")).toBe(true);
    expect(isPrecacheFailureReason("timeout")).toBe(false);
    expect(isPrecacheFailureReason("quota")).toBe(false);
    expect(isPrecacheFailureReason(null)).toBe(false);
    expect(isPrecacheFailureReason(undefined)).toBe(false);
    expect(isPrecacheFailureReason(7)).toBe(false);
  });

  it("dominantPrecacheFailure: network outranks http outranks incomplete", () => {
    expect(dominantPrecacheFailure({ network: true, http: true })).toBe("network");
    expect(dominantPrecacheFailure({ network: true })).toBe("network");
    expect(dominantPrecacheFailure({ http: true })).toBe("http");
    expect(dominantPrecacheFailure({})).toBe("incomplete");
  });

  it("precache fetch timeout is declared once, generously", () => {
    expect(PRECACHE_TIMEOUT_MS).toBe(30000);
  });

  it("failure reporting ships in the worker string", () => {
    // Reason helpers + the failure message/record plumbing.
    expect(PORTAL_SW_SOURCE).toContain("function isPrecacheFailureReason(value)");
    expect(PORTAL_SW_SOURCE).toContain("function dominantPrecacheFailure(flags)");
    expect(PORTAL_SW_SOURCE).toContain("async function recordSaveFailure(slug, reason, portalIdHint, force)");
    expect(PORTAL_SW_SOURCE).toContain("async function fillFromWall(slug)");
    expect(PORTAL_SW_SOURCE).toContain('type: "mct-cache-failed"');
    expect(PORTAL_SW_SOURCE).toContain("saveFailed: { reason, at: new Date().toISOString() }");
    // The fill is time-bounded: a stalled fetch fails the save
    // instead of hanging it (and the spinner) forever.
    expect(PORTAL_SW_SOURCE).toContain("const PRECACHE_TIMEOUT_MS = 30000;");
    expect(PORTAL_SW_SOURCE).toContain("async function fetchPrecache(url)");
    expect(PORTAL_SW_SOURCE).toContain("await fetchPrecache(pageUrl)");
    expect(PORTAL_SW_SOURCE).toContain('await fetchPrecache("/portal/" + slug)');
    expect(PORTAL_SW_SOURCE).toContain("await fetchPrecache(doc.url)");
    expect(PORTAL_SW_SOURCE).toContain("await fetchPrecache(photoUrl)");
    expect(PORTAL_SW_SOURCE).toContain("await fetchPrecache(asset)");
    // Core-page outcomes tracked; verify-failure records the
    // dominant reason and forces past the ready guard (verify
    // already proved the copy incomplete).
    expect(PORTAL_SW_SOURCE).toContain("let coreNetworkFail = false;");
    expect(PORTAL_SW_SOURCE).toContain("let coreHttpFail = false;");
    expect(PORTAL_SW_SOURCE).toContain(
      "dominantPrecacheFailure({ network: coreNetworkFail, http: coreHttpFail })"
    );
    // Wall-level failures classify: http / no-precache / network,
    // with banned/removed staying silent (ended page owns them).
    expect(PORTAL_SW_SOURCE).toContain('recordSaveFailure(slug, "http", null, false)');
    expect(PORTAL_SW_SOURCE).toContain('recordSaveFailure(slug, "no-precache", null, false)');
    expect(PORTAL_SW_SOURCE).toContain('recordSaveFailure(slug, "network", null, false)');
    expect(PORTAL_SW_SOURCE).toContain('if (state === "banned" || state === "removed") return;');
    // Opted-out portals never refill and never report failure.
    expect(PORTAL_SW_SOURCE).toContain("if (await getOptOut(slug)) return;");
    expect(PORTAL_SW_SOURCE).toContain("await fillFromWall(slug);");
    // Status replies carry the recorded failure; a verified
    // ready copy always reports none, and beacon recovery
    // clears the record (ready and failed never coexist).
    expect(PORTAL_SW_SOURCE).toContain("saveFailed: ready ? null : registry?.saveFailed ?? null,");
    expect(PORTAL_SW_SOURCE).toContain("delete recovered.saveFailed;");
    // Navigation bookkeeping preserves the record until a fill
    // verifies ready.
    expect(PORTAL_SW_SOURCE).toContain("saveFailed: existing?.saveFailed,");
  });

  it("failure paths never claim readiness (beacon honesty)", () => {
    // mct-cache-ready is emitted from exactly two sites — the
    // verified fill and the status beacon recovery — and the
    // failure plumbing adds none. Failure records write
    // ready: false.
    expect(PORTAL_SW_SOURCE.split('"mct-cache-ready"').length - 1).toBe(2);
    expect(PORTAL_SW_SOURCE).toContain("if (wallHit && itinerariesOk)");
    expect(PORTAL_SW_SOURCE).toContain("ready: false,\n      saveFailed:");
  });

  it("string failure helpers behave like the TS helpers", () => {
    const stubSelf = {
      addEventListener: () => {},
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
      location: { origin: "https://example.test" },
    };
    const factory = new Function(
      "self",
      PORTAL_SW_SOURCE +
        "\n;return { isPrecacheFailureReason, dominantPrecacheFailure };"
    );
    const fns = factory(stubSelf) as {
      isPrecacheFailureReason: typeof isPrecacheFailureReason;
      dominantPrecacheFailure: typeof dominantPrecacheFailure;
    };
    expect(fns.isPrecacheFailureReason("network")).toBe(true);
    expect(fns.isPrecacheFailureReason("no-precache")).toBe(true);
    expect(fns.isPrecacheFailureReason("timeout")).toBe(false);
    expect(fns.isPrecacheFailureReason(null)).toBe(false);
    expect(fns.dominantPrecacheFailure({ network: true, http: true })).toBe("network");
    expect(fns.dominantPrecacheFailure({ http: true })).toBe("http");
    expect(fns.dominantPrecacheFailure({})).toBe("incomplete");
  });
});

describe("itinerary-updated notify payload (pwa R9)", () => {
  it("carries updatedAt + itineraries so the page can refresh freshness", () => {
    expect(PORTAL_SW_SOURCE).toContain(
      'type: "mct-itinerary-updated", slug, revision, updatedAt, itineraries'
    );
  });
});
