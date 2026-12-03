// Promo sync staleness card (bug-hunt pass4-jobs R6): the dashboard
// card is the first reader of `promo_synced_at`. Runs against the
// clone's real site.db; the touched settings rows are snapshotted
// and restored exactly (Footer.test.tsx pattern).

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// lib/settings wraps getAllSettings in React cache(), which only
// exists in the RSC runtime — identity-mock it for tests.
vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { settings } from "@/drizzle/schema";
import PromoSyncStatus from "./PromoSyncStatus";

const KEYS = ["promo_deals", "promo_synced_at"];
let savedRows: { key: string; value: string | null; updatedAt: string | null }[] = [];

const TWO_DEALS = JSON.stringify([
  {
    image: "https://ttand.imgix.net/a.jpg",
    href: "https://www.dslaptravel.com/offer/a/1",
    title: "Deal A",
  },
  {
    image: "https://ttand.imgix.net/b.jpg",
    href: "https://www.dslaptravel.com/offer/b/2",
    title: "Deal B",
  },
]);

async function setRows(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } });
  }
}

beforeAll(async () => {
  savedRows = await db.select().from(settings).where(inArray(settings.key, KEYS));
});

afterAll(async () => {
  await db.delete(settings).where(inArray(settings.key, KEYS));
  for (const row of savedRows) {
    await db.insert(settings).values(row);
  }
});

async function renderCard(): Promise<string> {
  return renderToStaticMarkup(await PromoSyncStatus());
}

describe("PromoSyncStatus card", () => {
  it("shows a quiet fresh line right after a sync", async () => {
    await setRows({
      promo_deals: TWO_DEALS,
      promo_synced_at: new Date().toISOString(),
    });
    const html = await renderCard();
    expect(html).toContain("Promos last synced");
    expect(html).toContain("2 deals showing");
    expect(html).not.toContain("out of date");
    expect(html).not.toContain("amber");
  });

  it("shows the amber stale warning when the stamp is over 48h old", async () => {
    await setRows({
      promo_deals: TWO_DEALS,
      promo_synced_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const html = await renderCard();
    expect(html).toContain("Promos last synced");
    expect(html).toContain("over 2 days ago");
    expect(html).toContain("may be out of date");
    expect(html).toContain("amber");
  });

  it("says promos haven't synced yet when there is no stamp", async () => {
    await db.delete(settings).where(inArray(settings.key, KEYS));
    const html = await renderCard();
    expect(html).toContain("haven&#x27;t synced yet");
    expect(html).not.toContain("amber");
  });
});
