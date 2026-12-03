import { describe, it, expect } from "vitest";
import {
  parsePromoDeals,
  MAX_PROMOS,
  getPromoSyncStatus,
  formatPromoSyncTime,
  describePromoSync,
  PROMO_STALE_AFTER_MS,
} from "./promos";

const good = {
  image: "https://ttand.imgix.net/banner.jpg",
  href: "https://www.dslaptravel.com/offers",
  title: "Save up to $700 per couple",
};

describe("parsePromoDeals", () => {
  it("parses a clean list", () => {
    expect(parsePromoDeals(JSON.stringify([good]))).toEqual([good]);
  });
  it("returns [] for empty, junk and non-arrays", () => {
    expect(parsePromoDeals(null)).toEqual([]);
    expect(parsePromoDeals("")).toEqual([]);
    expect(parsePromoDeals("not json")).toEqual([]);
    expect(parsePromoDeals("{}")).toEqual([]);
  });
  it("drops non-https and malformed entries, keeps the good ones", () => {
    const mixed = [
      good,
      { image: "http://insecure.example/x.jpg", href: "https://ok.example/", title: "x" },
      { image: "https://ok.example/x.jpg", href: "javascript:alert(1)", title: "x" },
      { image: 42, href: "https://ok.example/", title: "x" },
      null,
      "junk",
    ];
    expect(parsePromoDeals(JSON.stringify(mixed))).toEqual([good]);
  });
  it("caps the list and trims long titles", () => {
    const many = Array.from({ length: MAX_PROMOS + 3 }, (_, i) => ({
      ...good,
      title: `Deal ${i} ` + "x".repeat(200),
    }));
    const out = parsePromoDeals(JSON.stringify(many));
    expect(out).toHaveLength(MAX_PROMOS);
    expect(out[0].title.length).toBeLessThanOrEqual(140);
  });
});

describe("getPromoSyncStatus", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");

  it("is 'never' when there is no stamp", () => {
    for (const raw of [null, undefined, ""]) {
      expect(getPromoSyncStatus(raw, now)).toEqual({
        state: "never",
        syncedAt: null,
        ageMs: null,
      });
    }
  });

  it("is 'never' for an unparseable stamp", () => {
    expect(getPromoSyncStatus("not a date", now).state).toBe("never");
  });

  it("is 'fresh' an hour after syncing", () => {
    const s = getPromoSyncStatus("2026-12-03T11:00:00.000Z", now);
    expect(s.state).toBe("fresh");
    expect(s.ageMs).toBe(60 * 60 * 1000);
    expect(s.syncedAt?.toISOString()).toBe("2026-12-03T11:00:00.000Z");
  });

  it("is still 'fresh' at exactly the stale threshold, 'stale' just past it", () => {
    const at = new Date(now.getTime() - PROMO_STALE_AFTER_MS).toISOString();
    const past = new Date(now.getTime() - PROMO_STALE_AFTER_MS - 1).toISOString();
    expect(getPromoSyncStatus(at, now).state).toBe("fresh");
    expect(getPromoSyncStatus(past, now).state).toBe("stale");
  });

  it("is 'stale' three days after syncing", () => {
    expect(getPromoSyncStatus("2026-11-30T12:00:00.000Z", now).state).toBe("stale");
  });

  it("treats a future stamp (clock skew) as fresh, not stale", () => {
    expect(getPromoSyncStatus("2026-12-03T13:00:00.000Z", now).state).toBe("fresh");
  });
});

describe("formatPromoSyncTime", () => {
  it("formats in Toronto time, pinned en-CA", () => {
    // 2026-12-02T12:00Z is 7:00 a.m. EST in Toronto.
    const out = formatPromoSyncTime(new Date("2026-12-02T12:00:14.049Z"));
    expect(out).toContain("2026");
    expect(out).toContain("7:00");
    expect(out).toMatch(/Dec\.? 2/);
  });

  it("formats an evening sync as p.m.", () => {
    // 2026-11-23T22:23Z is 5:23 p.m. EST in Toronto.
    const out = formatPromoSyncTime(new Date("2026-11-23T22:23:05.230Z"));
    expect(out).toContain("5:23");
    expect(out).toMatch(/Nov\.? 23/);
  });
});

describe("describePromoSync", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");

  it("says promos haven't synced yet when there is no stamp", () => {
    expect(describePromoSync(getPromoSyncStatus(null, now), 0)).toBe(
      "Promos haven't synced yet."
    );
  });

  it("gives the last sync time and deal count when fresh", () => {
    const line = describePromoSync(getPromoSyncStatus("2026-12-03T11:00:00.000Z", now), 8);
    expect(line).toContain("Promos last synced");
    expect(line).toContain("8 deals showing");
    expect(line).not.toContain("out of date");
  });

  it("uses the singular for one deal", () => {
    const line = describePromoSync(getPromoSyncStatus("2026-12-03T11:00:00.000Z", now), 1);
    expect(line).toContain("1 deal showing");
  });

  it("warns the deals may be out of date when stale", () => {
    const line = describePromoSync(getPromoSyncStatus("2026-11-30T12:00:00.000Z", now), 8);
    expect(line).toContain("Promos last synced");
    expect(line).toContain("over 2 days ago");
    expect(line).toContain("may be out of date");
  });
});
