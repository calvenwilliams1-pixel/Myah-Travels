import { describe, it, expect, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  itineraries,
  portalItems,
  portalItemViews,
  portalMembers,
  portals,
} from "@/drizzle/schema";
import { createPortal, addPortalMember, createPromoPortal, getPromoPortal } from "@/lib/portal";
import { recordView, recordOfflineReady, clearOfflineReady, getMemberViewSummary, VIEW_DEDUPE_MINUTES } from "./index";

const createdPortalIds: number[] = [];

afterAll(async () => {
  for (const id of createdPortalIds) {
    await db.delete(portalItemViews).where(eq(portalItemViews.portalId, id));
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
    await db.delete(itineraries).where(eq(itineraries.portalId, id));
    await db.delete(portalMembers).where(eq(portalMembers.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
});

async function makePortalWithMemberAndDoc() {
  const [portal] = await createPortal({ name: `Tracking test ${Date.now()}` });
  createdPortalIds.push(portal.id);
  const members = await addPortalMember(portal.id, `track-${Date.now()}@example.com`, "Tracker");
  const member = members[0];
  const itemRows = await db
    .insert(portalItems)
    .values({
      portalId: portal.id,
      sourceType: "library",
      title: "Test document",
      type: "pdf",
      filePath: "test/doc.pdf",
    })
    .returning({ id: portalItems.id });
  return { portal, member, itemId: itemRows[0].id };
}

describe("recordView", () => {
  it("records a first view with count 1", async () => {
    const { portal, member, itemId } = await makePortalWithMemberAndDoc();
    const ok = await recordView({
      portalId: portal.id,
      memberId: member.id,
      itemKind: "document",
      itemId,
      now: new Date("2026-11-29T14:00:00Z"),
    });
    expect(ok).toBe(true);
    const rows = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, member.id));
    expect(rows.length).toBe(1);
    expect(rows[0].viewCount).toBe(1);
    expect(rows[0].firstViewedAt).toBe("2026-11-29T14:00:00.000Z");
  });

  it("dedupes repeat views inside the window, counts outside it", async () => {
    const { portal, member, itemId } = await makePortalWithMemberAndDoc();
    const t0 = new Date("2026-11-29T14:00:00Z");
    await recordView({ portalId: portal.id, memberId: member.id, itemKind: "document", itemId, now: t0 });

    // 29 minutes later: inside the 30-minute window.
    const inside = new Date(t0.getTime() + (VIEW_DEDUPE_MINUTES - 1) * 60_000);
    await recordView({ portalId: portal.id, memberId: member.id, itemKind: "document", itemId, now: inside });
    let rows = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, member.id));
    expect(rows[0].viewCount).toBe(1);
    expect(rows[0].lastViewedAt).toBe(inside.toISOString());
    expect(rows[0].firstViewedAt).toBe(t0.toISOString());

    // 31 minutes after the last view: outside the window.
    const outside = new Date(inside.getTime() + (VIEW_DEDUPE_MINUTES + 1) * 60_000);
    await recordView({ portalId: portal.id, memberId: member.id, itemKind: "document", itemId, now: outside });
    rows = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, member.id));
    expect(rows[0].viewCount).toBe(2);
  });

  it("refuses items that do not belong to the portal", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const ok = await recordView({
      portalId: portal.id,
      memberId: member.id,
      itemKind: "document",
      itemId: 999999,
    });
    expect(ok).toBe(false);
  });

  it("never records views on the promo portal", async () => {
    await createPromoPortal();
    const promo = await getPromoPortal();
    expect(promo).not.toBeNull();
    const members = await addPortalMember(promo!.id, `promo-track-${Date.now()}@example.com`);
    const member = members[0];
    const ok = await recordView({
      portalId: promo!.id,
      memberId: member.id,
      itemKind: "wall",
      itemId: promo!.id,
    });
    expect(ok).toBe(false);
    const rows = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, member.id));
    expect(rows.length).toBe(0);
    // Clean up only the test member — the promo portal itself may be
    // the real one in this database.
    await db.delete(portalMembers).where(eq(portalMembers.id, member.id));
  });

  it("stamps the itinerary revision the member saw", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const itinRows = await db
      .insert(itineraries)
      .values({ portalId: portal.id, title: "Test trip" })
      .returning({ id: itineraries.id, revision: itineraries.revision });
    const itin = itinRows[0];
    const ok = await recordView({
      portalId: portal.id,
      memberId: member.id,
      itemKind: "itinerary",
      itemId: itin.id,
    });
    expect(ok).toBe(true);
    const rows = await db
      .select()
      .from(portalItemViews)
      .where(
        and(
          eq(portalItemViews.memberId, member.id),
          eq(portalItemViews.itemKind, "itinerary")
        )
      );
    expect(rows[0].lastSeenVersion).toBe(itin.revision);
  });
});

describe("recordOfflineReady", () => {
  it("stamps offline_ready_at on the member", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const now = new Date("2026-12-01T15:00:00Z");
    const ok = await recordOfflineReady({
      portalId: portal.id,
      memberId: member.id,
      now,
    });
    expect(ok).toBe(true);
    const rows = await db
      .select()
      .from(portalMembers)
      .where(eq(portalMembers.id, member.id));
    expect(rows[0].offlineReadyAt).toBe("2026-12-01T15:00:00.000Z");

    // The summary surfaces it even with no view rows at all.
    const summary = (await getMemberViewSummary(portal.id)).get(member.id);
    expect(summary?.offlineReadyAt).toBe("2026-12-01T15:00:00.000Z");
    expect(summary?.lastVisitedAt).toBeNull();
  });

  it("never records on the promo portal", async () => {
    await createPromoPortal();
    const promo = await getPromoPortal();
    expect(promo).not.toBeNull();
    const members = await addPortalMember(promo!.id, `promo-ready-${Date.now()}@example.com`);
    const member = members[0];
    const ok = await recordOfflineReady({
      portalId: promo!.id,
      memberId: member.id,
    });
    expect(ok).toBe(false);
    const rows = await db
      .select()
      .from(portalMembers)
      .where(eq(portalMembers.id, member.id));
    expect(rows[0].offlineReadyAt).toBeNull();
    // Clean up only the test member — the promo portal itself may be
    // the real one in this database.
    await db.delete(portalMembers).where(eq(portalMembers.id, member.id));
  });

  it("clamps lastSeenVersion to the server revision and never counts a view", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const itinRows = await db
      .insert(itineraries)
      .values({ portalId: portal.id, title: "Offline trip" })
      .returning({ id: itineraries.id, revision: itineraries.revision });
    const itin = itinRows[0];
    const now = new Date("2026-12-01T15:00:00Z");

    // Device claims a revision far past the server's — clamped.
    const ok = await recordOfflineReady({
      portalId: portal.id,
      memberId: member.id,
      itineraryId: itin.id,
      revision: itin.revision + 500,
      now,
    });
    expect(ok).toBe(true);
    let rows = await db
      .select()
      .from(portalItemViews)
      .where(
        and(
          eq(portalItemViews.memberId, member.id),
          eq(portalItemViews.itemKind, "itinerary")
        )
      );
    expect(rows.length).toBe(1);
    expect(rows[0].lastSeenVersion).toBe(itin.revision);
    // A sync report is not a view: fresh row starts at 0.
    expect(rows[0].viewCount).toBe(0);
    expect(rows[0].firstViewedAt).toBe(now.toISOString());

    // A later report at the same revision leaves the count alone.
    await recordOfflineReady({
      portalId: portal.id,
      memberId: member.id,
      itineraryId: itin.id,
      revision: itin.revision,
      now: new Date(now.getTime() + 60_000),
    });
    rows = await db
      .select()
      .from(portalItemViews)
      .where(
        and(
          eq(portalItemViews.memberId, member.id),
          eq(portalItemViews.itemKind, "itinerary")
        )
      );
    expect(rows[0].viewCount).toBe(0);
    expect(rows[0].lastSeenVersion).toBe(itin.revision);
  });

  it("leaves viewCount unchanged on an existing view row", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const itinRows = await db
      .insert(itineraries)
      .values({ portalId: portal.id, title: "Viewed trip" })
      .returning({ id: itineraries.id, revision: itineraries.revision });
    const itin = itinRows[0];

    await recordView({
      portalId: portal.id,
      memberId: member.id,
      itemKind: "itinerary",
      itemId: itin.id,
      now: new Date("2026-12-01T14:00:00Z"),
    });
    await recordOfflineReady({
      portalId: portal.id,
      memberId: member.id,
      itineraryId: itin.id,
      revision: itin.revision,
      now: new Date("2026-12-01T15:00:00Z"),
    });
    const rows = await db
      .select()
      .from(portalItemViews)
      .where(
        and(
          eq(portalItemViews.memberId, member.id),
          eq(portalItemViews.itemKind, "itinerary")
        )
      );
    expect(rows[0].viewCount).toBe(1);
    expect(rows[0].lastSeenVersion).toBe(itin.revision);
  });

  it("ignores an itinerary from another portal but still stamps", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const ok = await recordOfflineReady({
      portalId: portal.id,
      memberId: member.id,
      itineraryId: 999999,
      revision: 3,
    });
    expect(ok).toBe(true);
    const memberRows = await db
      .select()
      .from(portalMembers)
      .where(eq(portalMembers.id, member.id));
    expect(memberRows[0].offlineReadyAt).not.toBeNull();
    const viewRows = await db
      .select()
      .from(portalItemViews)
      .where(eq(portalItemViews.memberId, member.id));
    expect(viewRows.length).toBe(0);
  });
});

describe("getMemberViewSummary", () => {
  it("summarizes wall visits, documents opened, and stale itinerary views", async () => {
    const { portal, member, itemId } = await makePortalWithMemberAndDoc();
    const itinRows = await db
      .insert(itineraries)
      .values({ portalId: portal.id, title: "Summary trip" })
      .returning({ id: itineraries.id });
    const itinId = itinRows[0].id;

    await recordView({ portalId: portal.id, memberId: member.id, itemKind: "wall", itemId: portal.id });
    await recordView({ portalId: portal.id, memberId: member.id, itemKind: "document", itemId });
    await recordView({ portalId: portal.id, memberId: member.id, itemKind: "itinerary", itemId: itinId });

    let summary = (await getMemberViewSummary(portal.id)).get(member.id);
    expect(summary?.lastVisitedAt).not.toBeNull();
    expect(summary?.documentsOpened).toBe(1);
    expect(summary?.documentsTotal).toBe(1);
    expect(summary?.itineraryUpdatedSinceView).toBe(false);
    expect(summary?.offlineReadyAt).toBeNull();

    // Simulate an itinerary edit bumping the revision past what the
    // member saw (the triggers do this in production).
    await db
      .update(itineraries)
      .set({ revision: 99 })
      .where(eq(itineraries.id, itinId));
    summary = (await getMemberViewSummary(portal.id)).get(member.id);
    expect(summary?.itineraryUpdatedSinceView).toBe(true);
  });
});

// Risky fix #34 (worklist #33, bug-hunt pass1-pwa R11): removing a
// trip from the device clears the offline-ready stamp so the admin
// view stops claiming the member holds an offline copy.
describe("clearOfflineReady", () => {
  it("clears the stamp recordOfflineReady set", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    await recordOfflineReady({
      portalId: portal.id,
      memberId: member.id,
      now: new Date("2026-12-01T15:00:00Z"),
    });
    const ok = await clearOfflineReady({ portalId: portal.id, memberId: member.id });
    expect(ok).toBe(true);
    const rows = await db
      .select()
      .from(portalMembers)
      .where(eq(portalMembers.id, member.id));
    expect(rows[0].offlineReadyAt).toBeNull();
    // The admin summary no longer claims readiness (a member with
    // no view rows and no stamp simply isn't in the map).
    const summary = (await getMemberViewSummary(portal.id)).get(member.id);
    expect(summary?.offlineReadyAt ?? null).toBeNull();
  });

  it("is scoped to the member+portal pair", async () => {
    const { portal, member } = await makePortalWithMemberAndDoc();
    const other = await makePortalWithMemberAndDoc();
    await recordOfflineReady({ portalId: portal.id, memberId: member.id });
    await recordOfflineReady({ portalId: other.portal.id, memberId: other.member.id });

    // Wrong portal for the member: writes nothing.
    expect(
      await clearOfflineReady({ portalId: other.portal.id, memberId: member.id })
    ).toBe(false);
    // Right pair clears only that stamp.
    expect(
      await clearOfflineReady({ portalId: portal.id, memberId: member.id })
    ).toBe(true);
    const rows = await db
      .select()
      .from(portalMembers)
      .where(eq(portalMembers.id, other.member.id));
    expect(rows[0].offlineReadyAt).not.toBeNull();
  });

  it("never clears on the promo portal", async () => {
    await createPromoPortal();
    const promo = await getPromoPortal();
    expect(promo).not.toBeNull();
    const members = await addPortalMember(promo!.id, `promo-clear-${Date.now()}@example.com`);
    const member = members[0];
    const ok = await clearOfflineReady({ portalId: promo!.id, memberId: member.id });
    expect(ok).toBe(false);
    await db.delete(portalMembers).where(eq(portalMembers.id, member.id));
  });

  it("returns false for a missing portal", async () => {
    const { member } = await makePortalWithMemberAndDoc();
    expect(
      await clearOfflineReady({ portalId: 999999, memberId: member.id })
    ).toBe(false);
  });
});
