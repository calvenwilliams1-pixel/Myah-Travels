import { describe, it, expect } from "vitest";
import {
  stripQueryKey,
  parsePortalSlug,
  isPortalPageUrl,
  withinCaps,
  stateAction,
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

  it("missing or unknown state passes through", () => {
    expect(stateAction(null, "1")).toBe("passthrough");
    expect(stateAction(undefined, "1")).toBe("passthrough");
    expect(stateAction("weird", "1")).toBe("passthrough");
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

  it("precache verify matches pages by stripped key", () => {
    expect(PORTAL_SW_SOURCE).toContain("cache.match(stripQueryKey(itin.url))");
    expect(PORTAL_SW_SOURCE).toContain('cache.match(stripQueryKey("/portal/" + slug))');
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
        "\n;return { stripQueryKey, stateAction, withinCaps, parsePortalSlug };"
    );
    const fns = factory(stubSelf) as {
      stripQueryKey: typeof stripQueryKey;
      stateAction: typeof stateAction;
      withinCaps: typeof withinCaps;
      parsePortalSlug: typeof parsePortalSlug;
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
  });
});
