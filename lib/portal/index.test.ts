import { describe, it, expect, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { portals } from "@/drizzle/schema/portals";
import { portalMembers } from "@/drizzle/schema/portal-members";
import { portalMagicLinks } from "@/drizzle/schema/portal-magic-links";
import { portalSessions } from "@/drizzle/schema/portal-sessions";
import {
  getMagicLinkExpiry,
  getPublicBaseUrl,
  createPortal,
  addPortalMember,
  generateMagicLink,
  validateMagicLink,
  consumeMagicLink,
  portalSessionCookieName,
  isPortalSessionCookieName,
  LEGACY_PORTAL_SESSION_COOKIE,
  sendMagicLinkToMember,
  sendMagicLinksToMembers,
  getMemberLinkInfo,
  banMember,
  unbanMember,
  removePortalMember,
  validatePortalSession,
  getPortalSessionState,
  hashToken,
} from "./index";
import { addLibraryItem, softDeleteLibraryItem } from "@/lib/content-library";
import {
  attachLibraryItemToPortal,
  getPortalItems,
  getPortalItemsWithContent,
} from "@/lib/portal-items";
import { portalItems } from "@/drizzle/schema/portal-items";
import { contentLibrary } from "@/drizzle/schema/content-library";

describe("getMagicLinkExpiry", () => {
  it("promo portal links effectively never expire", () => {
    const expiry = getMagicLinkExpiry({ isPromo: true, returnDate: "2026-12-01" });
    const years = (expiry.getTime() - Date.now()) / (365.25 * 24 * 3600 * 1000);
    expect(years).toBeGreaterThan(50);
  });

  it("trip portals expire 3 days after the return date", () => {
    const expiry = getMagicLinkExpiry({ returnDate: "2026-12-10" });
    const returnEnd = new Date("2026-12-10T23:59:59");
    const days = (expiry.getTime() - returnEnd.getTime()) / (24 * 3600 * 1000);
    expect(days).toBe(3);
  });

  it("dateless trip portals fall back to 30 days", () => {
    const expiry = getMagicLinkExpiry({});
    const days = (expiry.getTime() - Date.now()) / (24 * 3600 * 1000);
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
  });
});

describe("getPublicBaseUrl", () => {
  it("prefers SITE_URL so redirects never land on the internal origin", () => {
    expect(
      getPublicBaseUrl("http://localhost:3000/portal/consume/x", "https://example.ts.net/")
    ).toBe("https://example.ts.net");
  });

  it("falls back to the request origin when SITE_URL is unset", () => {
    expect(getPublicBaseUrl("http://localhost:3000/portal/consume/x", "")).toBe(
      "http://localhost:3000"
    );
    expect(getPublicBaseUrl("https://site.example/portal", null)).toBe(
      process.env.SITE_URL?.replace(/\/+$/, "") || "https://site.example"
    );
  });
});

describe("magic link reuse", () => {
  const portalIds: number[] = [];

  afterAll(async () => {
    for (const portalId of portalIds) {
      await db.delete(portalSessions).where(eq(portalSessions.portalId, portalId));
      await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId));
      await db.delete(portalMembers).where(eq(portalMembers.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
  });

  it("a link still works after it has been used once", async () => {
    const [portal] = await createPortal({
      name: `Reuse Test ${Date.now().toString(36)}`,
    });
    portalIds.push(portal.id);
    const [member] = await addPortalMember(portal.id, `reuse-${Date.now()}@example.com`);
    const token = await generateMagicLink(portal.id, member.id);
    expect(token).toBeTruthy();

    expect(await validateMagicLink(token!)).not.toBeNull();
    const first = await consumeMagicLink(token!);
    expect(first).not.toBeNull();

    // The regression: re-opening the same email link (another
    // browser, a mail-app handoff) must not say "expired or invalid".
    expect(await validateMagicLink(token!)).not.toBeNull();
    const second = await consumeMagicLink(token!);
    expect(second).not.toBeNull();
    expect(second!.sessionId).not.toBe(first!.sessionId);
  });

  it("generating a new link revokes the member's earlier link, even a used one", async () => {
    const [portal] = await createPortal({
      name: `Resend Test ${Date.now().toString(36)}`,
    });
    portalIds.push(portal.id);
    const [member] = await addPortalMember(portal.id, `resend-${Date.now()}@example.com`);
    const first = await generateMagicLink(portal.id, member.id);
    expect(first).toBeTruthy();
    await consumeMagicLink(first!);
    expect(await validateMagicLink(first!)).not.toBeNull();

    const second = await generateMagicLink(portal.id, member.id);
    expect(second).toBeTruthy();
    expect(await validateMagicLink(first!)).toBeNull();
    expect(await validateMagicLink(second!)).not.toBeNull();
  });
});

describe("portal session cookies", () => {
  it("names cookies per portal and recognizes the legacy name", () => {
    expect(portalSessionCookieName(7)).toBe("portal_session_7");
    expect(isPortalSessionCookieName("portal_session_7")).toBe(true);
    expect(isPortalSessionCookieName(LEGACY_PORTAL_SESSION_COOKIE)).toBe(true);
    expect(isPortalSessionCookieName("portal_session")).toBe(true);
    expect(isPortalSessionCookieName("portal_session_x")).toBe(false);
    expect(isPortalSessionCookieName("session")).toBe(false);
  });
});

describe("library attachments on the wall", () => {
  let portalId: number | undefined;
  let libraryId: number | undefined;
  // R8: addLibraryItem now requires filePath to be a real uploads
  // file, so the attach fixture writes one (and removes it after).
  const attachFileRel = `library/r58-attach-test-${Date.now()}.pdf`;
  const attachFileAbs = path.join(process.cwd(), "data", "uploads", attachFileRel);

  afterAll(async () => {
    if (portalId !== undefined) {
      await db.delete(portalItems).where(eq(portalItems.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
    if (libraryId !== undefined) {
      await db.delete(contentLibrary).where(eq(contentLibrary.id, libraryId));
    }
    fs.rmSync(attachFileAbs, { force: true });
  });

  it("attaching the same item twice keeps one card, and deleting the item marks it missing", async () => {
    const [portal] = await createPortal({
      name: `Attach Test ${Date.now().toString(36)}`,
    });
    portalId = portal.id;
    fs.mkdirSync(path.dirname(attachFileAbs), { recursive: true });
    fs.writeFileSync(attachFileAbs, "%PDF-1.4 attach test\n");
    const [lib] = await addLibraryItem({
      title: "Attach Test Doc",
      type: "pdf",
      filePath: attachFileRel,
    });
    libraryId = lib.id;

    await attachLibraryItemToPortal(portal.id, lib.id);
    await attachLibraryItemToPortal(portal.id, lib.id);
    const attached = (await getPortalItems(portal.id)).filter(
      (i) => i.contentLibraryId === lib.id
    );
    expect(attached.length).toBe(1);

    let resolved = await getPortalItemsWithContent(portal.id);
    expect(resolved.find((i) => i.contentLibraryId === lib.id)?.isMissing).toBe(false);

    await softDeleteLibraryItem(lib.id);
    resolved = await getPortalItemsWithContent(portal.id);
    const ghost = resolved.find((i) => i.contentLibraryId === lib.id);
    expect(ghost?.isMissing).toBe(true);
    expect(ghost?.resolvedFilePath).toBeNull();
  });
});

describe("guarded magic link sends", () => {
  const portalIds: number[] = [];
  const emails: string[] = [];

  afterAll(async () => {
    const { emailQueue } = await import("@/drizzle/schema/email-queue");
    for (const email of emails) {
      await db.delete(emailQueue).where(eq(emailQueue.toEmail, email));
    }
    for (const portalId of portalIds) {
      await db.delete(portalSessions).where(eq(portalSessions.portalId, portalId));
      await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId));
      await db.delete(portalMembers).where(eq(portalMembers.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
  });

  async function setupMember() {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [portal] = await createPortal({ name: `Guard Test ${stamp}` });
    portalIds.push(portal.id);
    const email = `guard-${stamp}@example.com`;
    emails.push(email);
    const [member] = await addPortalMember(portal.id, email);
    return { portal, member };
  }

  it("sends a link and reports it in link info as sent, unopened", async () => {
    const { portal, member } = await setupMember();
    const result = await sendMagicLinkToMember(portal.id, member.id);
    expect(result.status).toBe("sent");

    const info = await getMemberLinkInfo(portal.id);
    expect(info.get(member.id)?.hasLink).toBe(true);
    expect(info.get(member.id)?.lastSentAt).not.toBeNull();
    expect(info.get(member.id)?.openedAt).toBeNull();
  });

  it("blocks a resend inside the cooldown (the 4-second incident)", async () => {
    const { portal, member } = await setupMember();
    expect((await sendMagicLinkToMember(portal.id, member.id)).status).toBe("sent");

    const second = await sendMagicLinkToMember(portal.id, member.id);
    expect(second.status).toBe("cooldown");

    // The first link was NOT revoked — the client's email still works.
    const links = await db.select().from(portalMagicLinks)
      .where(eq(portalMagicLinks.memberId, member.id));
    expect(links).toHaveLength(1);
    expect(links[0].revokedAt).toBeNull();
  });

  it("allows a resend after the cooldown and revokes the old link", async () => {
    const { portal, member } = await setupMember();
    await sendMagicLinkToMember(portal.id, member.id);

    // Backdate the live link past the cooldown.
    const past = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    await db.update(portalMagicLinks)
      .set({ createdAt: past })
      .where(eq(portalMagicLinks.memberId, member.id));

    const second = await sendMagicLinkToMember(portal.id, member.id);
    expect(second.status).toBe("sent");

    const links = await db.select().from(portalMagicLinks)
      .where(eq(portalMagicLinks.memberId, member.id));
    expect(links).toHaveLength(2);
    expect(links.filter((l) => !l.revokedAt)).toHaveLength(1);
  });

  it("send to selected only touches the selected members", async () => {
    const { portal, member } = await setupMember();
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const otherEmail = `guard-${stamp}@example.com`;
    emails.push(otherEmail);
    const [other] = await addPortalMember(portal.id, otherEmail);

    const summary = await sendMagicLinksToMembers(portal.id, [member.id]);
    expect(summary.sent).toEqual([member.id]);
    expect(summary.failed).toEqual([]);

    const info = await getMemberLinkInfo(portal.id);
    expect(info.get(member.id)?.hasLink).toBe(true);
    expect(info.get(other.id)).toBeUndefined();
  });

  it("an added member with no send has no link (build-first flow)", async () => {
    const { portal, member } = await setupMember();
    const info = await getMemberLinkInfo(portal.id);
    expect(info.get(member.id)).toBeUndefined();
  });

  it("link info reports openedAt after the client uses the link", async () => {
    const { portal, member } = await setupMember();
    const token = await generateMagicLink(portal.id, member.id);
    await consumeMagicLink(token!);

    const info = await getMemberLinkInfo(portal.id);
    expect(info.get(member.id)?.openedAt).not.toBeNull();
  });
});

describe("guarded sends: timestamps and ban cycle", () => {
  const portalIds: number[] = [];
  const emails: string[] = [];

  afterAll(async () => {
    const { emailQueue } = await import("@/drizzle/schema/email-queue");
    for (const email of emails) {
      await db.delete(emailQueue).where(eq(emailQueue.toEmail, email));
    }
    for (const portalId of portalIds) {
      await db.delete(portalSessions).where(eq(portalSessions.portalId, portalId));
      await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId));
      await db.delete(portalMembers).where(eq(portalMembers.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
  });

  async function setupMember() {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [portal] = await createPortal({ name: `Guard2 Test ${stamp}` });
    portalIds.push(portal.id);
    const email = `guard2-${stamp}@example.com`;
    emails.push(email);
    const [member] = await addPortalMember(portal.id, email);
    return { portal, member };
  }

  it("cooldown reads SQLite zone-less timestamps as UTC", async () => {
    const { portal, member } = await setupMember();
    await sendMagicLinkToMember(portal.id, member.id);

    // Rewrite createdAt the way SQLite CURRENT_TIMESTAMP writes it:
    // "YYYY-MM-DD HH:MM:SS" in UTC, no zone marker, 30 seconds ago.
    // If this were parsed as local time on a non-UTC host, the
    // cooldown would misfire by hours.
    const zoneLess = new Date(Date.now() - 30 * 1000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19);
    await db.update(portalMagicLinks)
      .set({ createdAt: zoneLess })
      .where(eq(portalMagicLinks.memberId, member.id));

    const second = await sendMagicLinkToMember(portal.id, member.id);
    expect(second.status).toBe("cooldown");
  });

  it("unban auto-sends a fresh link; an immediate manual resend cools down (B1)", async () => {
    const { portal, member } = await setupMember();
    await sendMagicLinkToMember(portal.id, member.id);

    await banMember(member.id);
    // Ban revoked every link, so unban's automatic fresh link has no
    // live link for the cooldown to protect: it goes out.
    const unbanned = await unbanMember(member.id);
    expect(unbanned?.status).toBe("sent");

    // The auto-sent link is live and unopened, so a manual resend
    // inside 60 seconds is refused by the cooldown.
    const result = await sendMagicLinkToMember(portal.id, member.id);
    expect(result.status).toBe("cooldown");
  });
});

describe("getPortalSessionState (offline PWA)", () => {
  const portalIds: number[] = [];

  afterAll(async () => {
    for (const portalId of portalIds) {
      await db.delete(portalSessions).where(eq(portalSessions.portalId, portalId));
      await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId));
      await db.delete(portalMembers).where(eq(portalMembers.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
  });

  async function setupSession(expiresAt: Date) {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [portal] = await createPortal({ name: `State Test ${stamp}` });
    portalIds.push(portal.id);
    const [member] = await addPortalMember(portal.id, `state-${stamp}@example.com`);
    const sessionId = `raw-session-${stamp}`;
    await db.insert(portalSessions).values({
      id: hashToken(sessionId),
      portalId: portal.id,
      memberId: member.id,
      expiresAt: expiresAt.toISOString(),
    });
    return { portal, member, sessionId };
  }

  it("valid session for an active member is ok", async () => {
    const { portal, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    const result = await getPortalSessionState(sessionId, portal);
    expect(result.state).toBe("ok");
    expect(result.session?.portalId).toBe(portal.id);
  });

  it("banned member with a live session row is banned (and the row survives the ban)", async () => {
    const { portal, member, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    await banMember(member.id, "test ban");

    // banMember must NOT delete the session row any more — the
    // discriminated state (and pause/resume) depends on it.
    const rows = await db.select().from(portalSessions)
      .where(eq(portalSessions.id, hashToken(sessionId)));
    expect(rows).toHaveLength(1);

    const result = await getPortalSessionState(sessionId, portal);
    expect(result.state).toBe("banned");
  });

  it("unban does NOT revive the old cookie (B1)", async () => {
    const { portal, member, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    await banMember(member.id);
    expect((await getPortalSessionState(sessionId, portal)).state).toBe("banned");
    await unbanMember(member.id);
    // The member is active again, but the pre-ban session was
    // expired at ban/unban: the old cookie reads "expired", never
    // "ok", and validatePortalSession rejects it outright — the
    // revocation does not depend on the live status check.
    expect((await getPortalSessionState(sessionId, portal)).state).toBe("expired");
    expect(await validatePortalSession(sessionId)).toBeNull();
  });

  it("expired session for an active member is expired", async () => {
    const { portal, sessionId } = await setupSession(
      new Date(Date.now() - 3600 * 1000)
    );
    const result = await getPortalSessionState(sessionId, portal);
    expect(result.state).toBe("expired");
  });

  it("banned wins over expired so the purge signal is never masked", async () => {
    const { portal, member, sessionId } = await setupSession(
      new Date(Date.now() - 3600 * 1000)
    );
    await banMember(member.id);
    const result = await getPortalSessionState(sessionId, portal);
    expect(result.state).toBe("banned");
  });

  it("unknown session id and missing cookie are expired", async () => {
    const { portal } = await setupSession(new Date(Date.now() + 3600 * 1000));
    expect((await getPortalSessionState("no-such-session", portal)).state).toBe("expired");
    expect((await getPortalSessionState(undefined, portal)).state).toBe("expired");
  });

  it("removed member with a live session row is removed (and the row survives the removal)", async () => {
    const { portal, member, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    await removePortalMember(member.id);

    // removePortalMember must NOT delete the session row any more —
    // the device needs the row to learn it was removed (not merely
    // expired) so the offline PWA purges its cached trip (pwa R2).
    const rows = await db.select().from(portalSessions)
      .where(eq(portalSessions.id, hashToken(sessionId)));
    expect(rows).toHaveLength(1);

    const result = await getPortalSessionState(sessionId, portal);
    expect(result.state).toBe("removed");
  });

  it("removed wins over expired so the purge signal is never masked", async () => {
    const { portal, member, sessionId } = await setupSession(
      new Date(Date.now() - 3600 * 1000)
    );
    await removePortalMember(member.id);
    const result = await getPortalSessionState(sessionId, portal);
    expect(result.state).toBe("removed");
  });

  it("a removed member's cookie no longer validates (access still cut live)", async () => {
    const { member, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    await removePortalMember(member.id);
    expect(await validatePortalSession(sessionId)).toBeNull();
  });

  it("paused portal session no longer validates, page state untouched (consensus A)", async () => {
    const { portal, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    await db.update(portals).set({ isActive: false }).where(eq(portals.id, portal.id));
    // File/beacon validation stops serving a paused portal…
    expect(await validatePortalSession(sessionId)).toBeNull();
    // …while page-level state derivation is untouched (the portal
    // page renders its own "paused" ribbon from isActive).
    expect((await getPortalSessionState(sessionId, portal)).state).toBe("ok");
  });

  it("re-adding a removed member restores ok with the same cookie", async () => {
    const { portal, member, sessionId } = await setupSession(
      new Date(Date.now() + 24 * 3600 * 1000)
    );
    await removePortalMember(member.id);
    expect((await getPortalSessionState(sessionId, portal)).state).toBe("removed");
    await addPortalMember(portal.id, member.email);
    expect((await getPortalSessionState(sessionId, portal)).state).toBe("ok");
  });
});

describe("ban/unban session revocation (consensus B1)", () => {
  const portalIds: number[] = [];
  const emails: string[] = [];

  afterAll(async () => {
    const { emailQueue } = await import("@/drizzle/schema/email-queue");
    for (const email of emails) {
      await db.delete(emailQueue).where(eq(emailQueue.toEmail, email));
    }
    for (const portalId of portalIds) {
      await db.delete(portalSessions).where(eq(portalSessions.portalId, portalId));
      await db.delete(portalMagicLinks).where(eq(portalMagicLinks.portalId, portalId));
      await db.delete(portalMembers).where(eq(portalMembers.portalId, portalId));
      await db.delete(portals).where(eq(portals.id, portalId));
    }
  });

  async function setupMemberWithSession() {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [portal] = await createPortal({ name: `B1 Test ${stamp}` });
    portalIds.push(portal.id);
    const email = `b1-${stamp}@example.com`;
    emails.push(email);
    const [member] = await addPortalMember(portal.id, email);
    const sessionId = `b1-session-${stamp}`;
    await db.insert(portalSessions).values({
      id: hashToken(sessionId),
      portalId: portal.id,
      memberId: member.id,
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    });
    return { portal, member, sessionId, email };
  }

  it("old cookie is dead after unban, even though the member is active again", async () => {
    const { member, sessionId } = await setupMemberWithSession();
    expect(await validatePortalSession(sessionId)).not.toBeNull();
    await banMember(member.id);
    expect(await validatePortalSession(sessionId)).toBeNull();
    await unbanMember(member.id);
    // The member is active again — the rejection must come from the
    // revoked (expired) session itself, not the live status check.
    expect(await validatePortalSession(sessionId)).toBeNull();
  });

  it("pre-ban magic links stay dead after unban, used ones included", async () => {
    const { portal, member } = await setupMemberWithSession();
    const usedToken = await generateMagicLink(portal.id, member.id);
    expect(usedToken).not.toBeNull();
    // Use it once — links are reusable, so this is the dangerous one.
    const consumed = await consumeMagicLink(usedToken!);
    expect(consumed).not.toBeNull();

    await banMember(member.id);
    await unbanMember(member.id);

    expect(await validateMagicLink(usedToken!)).toBeNull();
    expect(await consumeMagicLink(usedToken!)).toBeNull();
  });

  it("unban auto-queues a fresh magic link email", async () => {
    const { member, email } = await setupMemberWithSession();
    await banMember(member.id);
    const result = await unbanMember(member.id);
    expect(result?.status).toBe("sent");

    const { emailQueue } = await import("@/drizzle/schema/email-queue");
    const queued = await db.select().from(emailQueue)
      .where(eq(emailQueue.toEmail, email));
    expect(
      queued.some((q) => q.emailType === "magic_link" && q.status === "pending")
    ).toBe(true);

    const links = await db.select().from(portalMagicLinks)
      .where(eq(portalMagicLinks.memberId, member.id));
    expect(links.filter((l) => !l.revokedAt)).toHaveLength(1);
  });

  it("other members' sessions are unaffected by a ban/unban cycle", async () => {
    const { portal, member } = await setupMemberWithSession();
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const otherEmail = `b1-other-${stamp}@example.com`;
    emails.push(otherEmail);
    const [other] = await addPortalMember(portal.id, otherEmail);
    const otherSessionId = `b1-other-session-${stamp}`;
    await db.insert(portalSessions).values({
      id: hashToken(otherSessionId),
      portalId: portal.id,
      memberId: other.id,
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    });

    await banMember(member.id);
    await unbanMember(member.id);

    expect(await validatePortalSession(otherSessionId)).not.toBeNull();
  });
});
