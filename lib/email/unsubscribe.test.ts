// Self-serve unsubscribe tests (bug hunt B2, 2026-12-02).
// Token signing/verification plus the opt-out write against the clone's
// real site.db, with fixture cleanup like the other suites.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { portalMembers, portals } from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import {
  createUnsubscribeToken,
  setGlobalAnnouncementOptOut,
  unsubscribeUrlFor,
  verifyUnsubscribeToken,
} from "./unsubscribe";
import { globalAnnouncementEmail } from "./templates";

const portalIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const ORIGINAL_SECRET = process.env.CRON_SECRET;

beforeAll(() => {
  process.env.CRON_SECRET = "slice-h-test-secret";
});

afterAll(async () => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
  if (portalIds.length > 0) {
    await db.delete(portalMembers).where(inArray(portalMembers.portalId, portalIds));
    await db.delete(portals).where(inArray(portals.id, portalIds));
  }
});

describe("unsubscribe tokens", () => {
  it("round-trips the recipient email, case-insensitively", () => {
    const token = createUnsubscribeToken("Traveller@Example.Test");
    expect(token).toBeTruthy();
    expect(verifyUnsubscribeToken(token)).toBe("traveller@example.test");
  });

  it("rejects a token whose email was swapped", () => {
    const token = createUnsubscribeToken("a@example.test")!;
    const [, , mac] = token.split(".");
    const forged = `v1.${Buffer.from("b@example.test").toString("base64url")}.${mac}`;
    expect(verifyUnsubscribeToken(forged)).toBeNull();
  });

  it("rejects a token whose signature was altered", () => {
    const token = createUnsubscribeToken("a@example.test")!;
    const [v, payload, mac] = token.split(".");
    const flipped = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
    expect(verifyUnsubscribeToken(`${v}.${payload}.${flipped}`)).toBeNull();
  });

  it("rejects garbage and missing tokens without throwing", () => {
    expect(verifyUnsubscribeToken(null)).toBeNull();
    expect(verifyUnsubscribeToken(undefined)).toBeNull();
    expect(verifyUnsubscribeToken("")).toBeNull();
    expect(verifyUnsubscribeToken("not-a-token")).toBeNull();
    expect(verifyUnsubscribeToken("v1..")).toBeNull();
    expect(verifyUnsubscribeToken("v2.abc.def")).toBeNull();
  });

  it("cannot mint or verify tokens when no secret is configured", () => {
    const token = createUnsubscribeToken("a@example.test");
    delete process.env.CRON_SECRET;
    try {
      expect(createUnsubscribeToken("a@example.test")).toBeNull();
      expect(verifyUnsubscribeToken(token)).toBeNull();
      // The link degrades to the bare page instead of breaking.
      expect(unsubscribeUrlFor("a@example.test")).toMatch(/\/unsubscribe$/);
    } finally {
      process.env.CRON_SECRET = "slice-h-test-secret";
    }
  });

  it("builds a tokened unsubscribe URL", () => {
    const url = unsubscribeUrlFor("a@example.test");
    expect(url).toContain("/unsubscribe?token=v1.");
  });
});

describe("setGlobalAnnouncementOptOut", () => {
  it("opts out every membership row with the address, and undo restores them", async () => {
    const [p1] = await createPortal({ name: `Unsub test ${uniq()}` });
    const [p2] = await createPortal({ name: `Unsub test ${uniq()}` });
    portalIds.push(p1.id, p2.id);
    const email = `${uniq()}@example.test`;
    const otherEmail = `${uniq()}@example.test`;
    // Same traveller on two trips, one row stored with different casing.
    await db.insert(portalMembers).values({ portalId: p1.id, email, name: "One" });
    await db.insert(portalMembers).values({
      portalId: p2.id,
      email: email.toUpperCase(),
      name: "One again",
    });
    await db.insert(portalMembers).values({ portalId: p1.id, email: otherEmail, name: "Other" });

    await setGlobalAnnouncementOptOut(email, true);
    let rows = await db.select().from(portalMembers).where(inArray(portalMembers.portalId, [p1.id, p2.id]));
    const mine = rows.filter((r) => r.email.toLowerCase() === email);
    expect(mine).toHaveLength(2);
    expect(mine.every((r) => r.optOutGlobalAnnouncement)).toBe(true);
    expect(rows.find((r) => r.email === otherEmail)?.optOutGlobalAnnouncement).toBeFalsy();

    await setGlobalAnnouncementOptOut(email, false);
    rows = await db.select().from(portalMembers).where(inArray(portalMembers.portalId, [p1.id, p2.id]));
    expect(rows.filter((r) => r.email.toLowerCase() === email).every((r) => !r.optOutGlobalAnnouncement)).toBe(true);
  });
});

describe("globalAnnouncementEmail unsubscribe link", () => {
  it("renders the per-recipient link when one is passed", () => {
    const url = unsubscribeUrlFor("a@example.test");
    const { html } = globalAnnouncementEmail("A", "Title", "Body", "Site", url);
    expect(html).toContain(`href="${url}"`);
  });

  it("falls back to the bare /unsubscribe link when none is passed", () => {
    const { html } = globalAnnouncementEmail("A", "Title", "Body", "Site");
    expect(html).toContain("/unsubscribe\"");
    expect(html).not.toContain("token=");
  });
});
